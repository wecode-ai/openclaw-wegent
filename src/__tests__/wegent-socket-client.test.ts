import { afterEach, describe, expect, it, vi } from "vitest";
import { OPENCLAW_BIND_SHELL, OPENCLAW_DEVICE_TYPE } from "../device-type.js";
import { createWegentSocketClient } from "../client/wegent-socket-client.js";

type Handler = (...args: any[]) => void;

class FakeSocket {
  private handlers = new Map<string, Handler[]>();
  connected = true;
  readonly emits: Array<{ event: string; payload: unknown }> = [];
  readonly ackCalls: Array<{ event: string; payload: unknown; timeoutMs: number | null }> = [];
  timeoutMs: number | null = null;

  on(event: string, handler: Handler): this {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
    return this;
  }

  once(event: string, handler: Handler): this {
    const onceHandler: Handler = (...args: any[]) => {
      this.off(event, onceHandler);
      handler(...args);
    };
    return this.on(event, onceHandler);
  }

  off(event: string, handler: Handler): this {
    const list = this.handlers.get(event) ?? [];
    this.handlers.set(
      event,
      list.filter((item) => item !== handler),
    );
    return this;
  }

  emit(event: string, payload?: unknown): this {
    this.emits.push({ event, payload });
    return this;
  }

  timeout(ms: number): this {
    this.timeoutMs = ms;
    return this;
  }

  async emitWithAck(event: string, payload: unknown): Promise<any> {
    this.ackCalls.push({ event, payload, timeoutMs: this.timeoutMs });
    return { success: true, device_id: "device-1" };
  }

  disconnect(): this {
    this.connected = false;
    return this;
  }

  fire(event: string, payload: unknown): void {
    const list = this.handlers.get(event) ?? [];
    for (const handler of list) {
      handler(payload);
    }
  }
}

