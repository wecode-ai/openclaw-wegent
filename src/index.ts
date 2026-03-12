import type { DeviceHeartbeatPayload, DeviceRegisterPayload } from "./protocol/types.js";
import type { LoggerLike, TaskRuntime, WegentConfig } from "./types.js";
import type { WegentSocketClient } from "./client/wegent-socket-client.js";
import { createScopedWegentLogger } from "./logging.js";

type CreateWegentServiceParams = {
  cfg: WegentConfig;
  client: WegentSocketClient;
  taskRuntime: TaskRuntime;
  logger?: Partial<LoggerLike>;
  onRegisterPayload?: (payload: DeviceRegisterPayload) => void;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
};

export type WegentService = {
  start: () => Promise<void>;
  stop: () => Promise<void>;
  isRunning: () => boolean;
};

export function createWegentService(params: CreateWegentServiceParams): WegentService {
  const logger = createScopedWegentLogger(params.logger, {
    scope: "service",
  });
  const setIntervalFn = params.setIntervalFn ?? setInterval;
  const clearIntervalFn = params.clearIntervalFn ?? clearInterval;

  let started = false;
  let handlersBound = false;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let activeDeviceId = params.cfg.deviceId;

  const bindTaskHandlers = (): void => {
    if (handlersBound) {
      return;
    }
    params.client.onTaskExecute(async (req) => {
      await params.taskRuntime.startTask(req);
    });
    params.client.onTaskCancel(async (payload) => {
      await params.taskRuntime.cancelTask(payload.task_id, payload.subtask_id);
    });
    params.client.onTaskCloseSession(async (payload) => {
      await params.taskRuntime.closeSession(payload.task_id);
    });
    handlersBound = true;
  };

  const registerPayload: DeviceRegisterPayload = {
    device_id: params.cfg.deviceId,
    name: params.cfg.deviceName,
    bind_shell: params.cfg.bindShell,
    device_type: params.cfg.deviceType,
    capabilities: params.cfg.capabilities,
    executor_version: params.cfg.executorVersion,
  };

  const registerDevice = async (): Promise<void> => {
    const outboundRegisterPayload: DeviceRegisterPayload = {
      ...registerPayload,
      device_id: activeDeviceId,
    };
    params.onRegisterPayload?.(outboundRegisterPayload);
    const ack = await params.client.registerDevice(outboundRegisterPayload);
    const ackDeviceId = typeof ack?.device_id === "string" && ack.device_id.trim().length > 0
      ? ack.device_id.trim()
      : activeDeviceId;
    if (ackDeviceId !== activeDeviceId) {
      logger.warn("wegent_register_device_id_overridden", {
        requestedDeviceId: activeDeviceId,
        acknowledgedDeviceId: ackDeviceId,
      });
      activeDeviceId = ackDeviceId;
    }
    logger.info("wegent_service_register_ok", {
      deviceId: activeDeviceId,
    });
  };

  const sendHeartbeat = async (): Promise<void> => {
    const sendOnce = async (): Promise<void> => {
      const heartbeatPayload: DeviceHeartbeatPayload = {
        device_id: activeDeviceId,
        bind_shell: params.cfg.bindShell,
        device_type: params.cfg.deviceType,
        running_task_ids: params.taskRuntime.listRunningTaskIds(),
        executor_version: params.cfg.executorVersion,
      };
      await params.client.sendHeartbeat(heartbeatPayload);
      logger.info("wegent_heartbeat_sent", {
        deviceId: activeDeviceId,
        runningTasks: heartbeatPayload.running_task_ids.length,
      });
    };

    try {
      await sendOnce();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("Device ID mismatch")) {
        throw error;
      }
      logger.warn("wegent_heartbeat_device_id_mismatch_recovering", {
        deviceId: activeDeviceId,
        message,
      });
      await registerDevice();
      await sendOnce();
    }
  };

  return {
    async start(): Promise<void> {
      if (started) {
        return;
      }
      bindTaskHandlers();
      logger.info("wegent_service_connect_begin", {
        deviceId: params.cfg.deviceId,
        backendUrl: params.cfg.backendUrl,
        namespace: params.cfg.wsNamespace,
      });
      await params.client.connect();
      logger.info("wegent_service_connect_ok", {
        deviceId: params.cfg.deviceId,
      });
      activeDeviceId = params.cfg.deviceId;
      await registerDevice();
      await sendHeartbeat();
      heartbeatTimer = setIntervalFn(() => {
        void sendHeartbeat().catch((error) => {
          const message = error instanceof Error ? error.message : String(error);
          logger.warn("wegent_heartbeat_failed", { message });
        });
      }, params.cfg.heartbeatIntervalMs);
      started = true;
      logger.info("wegent_service_started", { deviceId: activeDeviceId });
    },

    async stop(): Promise<void> {
      if (!started) {
        return;
      }
      if (heartbeatTimer) {
        clearIntervalFn(heartbeatTimer);
        heartbeatTimer = null;
      }
      await params.client.disconnect("service_stop");
      started = false;
      logger.info("wegent_service_stopped", { deviceId: activeDeviceId });
    },

    isRunning(): boolean {
      return started;
    },
  };
}
