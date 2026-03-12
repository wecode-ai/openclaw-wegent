import type {
  ExecutionRequestLike,
  LoggerLike,
  OpenclawBridge,
  ResponsesEmitter,
  StructuredResponseLike,
  TaskRuntime,
  UsageLike,
} from "../types.js";
import { BASIC_WEGENT_LOG_MESSAGES, createScopedWegentLogger } from "../logging.js";

type CreateTaskRuntimeParams = {
  bridge: OpenclawBridge;
  emitter: ResponsesEmitter;
  logger?: Partial<LoggerLike>;
};

type RunningTask = {
  key: string;
  req: ExecutionRequestLike;
  controller: AbortController;
  fullText: string;
  offset: number;
  terminal: boolean;
};

function toKey(taskId: number, subtaskId: number): string {
  return `${taskId}:${subtaskId}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function extractStructuredResponse(value: unknown): StructuredResponseLike | null {
  if (!isObjectRecord(value)) {
    return null;
  }
  const nested = value.response;
  if (isObjectRecord(nested)) {
    return nested as StructuredResponseLike;
  }
  const looksLikeResponse = Array.isArray(value.output)
    || typeof value.status === "string"
    || typeof value.object === "string"
    || typeof value.id === "string";
  if (!looksLikeResponse) {
    return null;
  }
  return value as StructuredResponseLike;
}

function extractUsage(value: unknown): UsageLike | undefined {
  if (!isObjectRecord(value)) {
    return undefined;
  }
  const usage = value.usage;
  if (!isObjectRecord(usage)) {
    return undefined;
  }
  return usage as UsageLike;
}

function extractStopReason(value: unknown): string | undefined {
  if (!isObjectRecord(value)) {
    return undefined;
  }
  const stopReason = value.stop_reason;
  return typeof stopReason === "string" && stopReason.trim().length > 0 ? stopReason : undefined;
}

export function createTaskRuntime(params: CreateTaskRuntimeParams): TaskRuntime {
  const tasks = new Map<string, RunningTask>();
  const logger = createScopedWegentLogger(params.logger, {
    scope: "task",
    alwaysOnMessages: [BASIC_WEGENT_LOG_MESSAGES.firstCharLatency],
  });
  const snapshotRunningTaskKeys = (): string[] => Array.from(tasks.keys());

  const markTerminal = (task: RunningTask): boolean => {
    if (task.terminal) {
      return false;
    }
    task.terminal = true;
    tasks.delete(task.key);
    return true;
  };

  return {
    async startTask(req: ExecutionRequestLike): Promise<void> {
      const key = toKey(req.task_id, req.subtask_id);
      if (tasks.has(key)) {
        logger.warn("duplicate_task_execute_ignored", { key });
        return;
      }

      const task: RunningTask = {
        key,
        req,
        controller: new AbortController(),
        fullText: "",
        offset: 0,
        terminal: false,
      };
      tasks.set(key, task);
      const startedAtMs = Date.now();
      let firstCharLogged = false;

      const onDelta = async (delta: string): Promise<void> => {
        if (task.terminal || !delta) {
          return;
        }
        if (!firstCharLogged) {
          firstCharLogged = true;
          logger.info(BASIC_WEGENT_LOG_MESSAGES.firstCharLatency, {
            key,
            taskId: req.task_id,
            subtaskId: req.subtask_id,
            latencyMs: Math.max(0, Date.now() - startedAtMs),
          });
        }
        task.fullText += delta;
        task.offset += delta.length;
        await params.emitter.outputDelta(req, delta, task.offset);
      };

      const onToolStarted = async (payload: { call_id: string; name: string; arguments: string }): Promise<void> => {
        if (task.terminal) {
          return;
        }
        await params.emitter.toolStarted?.(req, payload);
      };

      const onToolResult = async (payload: { call_id: string; output: string }): Promise<void> => {
        if (task.terminal) {
          return;
        }
        await params.emitter.toolResult?.(req, payload);
      };

      const onCompleted = async (
        completion: unknown,
        usage?: UsageLike,
        stopReason?: string,
      ): Promise<void> => {
        if (!markTerminal(task)) {
          return;
        }
        const resolvedUsage = usage ?? extractUsage(completion);
        const resolvedStopReason = stopReason ?? extractStopReason(completion);
        const structured = extractStructuredResponse(completion);
        if (structured) {
          await params.emitter.completed(req, structured, resolvedUsage, resolvedStopReason);
          return;
        }
        const outputText = typeof completion === "string" && completion.length > 0
          ? completion
          : task.fullText;
        await params.emitter.completed(req, outputText, resolvedUsage, resolvedStopReason);
      };

      const onError = async (error: Error): Promise<void> => {
        if (!markTerminal(task)) {
          return;
        }
        await params.emitter.error(req, error.message || String(error));
      };

      try {
        await params.bridge.execute(req, {
          onDelta,
          onToolStarted,
          onToolResult,
          onCompleted,
          onError,
          signal: task.controller.signal,
        });

        if (!task.terminal) {
          await onCompleted(task.fullText);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.error("task_execute_failed", { key, message });
        if (!task.terminal) {
          await params.emitter.error(req, message);
          markTerminal(task);
        }
      }
    },

    async cancelTask(taskId: number, subtaskId: number): Promise<void> {
      const key = toKey(taskId, subtaskId);
      const task = tasks.get(key);
      if (!task) {
        const runningTaskKeys = snapshotRunningTaskKeys();
        logger.warn("cancel_task_not_found", {
          key,
          runningTaskCount: runningTaskKeys.length,
          runningTaskKeys,
        });
        return;
      }
      logger.info("cancel_task_received", {
        key,
        taskId,
        subtaskId,
      });
      task.controller.abort();
      if (!markTerminal(task)) {
        logger.info("cancel_task_ignored_terminal", {
          key,
          taskId,
          subtaskId,
        });
        return;
      }
      await params.emitter.incomplete(task.req, "cancelled");
      logger.info("cancel_task_incomplete_emitted", {
        key,
        taskId,
        subtaskId,
      });
    },

    async closeSession(taskId: number): Promise<void> {
      const closing: RunningTask[] = [];
      for (const task of tasks.values()) {
        if (task.req.task_id === taskId) {
          closing.push(task);
        }
      }

      for (const task of closing) {
        task.controller.abort();
        if (!markTerminal(task)) {
          continue;
        }
        await params.emitter.incomplete(task.req, "interrupted");
      }

      await params.bridge.closeSession(taskId);
    },

    listRunningTaskIds(): number[] {
      const ids = new Set<number>();
      for (const task of tasks.values()) {
        if (!task.terminal) {
          ids.add(task.req.task_id);
        }
      }
      return Array.from(ids.values());
    },
  };
}
