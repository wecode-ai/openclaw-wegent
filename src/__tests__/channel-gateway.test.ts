import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  buildDefaultWegentService: vi.fn(),
  getWegentRuntime: vi.fn(),
  setWegentService: vi.fn(),
  stopWegentServiceIfRunning: vi.fn(async () => undefined),
}));

vi.mock("../bootstrap.js", () => ({
  buildDefaultWegentService: mocks.buildDefaultWegentService,
}));

vi.mock("../runtime.js", () => ({
  getWegentRuntime: mocks.getWegentRuntime,
  setWegentService: mocks.setWegentService,
  stopWegentServiceIfRunning: mocks.stopWegentServiceIfRunning,
}));

import { wegentChannelPlugin } from "../channel.js";

describe("wegent gateway startAccount", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
    mocks.stopWegentServiceIfRunning.mockImplementation(async () => undefined);
  });

  it("requires gateway env var for lifecycle logs", async () => {
    vi.unstubAllEnvs();
    const service = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      isRunning: vi.fn(() => true),
    };
    mocks.getWegentRuntime.mockReturnValue({});
    mocks.buildDefaultWegentService.mockImplementation(() => service);

    const logger = {
      info: vi.fn(),
      error: vi.fn(),
    };
    const abortController = new AbortController();
    abortController.abort();
    const startAccount = (wegentChannelPlugin as any).gateway.startAccount as (ctx: any) => Promise<void>;
    await startAccount({
      accountId: "default",
      cfg: {
        channels: {
          wegent: {
            backendUrl: "http://127.0.0.1:8000",
            token: "wg-1",
          },
        },
      },
      runtime: {},
      log: logger,
      setStatus: vi.fn(),
      abortSignal: abortController.signal,
    });

    expect(logger.info).not.toHaveBeenCalledWith("[wegent:default] starting service");

    vi.stubEnv("OPENCLAW_WEGENT_LOG_GATEWAY", "1");
    const enabledLogger = {
      info: vi.fn(),
      error: vi.fn(),
    };
    const enabledAbortController = new AbortController();
    enabledAbortController.abort();
    await startAccount({
      accountId: "default",
      cfg: {
        channels: {
          wegent: {
            backendUrl: "http://127.0.0.1:8000",
            token: "wg-1",
          },
        },
      },
      runtime: {},
      log: enabledLogger,
      setStatus: vi.fn(),
      abortSignal: enabledAbortController.signal,
    });
    expect(enabledLogger.info).toHaveBeenCalledWith("[wegent:default] starting service");
  });

  it("always emits plugin connection lifecycle logs", async () => {
    vi.unstubAllEnvs();
    const registerPayload = {
      device_id: "real-device-id",
      name: "real-device-name",
      bind_shell: "openclaw",
      device_type: "local",
      capabilities: ["cpu"],
      executor_version: "1.0.0",
    };
    const service = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      isRunning: vi.fn(() => true),
    };
    mocks.getWegentRuntime.mockReturnValue({});
    mocks.buildDefaultWegentService.mockImplementation((runtime: Record<string, unknown>) => {
      service.start.mockImplementationOnce(async () => {
        (runtime as {
          onRegisterPayload?: (payload: Record<string, unknown>) => void;
        }).onRegisterPayload?.(registerPayload);
      });
      return service;
    });

    const logger = {
      info: vi.fn(),
      error: vi.fn(),
    };
    const abortController = new AbortController();
    abortController.abort();
    const startAccount = (wegentChannelPlugin as any).gateway.startAccount as (ctx: any) => Promise<void>;
    await startAccount({
      accountId: "default",
      cfg: {
        channels: {
          wegent: {
            backendUrl: "http://127.0.0.1:8000",
            token: "wg-1",
          },
        },
      },
      runtime: {},
      log: logger,
      setStatus: vi.fn(),
      abortSignal: abortController.signal,
    });

    expect(logger.info).toHaveBeenCalledWith("[wegent:default] 插件 建立连接", undefined);
    expect(logger.info).toHaveBeenCalledWith(
      "[wegent:default] 插件 建连请求体",
      expect.objectContaining({
        event: "device:register",
        payload: expect.objectContaining({
          device_id: "real-device-id",
          name: "real-device-name",
          bind_shell: "openclaw",
          device_type: "local",
          capabilities: ["cpu"],
          executor_version: "1.0.0",
        }),
      }),
    );
    expect(logger.info).toHaveBeenCalledWith("[wegent:default] 插件 建连成功", undefined);
    expect(logger.info).toHaveBeenCalledWith("[wegent:default] 插件 建连断开", undefined);
  });

  it("logs plugin connection failure reason", async () => {
    vi.unstubAllEnvs();
    const service = {
      start: vi.fn(async () => {
        throw new Error("dial failed");
      }),
      stop: vi.fn(async () => undefined),
      isRunning: vi.fn(() => false),
    };
    mocks.getWegentRuntime.mockReturnValue({});
    mocks.buildDefaultWegentService.mockImplementation(() => service);

    const logger = {
      info: vi.fn(),
      error: vi.fn(),
    };
    const abortController = new AbortController();
    const startAccount = (wegentChannelPlugin as any).gateway.startAccount as (ctx: any) => Promise<void>;
    await expect(startAccount({
      accountId: "default",
      cfg: {
        channels: {
          wegent: {
            backendUrl: "http://127.0.0.1:8000",
            token: "wg-1",
          },
        },
      },
      runtime: {},
      log: logger,
      setStatus: vi.fn(),
      abortSignal: abortController.signal,
    })).rejects.toThrow("dial failed");

    expect(logger.error).toHaveBeenCalledWith(
      "[wegent:default] 插件 建连失败，失败原因",
      expect.objectContaining({
        reason: "dial failed",
      }),
    );
  });

  it("uses plugin runtime instead of ctx.runtime when building service runtime", async () => {
    const service = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      isRunning: vi.fn(() => true),
    };
    const pluginRuntime = {
      channel: {
        reply: { dispatchReplyFromConfig: vi.fn() },
        routing: { resolveAgentRoute: vi.fn() },
      },
      config: { loadConfig: vi.fn(async () => ({})) },
    };
    mocks.getWegentRuntime.mockReturnValue(pluginRuntime);

    mocks.buildDefaultWegentService.mockImplementation(() => service);

    const abortController = new AbortController();
    abortController.abort();
    const startAccount = (wegentChannelPlugin as any).gateway.startAccount as (ctx: any) => Promise<void>;
    await startAccount({
      accountId: "default",
      cfg: {
        channels: {
          wegent: {
            backendUrl: "http://127.0.0.1:8000",
            token: "wg-1",
          },
        },
      },
      runtime: { channel: null, config: null, fromCtx: true },
      log: {
        info: vi.fn(),
        error: vi.fn(),
      },
      setStatus: vi.fn(),
      abortSignal: abortController.signal,
    });

    const runtimeArg = mocks.buildDefaultWegentService.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    if (!runtimeArg) {
      throw new Error("service runtime argument should be captured");
    }
    expect(runtimeArg.channel).toBe(pluginRuntime.channel);
    expect(runtimeArg.config).toBe(pluginRuntime.config);
    expect(runtimeArg.fromCtx).toBeUndefined();
  });

  it("keeps logger binding when service uses runtime.log/runtime.error", async () => {
    vi.stubEnv("OPENCLAW_WEGENT_LOG_GATEWAY", "1");
    const service = {
      start: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      isRunning: vi.fn(() => true),
    };

    mocks.buildDefaultWegentService.mockImplementation((runtime: Record<string, unknown>) => {
      (runtime.log as ((message: string) => void) | undefined)?.("service-start-log");
      (runtime.error as ((message: string) => void) | undefined)?.("service-start-error");
      return service;
    });

    const infoCalls: string[] = [];
    const errorCalls: string[] = [];
    const logger = {
      prefix: "ctx-log",
      info(this: { prefix: string }, message: string): void {
        if (this.prefix !== "ctx-log") {
          throw new Error("logger this binding lost for info");
        }
        infoCalls.push(message);
      },
      error(this: { prefix: string }, message: string): void {
        if (this.prefix !== "ctx-log") {
          throw new Error("logger this binding lost for error");
        }
        errorCalls.push(message);
      },
    };

    const abortController = new AbortController();
    abortController.abort();
    mocks.getWegentRuntime.mockReturnValue({});

    const startAccount = (wegentChannelPlugin as any).gateway.startAccount as (ctx: any) => Promise<void>;
    await expect(
      startAccount({
        accountId: "default",
        cfg: {
          channels: {
            wegent: {
              backendUrl: "http://127.0.0.1:8000",
              token: "wg-1",
            },
          },
        },
        runtime: {},
        log: logger,
        setStatus: vi.fn(),
        abortSignal: abortController.signal,
      }),
    ).resolves.toBeUndefined();

    expect(service.start).toHaveBeenCalledTimes(1);
    expect(infoCalls).toContain("[wegent:default] starting service");
    expect(errorCalls).toContain("service-start-error");
  });
});
