import type { OpenclawBindShell, OpenclawDeviceType } from "./device-type.js";

export type WegentConfig = {
  enabled: boolean;
  backendUrl: string;
  websocketUrl?: string;
  wsNamespace: string;
  socketPath: string;
  token: string;
  deviceId: string;
  deviceName: string;
  bindShell: OpenclawBindShell;
  deviceType: OpenclawDeviceType;
  capabilities: string[];
  executorVersion: string;
  heartbeatIntervalMs: number;
  ackTimeoutMs: number;
  autoReconnect: boolean;
  reconnectDelayMs: number;
  reconnectDelayMaxMs: number;
};

export type TaskMeta = {
  task_id: number;
  subtask_id: number;
  message_id: number;
};

export type UsageLike = {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
};

export type ToolStartLike = {
  call_id: string;
  name: string;
  arguments: string;
};

export type ToolResultLike = {
  call_id: string;
  output: string;
};

export type StructuredResponseLike = {
  id?: string;
  object?: string;
  status?: string;
  output?: Array<Record<string, unknown>>;
  usage?: UsageLike;
  stop_reason?: string;
  [key: string]: unknown;
};

export type ExecutionRequestLike = TaskMeta & {
  prompt?: unknown;
  [key: string]: unknown;
};

export type LoggerLike = {
  info: (message: string, context?: Record<string, unknown>) => void;
  warn: (message: string, context?: Record<string, unknown>) => void;
  error: (message: string, context?: Record<string, unknown>) => void;
};

export type ResponseTerminalReason = "cancelled" | "interrupted";

export type ResponsesEmitter = {
  outputDelta: (meta: TaskMeta, delta: string, offset: number) => Promise<void>;
  toolStarted?: (meta: TaskMeta, payload: ToolStartLike) => Promise<void>;
  toolResult?: (meta: TaskMeta, payload: ToolResultLike) => Promise<void>;
  completed: (
    meta: TaskMeta,
    completion: string | StructuredResponseLike,
    usage?: UsageLike,
    stopReason?: string,
  ) => Promise<void>;
  incomplete: (meta: TaskMeta, reason: ResponseTerminalReason) => Promise<void>;
  error: (meta: TaskMeta, message: string, code?: string) => Promise<void>;
};

export type OpenclawBridge = {
  execute: (
    req: ExecutionRequestLike,
    hooks: {
      onDelta: (delta: string) => Promise<void>;
      onToolStarted?: (payload: ToolStartLike) => Promise<void>;
      onToolResult?: (payload: ToolResultLike) => Promise<void>;
      onCompleted: (completion: unknown, usage?: UsageLike, stopReason?: string) => Promise<void>;
      onError: (error: Error) => Promise<void>;
      signal: AbortSignal;
    },
  ) => Promise<void>;
  closeSession: (taskId: number) => Promise<void>;
};

export type TaskRuntime = {
  startTask: (req: ExecutionRequestLike) => Promise<void>;
  cancelTask: (taskId: number, subtaskId: number) => Promise<void>;
  closeSession: (taskId: number) => Promise<void>;
  listRunningTaskIds: () => number[];
};
