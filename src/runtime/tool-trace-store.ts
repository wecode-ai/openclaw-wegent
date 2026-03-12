import type { StructuredResponseLike, TaskMeta, UsageLike } from "../types.js";

type BeforeToolCallEvent = {
  runId?: string;
  toolName?: string;
  params?: unknown;
  toolCallId?: string;
};

type AfterToolCallEvent = {
  runId?: string;
  toolName?: string;
  result?: unknown;
  toolCallId?: string;
};

type ToolTraceItem = {
  callId: string;
  name: string;
  args: string;
  output?: string;
};

type TaskTrace = {
  meta: TaskMeta;
  sessionKey: string;
  calls: ToolTraceItem[];
  indexByCallId: Map<string, number>;
  runIds: Set<string>;
  nextFallbackCallId: number;
  pendingAfterFallbackByTool: Map<string, string[]>;
};

type ToolTraceStore = {
  beginTask: (taskKey: string, meta: TaskMeta, sessionKey: string) => void;
  bindRun: (taskKey: string, runId: string) => void;
  recordBeforeToolCall: (event: BeforeToolCallEvent) => ToolTraceItem | null;
  recordAfterToolCall: (event: AfterToolCallEvent) => ToolTraceItem | null;
  buildCompletedResponse: (taskKey: string, finalText: string, usage?: UsageLike, stopReason?: string) => StructuredResponseLike | null;
  clearTask: (taskKey: string) => void;
};

function readString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toSafeString(value: unknown): string {
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded === "string") {
      return encoded;
    }
  } catch {
    // Fall through to String coercion.
  }
  return String(value);
}

function parseJsonString(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeToolInput(args: string): Record<string, unknown> {
  const parsed = parseJsonString(args);
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>;
  }
  return { value: parsed };
}

function normalizeToolOutput(output: string | undefined): unknown {
  if (typeof output !== "string") {
    return "";
  }
  return parseJsonString(output);
}

function resolveTask(
  tasks: Map<string, TaskTrace>,
  taskByRun: Map<string, string>,
  runId: unknown,
): TaskTrace | null {
  const run = readString(runId);
  if (!run) {
    return null;
  }
  const taskKey = taskByRun.get(run);
  if (!taskKey) {
    return null;
  }
  return tasks.get(taskKey) ?? null;
}

export function createToolTraceStore(): ToolTraceStore {
  const tasks = new Map<string, TaskTrace>();
  const taskByRun = new Map<string, string>();

  const resolveToolName = (toolName: unknown): string => readString(toolName) ?? "unknown";
  const createFallbackCallId = (task: TaskTrace): string => {
    const callId = `call_auto_${task.nextFallbackCallId}`;
    task.nextFallbackCallId += 1;
    return callId;
  };

  const claimBeforeCallId = (task: TaskTrace, toolName: string, event: BeforeToolCallEvent): string => {
    const explicit = readString(event.toolCallId);
    if (explicit) {
      return explicit;
    }
    const pending = task.pendingAfterFallbackByTool.get(toolName);
    if (pending && pending.length > 0) {
      const claimed = pending.shift();
      if (pending.length === 0) {
        task.pendingAfterFallbackByTool.delete(toolName);
      }
      if (claimed) {
        return claimed;
      }
    }
    return createFallbackCallId(task);
  };

  const claimAfterCallId = (task: TaskTrace, toolName: string, event: AfterToolCallEvent): string => {
    const explicit = readString(event.toolCallId);
    if (explicit) {
      return explicit;
    }
    const candidate = task.calls.find((call) => call.name === toolName && typeof call.output === "undefined");
    if (candidate) {
      return candidate.callId;
    }
    const generated = createFallbackCallId(task);
    const pending = task.pendingAfterFallbackByTool.get(toolName) ?? [];
    pending.push(generated);
    task.pendingAfterFallbackByTool.set(toolName, pending);
    return generated;
  };

  return {
    beginTask(taskKey, meta, sessionKey) {
      tasks.set(taskKey, {
        meta,
        sessionKey,
        calls: [],
        indexByCallId: new Map<string, number>(),
        runIds: new Set<string>(),
        nextFallbackCallId: 1,
        pendingAfterFallbackByTool: new Map<string, string[]>(),
      });
    },

    bindRun(taskKey, runId) {
      const task = tasks.get(taskKey);
      const normalizedRunId = readString(runId);
      if (!task || !normalizedRunId) {
        return;
      }
      task.runIds.add(normalizedRunId);
      taskByRun.set(normalizedRunId, taskKey);
    },

    recordBeforeToolCall(event) {
      const task = resolveTask(tasks, taskByRun, event.runId);
      if (!task) {
        return null;
      }
      const name = resolveToolName(event.toolName);
      const callId = claimBeforeCallId(task, name, event);
      const args = toSafeString(event.params);
      const index = task.indexByCallId.get(callId);
      if (typeof index === "number") {
        task.calls[index] = { ...task.calls[index], name, args };
        return task.calls[index];
      }
      task.calls.push({ callId, name, args });
      task.indexByCallId.set(callId, task.calls.length - 1);
      return task.calls[task.calls.length - 1];
    },

    recordAfterToolCall(event) {
      const task = resolveTask(tasks, taskByRun, event.runId);
      if (!task) {
        return null;
      }
      const name = resolveToolName(event.toolName);
      const callId = claimAfterCallId(task, name, event);
      const output = toSafeString(event.result);
      const index = task.indexByCallId.get(callId);
      if (typeof index === "number") {
        task.calls[index] = { ...task.calls[index], output };
        return task.calls[index];
      }
      task.calls.push({
        callId,
        name,
        args: "{}",
        output,
      });
      task.indexByCallId.set(callId, task.calls.length - 1);
      return task.calls[task.calls.length - 1];
    },

    buildCompletedResponse(taskKey, finalText, usage, stopReason) {
      const task = tasks.get(taskKey);
      if (!task) {
        return null;
      }

      const output: Array<Record<string, unknown>> = [];
      const blocks: Array<Record<string, unknown>> = [];
      const timestamp = Date.now();
      for (const call of task.calls) {
        output.push({
          type: "function_call",
          id: `fc_${call.callId}`,
          call_id: call.callId,
          name: call.name,
          arguments: call.args,
        });
        output.push({
          type: "function_call_output",
          call_id: call.callId,
          output: call.output ?? "",
        });

        blocks.push({
          id: call.callId,
          type: "tool",
          tool_use_id: call.callId,
          tool_name: call.name,
          tool_input: normalizeToolInput(call.args),
          tool_output: normalizeToolOutput(call.output),
          status: "done",
          timestamp,
        });
      }

      output.push({
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: finalText }],
      });

      if (finalText.length > 0) {
        blocks.push({
          id: `text_${task.meta.message_id}`,
          type: "text",
          content: finalText,
          status: "done",
          timestamp,
        });
      }

      return {
        id: `resp_${task.meta.task_id}_${task.meta.subtask_id}_${task.meta.message_id}`,
        object: "response",
        status: "completed",
        output,
        ...(blocks.length > 0 ? { blocks } : {}),
        ...(usage ? { usage } : {}),
        ...(stopReason ? { stop_reason: stopReason } : {}),
      };
    },

    clearTask(taskKey) {
      const task = tasks.get(taskKey);
      if (!task) {
        return;
      }
      for (const runId of task.runIds) {
        taskByRun.delete(runId);
      }
      tasks.delete(taskKey);
    },
  };
}
