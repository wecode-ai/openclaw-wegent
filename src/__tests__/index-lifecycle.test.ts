import { afterEach, describe, expect, it, vi } from "vitest";
import { OPENCLAW_BIND_SHELL, OPENCLAW_DEVICE_TYPE } from "../device-type.js";
import { createWegentService } from "../index.js";

describe("wegent service lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("connects, registers and heartbeats", async () => {
    vi.useFakeTimers();
    const client = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      registerDevice: vi.fn(async () => ({ success: true, device_id: "device-1" })),
      sendHeartbeat: vi.fn(async () => ({ success: true })),
      onTaskExecute: vi.fn(),
      onTaskCancel: vi.fn(),
      onTaskCloseSession: vi.fn(),
    };
    const taskRuntime = {
      startTask: vi.fn(async () => undefined),
      cancelTask: vi.fn(async () => undefined),
      closeSession: vi.fn(async () => undefined),
      listRunningTaskIds: vi.fn(() => [100]),
    };

    const service = createWegentService({
      cfg: {
        enabled: true,
        backendUrl: "http://127.0.0.1:8000",
        websocketUrl: "ws://127.0.0.1:8000/local-executor",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        deviceId: "device-1",
        deviceName: "OpenClaw Device",
        bindShell: OPENCLAW_BIND_SHELL,
        deviceType: OPENCLAW_DEVICE_TYPE,
        capabilities: ["cpu"],
        executorVersion: "0.1.0",
        heartbeatIntervalMs: 30_000,
        ackTimeoutMs: 10_000,
        autoReconnect: true,
        reconnectDelayMs: 2_000,
        reconnectDelayMaxMs: 10_000,
      },
      client: client as any,
      taskRuntime: taskRuntime as any,
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
    });

    await service.start();
    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(client.registerDevice).toHaveBeenCalledTimes(1);
    expect(client.registerDevice).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(client.sendHeartbeat).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );

    await vi.advanceTimersByTimeAsync(30_000);
    expect(client.sendHeartbeat).toHaveBeenCalled();

    await service.stop();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it("re-registers when heartbeat reports device id mismatch", async () => {
    vi.useFakeTimers();
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const client = {
      connect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined),
      registerDevice: vi.fn(async () => ({ success: true, device_id: "device-1" })),
      sendHeartbeat: vi
        .fn()
        .mockResolvedValueOnce({ success: true })
        .mockRejectedValueOnce(new Error("Device ID mismatch"))
        .mockResolvedValueOnce({ success: true }),
      onTaskExecute: vi.fn(),
      onTaskCancel: vi.fn(),
      onTaskCloseSession: vi.fn(),
    };
    const taskRuntime = {
      startTask: vi.fn(async () => undefined),
      cancelTask: vi.fn(async () => undefined),
      closeSession: vi.fn(async () => undefined),
      listRunningTaskIds: vi.fn(() => [100]),
    };

    const service = createWegentService({
      cfg: {
        enabled: true,
        backendUrl: "http://127.0.0.1:8000",
        websocketUrl: "ws://127.0.0.1:8000/local-executor",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        deviceId: "device-1",
        deviceName: "OpenClaw Device",
        bindShell: OPENCLAW_BIND_SHELL,
        deviceType: OPENCLAW_DEVICE_TYPE,
        capabilities: ["cpu"],
        executorVersion: "0.1.0",
        heartbeatIntervalMs: 30_000,
        ackTimeoutMs: 10_000,
        autoReconnect: true,
        reconnectDelayMs: 2_000,
        reconnectDelayMaxMs: 10_000,
      },
      client: client as any,
      taskRuntime: taskRuntime as any,
      logger,
    });

    await service.start();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(client.registerDevice).toHaveBeenCalledTimes(2);
    expect(client.sendHeartbeat).toHaveBeenCalledTimes(3);
    expect(client.registerDevice).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(client.registerDevice).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(client.sendHeartbeat).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(client.sendHeartbeat).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(client.sendHeartbeat).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(logger.warn).not.toHaveBeenCalledWith(
      "wegent_heartbeat_failed",
      expect.objectContaining({ message: expect.stringContaining("Device ID mismatch") }),
    );

    await service.stop();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });
});
