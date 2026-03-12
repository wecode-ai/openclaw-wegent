import type { TaskMeta } from "../types.js";
import { createToolTraceStore } from "./tool-trace-store.js";

type BeforeToolHookPayload = {
  runId?: unknown;
  run_id?: unknown;
  toolName?: unknown;
  tool_name?: unknown;
  params?: unknown;
  arguments?: unknown;
  args?: unknown;
  toolCallId?: unknown;
  tool_call_id?: unknown;
};

type AfterToolHookPayload = {
  runId?: unknown;
  run_id?: unknown;
  toolName?: unknown;
  tool_name?: unknown;
  result?: unknown;
  output?: unknown;
  error?: unknown;
  toolCallId?: unknown;
  tool_call_id?: unknown;
};

const toolTraceStore = createToolTraceStore();
const taskRuns = new Map<string, Set<string>>();
const taskByRun = new Map<string, string>();
const taskListeners = new Map<string, Set<(event: ToolTraceRealtimeEvent) => Promise<void> | void>>();

export type ToolTraceRealtimeEvent = {
  phase: "before" | "after";
  taskKey: string;
  runId: string;
  call_id: string;
  name: string;
  arguments: string;
  output: string;
};

function readString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getToolTraceStore() {
  return toolTraceStore;
}

function getTaskKeyByRunId(runId: string): string | null {
  const taskKey = taskByRun.get(runId);
  return typeof taskKey === "string" && taskKey.length > 0 ? taskKey : null;
}

async function notifyTaskListeners(taskKey: string, event: ToolTraceRealtimeEvent): Promise<void> {
  const listeners = taskListeners.get(taskKey);
  if (!listeners || listeners.size === 0) {
    return;
  }
  for (const listener of Array.from(listeners)) {
    await Promise.resolve(listener(event));
  }
}

export function beginTaskTrace(taskKey: string, meta: TaskMeta, sessionKey: string): void {
  toolTraceStore.beginTask(taskKey, meta, sessionKey);
  if (!taskRuns.has(taskKey)) {
    taskRuns.set(taskKey, new Set<string>());
  }
}

export function bindTaskRun(taskKey: string, runId: string): void {
  const normalizedRunId = readString(runId);
  if (!normalizedRunId) {
    return;
  }
  toolTraceStore.bindRun(taskKey, normalizedRunId);
  const runs = taskRuns.get(taskKey) ?? new Set<string>();
  runs.add(normalizedRunId);
  taskRuns.set(taskKey, runs);
  taskByRun.set(normalizedRunId, taskKey);
}

export function clearTaskTrace(taskKey: string): void {
  const runs = taskRuns.get(taskKey);
  if (runs) {
    for (const runId of runs) {
      taskByRun.delete(runId);
    }
    taskRuns.delete(taskKey);
  }
  taskListeners.delete(taskKey);
  toolTraceStore.clearTask(taskKey);
}

export function subscribeTaskToolEvents(
  taskKey: string,
  listener: (event: ToolTraceRealtimeEvent) => Promise<void> | void,
): () => void {
  const listeners = taskListeners.get(taskKey) ?? new Set<(event: ToolTraceRealtimeEvent) => Promise<void> | void>();
  listeners.add(listener);
  taskListeners.set(taskKey, listeners);
  return () => {
    const current = taskListeners.get(taskKey);
    if (!current) {
      return;
    }
    current.delete(listener);
    if (current.size === 0) {
      taskListeners.delete(taskKey);
    }
  };
}

export async function recordBeforeToolHook(payload: BeforeToolHookPayload): Promise<void> {
  const runId = readString(payload.runId) ?? readString(payload.run_id);
  const trace = toolTraceStore.recordBeforeToolCall({
    runId,
    toolName: readString(payload.toolName) ?? readString(payload.tool_name),
    params: payload.params ?? payload.arguments ?? payload.args,
    toolCallId: readString(payload.toolCallId) ?? readString(payload.tool_call_id),
  });
  if (!trace || !runId) {
    return;
  }
  const taskKey = getTaskKeyByRunId(runId);
  if (!taskKey) {
    return;
  }
  await notifyTaskListeners(taskKey, {
    phase: "before",
    taskKey,
    runId,
    call_id: trace.callId,
    name: trace.name,
    arguments: trace.args,
    output: trace.output ?? "",
  });
}

export async function recordAfterToolHook(payload: AfterToolHookPayload): Promise<void> {
  const runId = readString(payload.runId) ?? readString(payload.run_id);
  const trace = toolTraceStore.recordAfterToolCall({
    runId,
    toolName: readString(payload.toolName) ?? readString(payload.tool_name),
    result: payload.result ?? payload.output ?? payload.error,
    toolCallId: readString(payload.toolCallId) ?? readString(payload.tool_call_id),
  });
  if (!trace || !runId) {
    return;
  }
  const taskKey = getTaskKeyByRunId(runId);
  if (!taskKey) {
    return;
  }
  await notifyTaskListeners(taskKey, {
    phase: "after",
    taskKey,
    runId,
    call_id: trace.callId,
    name: trace.name,
    arguments: trace.args,
    output: trace.output ?? "",
  });
}
