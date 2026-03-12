import { io, type ManagerOptions, type Socket, type SocketOptions } from "socket.io-client";
import type {
  DeviceHeartbeatPayload,
  DeviceRegisterPayload,
  TaskCancelPayload,
  TaskCloseSessionPayload,
  WegentResponseEventName,
} from "../protocol/types.js";
import type { ExecutionRequestLike } from "../types.js";
import { BASIC_WEGENT_LOG_MESSAGES, createScopedWegentLogger } from "../logging.js";

type LoggerLike = {
  info?: (message: string, context?: Record<string, unknown>) => void;
  warn?: (message: string, context?: Record<string, unknown>) => void;
  error?: (message: string, context?: Record<string, unknown>) => void;
};

type AckResult = {
  success?: boolean;
  error?: string;
  [key: string]: unknown;
};

type SocketLike = Pick<
  Socket,
  "on" | "once" | "off" | "emit" | "disconnect"
> & {
  connected: boolean;
  timeout?: (ms: number) => {
    emitWithAck?: (event: string, payload: unknown) => Promise<AckResult>;
  };
  emitWithAck?: (event: string, payload: unknown) => Promise<AckResult>;
};

export type WegentSocketClient = {
  connect: () => Promise<void>;
  disconnect: (reason?: string) => Promise<void>;
  registerDevice: (payload: DeviceRegisterPayload) => Promise<AckResult>;
  sendHeartbeat: (payload: DeviceHeartbeatPayload) => Promise<AckResult>;
  emitResponse: (event: WegentResponseEventName, payload: Record<string, unknown>) => Promise<void>;
  emitError: (payload: Record<string, unknown>) => Promise<void>;
  onTaskExecute: (handler: (payload: ExecutionRequestLike) => Promise<void>) => void;
  onTaskCancel: (handler: (payload: TaskCancelPayload) => Promise<void>) => void;
  onTaskCloseSession: (handler: (payload: TaskCloseSessionPayload) => Promise<void>) => void;
};

type CreateWegentSocketClientParams = {
  backendUrl: string;
  websocketUrl?: string;
  wsNamespace: string;
  socketPath: string;
  token: string;
  ackTimeoutMs: number;
  autoReconnect: boolean;
  reconnectDelayMs: number;
  reconnectDelayMaxMs: number;
};

type IoFactory = (
  url: string,
  opts: Partial<ManagerOptions & SocketOptions>,
) => SocketLike;

type CreateWegentSocketClientDeps = {
  ioFactory?: IoFactory;
  logger?: LoggerLike;
};

const WS_LIFECYCLE_LOG_MESSAGES = {
  connecting: "websocket 建立连接",
  connected: "websocket 建连成功",
  connectFailed: "websocket 建连失败，失败原因",
  disconnected: "websocket 建连断开",
} as const;

function toNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function buildMessageTypeContext(messageType: string, payload: unknown): Record<string, unknown> {
  const context: Record<string, unknown> = {
    messageType,
  };
  if (!payload || typeof payload !== "object") {
    return context;
  }
  const record = payload as Record<string, unknown>;
  const taskId = toNumber(record.task_id);
  const subtaskId = toNumber(record.subtask_id);
  const messageId = toNumber(record.message_id);
  if (typeof taskId === "number") {
    context.taskId = taskId;
  }
  if (typeof subtaskId === "number") {
    context.subtaskId = subtaskId;
  }
  if (typeof messageId === "number") {
    context.messageId = messageId;
  }
  return context;
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function readString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildOutboundResponseChunkContext(
  event: WegentResponseEventName,
  payload: unknown,
): Record<string, unknown> {
  const context = buildMessageTypeContext(event, payload);
  const envelope = readRecord(payload);
  const data = readRecord(envelope?.data);
  if (event === "response.output_text.delta") {
    const delta = readString(data?.delta) ?? "";
    context.deltaLength = delta.length;
    const offset = toNumber(data?.offset);
    if (typeof offset === "number") {
      context.offset = offset;
    }
    return context;
  }
  if (event === "response.output_item.added") {
    const item = readRecord(data?.item);
    const itemType = readString(item?.type);
    const callId = readString(item?.call_id) ?? readString(item?.id);
    const name = readString(item?.name);
    if (itemType) {
      context.itemType = itemType;
    }
    if (callId) {
      context.callId = callId;
    }
    if (name) {
      context.toolName = name;
    }
    return context;
  }
  if (event === "response.function_call_arguments.done") {
    const callId = readString(data?.call_id) ?? readString(data?.item_id);
    const output = readString(data?.output) ?? "";
    if (callId) {
      context.callId = callId;
    }
    context.outputLength = output.length;
    return context;
  }
  if (event !== "response.completed") {
    return context;
  }

  const response = readRecord(data?.response);
  const responseStatus = readString(response?.status);
  if (responseStatus) {
    context.responseStatus = responseStatus;
  }

  const output = Array.isArray(response?.output) ? response.output : [];
  const types = output
    .map((item) => readRecord(item))
    .map((item) => readString(item?.type))
    .filter((item): item is string => Boolean(item));

  context.outputItemCount = output.length;
  context.outputItemTypes = types;
  context.functionCallCount = types.filter((type) => type === "function_call").length;
  context.functionCallOutputCount = types.filter((type) => type === "function_call_output").length;
  context.hasToolItems = (context.functionCallCount as number) > 0 || (context.functionCallOutputCount as number) > 0;
  return context;
}

function normalizeNamespace(namespace: string): string {
  return namespace.startsWith("/") ? namespace : `/${namespace}`;
}

function resolveSocketUrl(cfg: CreateWegentSocketClientParams): string {
  const ns = normalizeNamespace(cfg.wsNamespace);
  if (cfg.websocketUrl && cfg.websocketUrl.trim().length > 0) {
    const url = new URL(cfg.websocketUrl);
    if (!url.pathname || url.pathname === "/") {
      url.pathname = ns;
      return url.toString().replace(/\/$/, "");
    }
    return cfg.websocketUrl;
  }
  return `${cfg.backendUrl}${ns}`;
}

export function createWegentSocketClient(
  cfg: CreateWegentSocketClientParams,
  deps: CreateWegentSocketClientDeps = {},
): WegentSocketClient {
  const ioFactory: IoFactory = deps.ioFactory ?? ((url, opts) => io(url, opts) as unknown as SocketLike);
  const logger = createScopedWegentLogger(deps.logger, {
    scope: "socket",
    alwaysOnMessages: [
      BASIC_WEGENT_LOG_MESSAGES.messageTypeReceived,
      WS_LIFECYCLE_LOG_MESSAGES.connecting,
      WS_LIFECYCLE_LOG_MESSAGES.connected,
      WS_LIFECYCLE_LOG_MESSAGES.connectFailed,
      WS_LIFECYCLE_LOG_MESSAGES.disconnected,
    ],
  });
  const executeHandlers: Array<(payload: ExecutionRequestLike) => Promise<void>> = [];
  const cancelHandlers: Array<(payload: TaskCancelPayload) => Promise<void>> = [];
  const closeHandlers: Array<(payload: TaskCloseSessionPayload) => Promise<void>> = [];

  let socket: SocketLike | null = null;
  let handlersBound = false;

  const ensureSocket = (): SocketLike => {
    if (!socket) {
      throw new Error("Wegent socket has not connected");
    }
    return socket;
  };

  const dispatch = async <TPayload>(
    handlers: Array<(payload: TPayload) => Promise<void>>,
    payload: TPayload,
  ): Promise<void> => {
    for (const handler of handlers) {
      await handler(payload);
    }
  };

  const bindHandlers = (): void => {
    if (handlersBound || !socket) {
      return;
    }
    handlersBound = true;
    socket.on("task:execute", (payload: ExecutionRequestLike) => {
      logger.info(
        BASIC_WEGENT_LOG_MESSAGES.messageTypeReceived,
        buildMessageTypeContext("task:execute", payload),
      );
      void dispatch(executeHandlers, payload);
    });
    socket.on("task:cancel", (payload: TaskCancelPayload) => {
      logger.info(
        BASIC_WEGENT_LOG_MESSAGES.messageTypeReceived,
        buildMessageTypeContext("task:cancel", payload),
      );
      void dispatch(cancelHandlers, payload);
    });
    socket.on("task:close-session", (payload: TaskCloseSessionPayload) => {
      logger.info(
        BASIC_WEGENT_LOG_MESSAGES.messageTypeReceived,
        buildMessageTypeContext("task:close-session", payload),
      );
      void dispatch(closeHandlers, payload);
    });
    socket.on("disconnect", (reason: unknown) => {
      const resolvedReason = String(reason ?? "unknown");
      logger.warn(WS_LIFECYCLE_LOG_MESSAGES.disconnected, { reason: resolvedReason });
      logger.warn("wegent_socket_disconnected", { reason: resolvedReason });
    });
  };

  const emitWithAck = async (event: string, payload: unknown): Promise<AckResult> => {
    const current = ensureSocket();
    const timeoutProxy = typeof current.timeout === "function" ? current.timeout(cfg.ackTimeoutMs) : undefined;
    const ackTarget = (timeoutProxy?.emitWithAck ? timeoutProxy : current) as { emitWithAck?: (event: string, payload: unknown) => Promise<AckResult> };
    if (typeof ackTarget.emitWithAck !== "function") {
      throw new Error(`Socket does not support emitWithAck for ${event}`);
    }
    const ack = await ackTarget.emitWithAck(event, payload);
    if (ack?.error) {
      throw new Error(String(ack.error));
    }
    logger.info("wegent_socket_ack", {
      event,
      success: ack?.success ?? true,
    });
    return ack;
  };

  return {
    async connect(): Promise<void> {
      if (socket?.connected) {
        return;
      }
      logger.info(WS_LIFECYCLE_LOG_MESSAGES.connecting, {
        backendUrl: cfg.backendUrl,
        websocketUrl: cfg.websocketUrl ?? null,
        namespace: cfg.wsNamespace,
        socketPath: cfg.socketPath,
      });
      logger.info("wegent_socket_connecting", {
        backendUrl: cfg.backendUrl,
        websocketUrl: cfg.websocketUrl ?? null,
        namespace: cfg.wsNamespace,
        socketPath: cfg.socketPath,
      });
      const socketUrl = resolveSocketUrl(cfg);
      socket = ioFactory(socketUrl, {
        path: cfg.socketPath,
        transports: ["websocket"],
        auth: { token: cfg.token },
        reconnection: cfg.autoReconnect,
        reconnectionDelay: cfg.reconnectDelayMs,
        reconnectionDelayMax: cfg.reconnectDelayMaxMs,
      });
      bindHandlers();
      if (socket.connected) {
        logger.info(WS_LIFECYCLE_LOG_MESSAGES.connected, { socketUrl });
        logger.info("wegent_socket_connected", { socketUrl });
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const current = ensureSocket();
        current.once("connect", () => {
          logger.info(WS_LIFECYCLE_LOG_MESSAGES.connected, { socketUrl });
          logger.info("wegent_socket_connected", { socketUrl });
          resolve();
        });
        current.once("connect_error", (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          logger.error(WS_LIFECYCLE_LOG_MESSAGES.connectFailed, { message, reason: message });
          logger.error("wegent_socket_connect_error", {
            message,
          });
          reject(error);
        });
      });
    },

    async disconnect(_reason?: string): Promise<void> {
      if (!socket) {
        return;
      }
      logger.info("wegent_socket_disconnect_requested");
      logger.warn(WS_LIFECYCLE_LOG_MESSAGES.disconnected, {
        reason: _reason ?? "disconnect_requested",
      });
      socket.disconnect();
      socket = null;
      handlersBound = false;
    },

    async registerDevice(payload: DeviceRegisterPayload): Promise<AckResult> {
      return emitWithAck("device:register", payload);
    },

    async sendHeartbeat(payload: DeviceHeartbeatPayload): Promise<AckResult> {
      return emitWithAck("device:heartbeat", payload);
    },

    async emitResponse(event: WegentResponseEventName, payload: Record<string, unknown>): Promise<void> {
      logger.info("wegent_outbound_response_chunk", buildOutboundResponseChunkContext(event, payload));
      ensureSocket().emit(event, payload);
    },

    async emitError(payload: Record<string, unknown>): Promise<void> {
      ensureSocket().emit("error", payload);
    },

    onTaskExecute(handler: (payload: ExecutionRequestLike) => Promise<void>): void {
      executeHandlers.push(handler);
    },

    onTaskCancel(handler: (payload: TaskCancelPayload) => Promise<void>): void {
      cancelHandlers.push(handler);
    },

    onTaskCloseSession(handler: (payload: TaskCloseSessionPayload) => Promise<void>): void {
      closeHandlers.push(handler);
    },
  };
}
