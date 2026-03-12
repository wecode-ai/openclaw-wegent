import { loadWegentConfig } from "./config.js";
import { createWegentSocketClient } from "./client/wegent-socket-client.js";
import { createResponsesEmitter } from "./emitter/responses-emitter.js";
import { createWegentService, type WegentService } from "./index.js";
import type { DeviceRegisterPayload } from "./protocol/types.js";
import { createOpenclawBridge } from "./runtime/openclaw-bridge.js";
import { createTaskRuntime } from "./runtime/task-runtime.js";

export function buildDefaultWegentService(runtime: Record<string, unknown>): WegentService {
  const cfg = loadWegentConfig(runtime.cfg);
  const socketClient = createWegentSocketClient({
    backendUrl: cfg.backendUrl,
    websocketUrl: cfg.websocketUrl,
    wsNamespace: cfg.wsNamespace,
    socketPath: cfg.socketPath,
    token: cfg.token,
    ackTimeoutMs: cfg.ackTimeoutMs,
    autoReconnect: cfg.autoReconnect,
    reconnectDelayMs: cfg.reconnectDelayMs,
    reconnectDelayMaxMs: cfg.reconnectDelayMaxMs,
  }, {
    logger: {
      info: runtime.log as ((message: string, context?: Record<string, unknown>) => void) | undefined,
      warn: runtime.log as ((message: string, context?: Record<string, unknown>) => void) | undefined,
      error: runtime.error as ((message: string, context?: Record<string, unknown>) => void) | undefined,
    },
  });
  const emitter = createResponsesEmitter({
    emitResponse: (event, payload) => socketClient.emitResponse(event, payload),
    emitError: (payload) => socketClient.emitError(payload),
  });
  const bridge = createOpenclawBridge({
    runtime,
  });
  const taskRuntime = createTaskRuntime({
    bridge,
    emitter,
    logger: {
      info: runtime.log as ((message: string, context?: Record<string, unknown>) => void) | undefined,
      warn: runtime.log as ((message: string, context?: Record<string, unknown>) => void) | undefined,
      error: runtime.error as ((message: string, context?: Record<string, unknown>) => void) | undefined,
    },
  });
  return createWegentService({
    cfg,
    client: socketClient,
    taskRuntime,
    logger: {
      info: runtime.log as ((message: string, context?: Record<string, unknown>) => void) | undefined,
      warn: runtime.log as ((message: string, context?: Record<string, unknown>) => void) | undefined,
      error: runtime.error as ((message: string, context?: Record<string, unknown>) => void) | undefined,
    },
    onRegisterPayload: (runtime as {
      onRegisterPayload?: (payload: DeviceRegisterPayload) => void;
    }).onRegisterPayload,
  });
}