describe("wegent socket client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("always emits websocket lifecycle logs while keeping debug logs env-gated", async () => {
    vi.unstubAllEnvs();
    const fake = new FakeSocket();
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => fake as any),
        logger,
      },
    );

    await client.connect();

    expect(logger.info).toHaveBeenCalledWith(
      "websocket 建立连接",
      expect.objectContaining({
        backendUrl: "http://127.0.0.1:8000",
      }),
    );
    expect(logger.info).toHaveBeenCalledWith(
      "websocket 建连成功",
      expect.objectContaining({
        socketUrl: "http://127.0.0.1:8000/local-executor",
      }),
    );
    expect(logger.info).not.toHaveBeenCalledWith(
      "wegent_socket_connecting",
      expect.anything(),
    );
    expect(logger.info).not.toHaveBeenCalledWith(
      "wegent_socket_connected",
      expect.anything(),
    );

    vi.stubEnv("OPENCLAW_WEGENT_LOG_SOCKET", "1");
    const enabledLogger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const enabledClient = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => new FakeSocket() as any),
        logger: enabledLogger,
      },
    );
    await enabledClient.connect();
    expect(enabledLogger.info).toHaveBeenCalledWith(
      "wegent_socket_connecting",
      expect.objectContaining({
        backendUrl: "http://127.0.0.1:8000",
      }),
    );
  });

  it("logs websocket connect error and disconnect reason", async () => {
    const fake = new FakeSocket();
    fake.connected = false;
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => fake as any),
        logger,
      },
    );

    const connecting = client.connect();
    fake.fire("connect_error", new Error("auth failed"));
    await expect(connecting).rejects.toThrow("auth failed");
    fake.fire("disconnect", "transport close");

    expect(logger.error).toHaveBeenCalledWith(
      "websocket 建连失败，失败原因",
      expect.objectContaining({
        message: "auth failed",
      }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      "websocket 建连断开",
      expect.objectContaining({
        reason: "transport close",
      }),
    );
  });

  it("registers and sends heartbeat via ack calls", async () => {
    const fake = new FakeSocket();
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => fake as any),
      },
    );

    await client.connect();
    await client.registerDevice({
      device_id: "device-1",
      name: "Device",
      bind_shell: OPENCLAW_BIND_SHELL,
      device_type: OPENCLAW_DEVICE_TYPE,
      capabilities: ["cpu"],
      executor_version: "0.1.0",
    });
    await client.sendHeartbeat({
      device_id: "device-1",
      bind_shell: OPENCLAW_BIND_SHELL,
      device_type: OPENCLAW_DEVICE_TYPE,
      running_task_ids: [100],
      executor_version: "0.1.0",
    });

    expect(fake.ackCalls).toHaveLength(2);
    expect(fake.ackCalls[0]?.event).toBe("device:register");
    expect(fake.ackCalls[1]?.event).toBe("device:heartbeat");
    expect(fake.ackCalls[0]?.payload).toEqual(
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(fake.ackCalls[1]?.payload).toEqual(
      expect.objectContaining({
        bind_shell: OPENCLAW_BIND_SHELL,
        device_type: OPENCLAW_DEVICE_TYPE,
      }),
    );
    expect(fake.ackCalls[0]?.timeoutMs).toBe(4321);
  });

  it("routes task events to registered handlers", async () => {
    const fake = new FakeSocket();
    const onExecute = vi.fn(async () => undefined);
    const onCancel = vi.fn(async () => undefined);
    const onClose = vi.fn(async () => undefined);
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => fake as any),
      },
    );

    client.onTaskExecute(onExecute);
    client.onTaskCancel(onCancel);
    client.onTaskCloseSession(onClose);
    await client.connect();

    fake.fire("task:execute", { task_id: 1, subtask_id: 2, message_id: 3 });
    fake.fire("task:cancel", { task_id: 1, subtask_id: 2 });
    fake.fire("task:close-session", { task_id: 1 });

    expect(onExecute).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("logs received message type without raw payload", async () => {
    const fake = new FakeSocket();
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => fake as any),
        logger,
      },
    );

    await client.connect();

    const payload = {
      task_id: 1,
      subtask_id: 2,
      message_id: 3,
      input: "raw-text",
    };
    fake.fire("task:execute", payload);

    expect(logger.info).toHaveBeenCalledWith("wegent_message_type_received", {
      messageType: "task:execute",
      taskId: 1,
      subtaskId: 2,
      messageId: 3,
    });
    const messageTypeLog = logger.info.mock.calls.find(
      (call) => call[0] === "wegent_message_type_received",
    );
    expect(messageTypeLog?.[1]).not.toHaveProperty("input");
  });

  it("uses websocketUrl and appends namespace when only host is provided", async () => {
    const fake = new FakeSocket();
    const ioFactory = vi.fn(() => fake as any);
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        websocketUrl: "ws://10.0.0.2:9000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      { ioFactory },
    );

    await client.connect();

    expect(ioFactory).toHaveBeenCalledWith(
      "ws://10.0.0.2:9000/local-executor",
      expect.objectContaining({
        path: "/socket.io",
      }),
    );
  });

  it("logs outbound response chunk summary when socket debug logging is enabled", async () => {
    vi.stubEnv("OPENCLAW_WEGENT_LOG_SOCKET", "1");
    const fake = new FakeSocket();
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const client = createWegentSocketClient(
      {
        backendUrl: "http://127.0.0.1:8000",
        wsNamespace: "/local-executor",
        socketPath: "/socket.io",
        token: "wg-token",
        ackTimeoutMs: 4321,
        autoReconnect: true,
        reconnectDelayMs: 2000,
        reconnectDelayMaxMs: 10000,
      },
      {
        ioFactory: vi.fn(() => fake as any),
        logger,
      },
    );

    await client.connect();

    await client.emitResponse("response.completed", {
      task_id: 9,
      subtask_id: 8,
      message_id: 7,
      data: {
        response: {
          status: "completed",
          output: [
            { type: "function_call", call_id: "call-1", name: "Exec" },
            { type: "function_call_output", call_id: "call-1", output: "ok" },
            { type: "message", role: "assistant" },
          ],
        },
      },
    });

    expect(logger.info).toHaveBeenCalledWith(
      "wegent_outbound_response_chunk",
      expect.objectContaining({
        messageType: "response.completed",
        taskId: 9,
        subtaskId: 8,
        messageId: 7,
        responseStatus: "completed",
        outputItemCount: 3,
        outputItemTypes: ["function_call", "function_call_output", "message"],
        functionCallCount: 1,
        functionCallOutputCount: 1,
        hasToolItems: true,
      }),
    );
  });
});
