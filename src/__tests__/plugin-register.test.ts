import { describe, expect, it, vi } from "vitest";
import plugin from "../../index.js";

describe("plugin register", () => {
  it("registers tool hooks via api.on when available", () => {
    const on = vi.fn();
    const registerHook = vi.fn();

    plugin.register({
      runtime: {
        cfg: {},
        error: vi.fn(),
        log: vi.fn(),
      },
      logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
      on,
      registerHook,
      registerChannel: vi.fn(),
      registerGatewayMethod: vi.fn(),
    } as any);

    expect(on).toHaveBeenCalledWith("before_tool_call", expect.any(Function));
    expect(on).toHaveBeenCalledWith("after_tool_call", expect.any(Function));
  });

  it("registers wegent channel to OpenClaw", () => {
    const registerChannel = vi.fn();
    const registerGatewayMethod = vi.fn();
    const registerHook = vi.fn();

    plugin.register({
      runtime: {
        cfg: {},
        error: vi.fn(),
        log: vi.fn(),
      },
      registerChannel,
      registerGatewayMethod,
      registerHook,
    } as any);

    expect(registerChannel).toHaveBeenCalledTimes(1);
    const firstArg = registerChannel.mock.calls[0]?.[0];
    expect(firstArg?.plugin?.id).toBe("wegent-openclaw");
    expect(registerHook).toHaveBeenCalledWith(
      "before_tool_call",
      expect.any(Function),
      expect.objectContaining({ name: "wegent-before-tool-call" }),
    );
    expect(registerHook).toHaveBeenCalledWith(
      "after_tool_call",
      expect.any(Function),
      expect.objectContaining({ name: "wegent-after-tool-call" }),
    );
  });

  it("logs OpenClaw tool hook payload summaries", () => {
    const registerHook = vi.fn();
    const runtimeInfo = vi.fn();

    plugin.register({
      runtime: {
        cfg: {},
        error: vi.fn(),
        info: runtimeInfo,
      },
      registerHook,
      registerChannel: vi.fn(),
      registerGatewayMethod: vi.fn(),
    } as any);

    const beforeHandler = registerHook.mock.calls.find((call) => call[0] === "before_tool_call")?.[1] as
      | ((payload: unknown) => void)
      | undefined;
    const afterHandler = registerHook.mock.calls.find((call) => call[0] === "after_tool_call")?.[1] as
      | ((payload: unknown) => void)
      | undefined;

    expect(beforeHandler).toBeTypeOf("function");
    expect(afterHandler).toBeTypeOf("function");

    beforeHandler?.({
      runId: "run-1",
      toolName: "exec",
      toolCallId: "call-1",
      params: { cmd: "pwd" },
    });
    afterHandler?.({
      runId: "run-1",
      toolName: "exec",
      toolCallId: "call-1",
      result: { ok: true },
      error: null,
      durationMs: 10,
    });

    expect(runtimeInfo).toHaveBeenCalledWith(
      "wegent_openclaw_before_tool_call_event",
      expect.objectContaining({
        runId: "run-1",
        toolName: "exec",
        toolCallId: "call-1",
      }),
    );
    expect(runtimeInfo).toHaveBeenCalledWith(
      "wegent_openclaw_after_tool_call_event",
      expect.objectContaining({
        runId: "run-1",
        toolName: "exec",
        toolCallId: "call-1",
      }),
    );
  });

  it("falls back to runtime.log when runtime.info is unavailable", () => {
    const registerHook = vi.fn();
    const runtimeLog = vi.fn();

    plugin.register({
      runtime: {
        cfg: {},
        error: vi.fn(),
        log: runtimeLog,
      },
      registerHook,
      registerChannel: vi.fn(),
      registerGatewayMethod: vi.fn(),
    } as any);

    const beforeHandler = registerHook.mock.calls.find((call) => call[0] === "before_tool_call")?.[1] as
      | ((payload: unknown) => void)
      | undefined;
    const afterHandler = registerHook.mock.calls.find((call) => call[0] === "after_tool_call")?.[1] as
      | ((payload: unknown) => void)
      | undefined;

    beforeHandler?.({ runId: "run-log-1", toolName: "exec", toolCallId: "call-log-1", params: { cmd: "ls" } });
    afterHandler?.({ runId: "run-log-1", toolName: "exec", toolCallId: "call-log-1", result: { ok: true } });

    expect(runtimeLog).toHaveBeenCalledWith(
      "wegent_openclaw_before_tool_call_event",
      expect.objectContaining({
        runId: "run-log-1",
        toolName: "exec",
        toolCallId: "call-log-1",
      }),
    );
    expect(runtimeLog).toHaveBeenCalledWith(
      "wegent_openclaw_after_tool_call_event",
      expect.objectContaining({
        runId: "run-log-1",
        toolName: "exec",
        toolCallId: "call-log-1",
      }),
    );
  });

  it("falls back to api.logger when runtime info/log APIs are unavailable", () => {
    const registerHook = vi.fn();
    const apiLoggerInfo = vi.fn();
    const apiLoggerError = vi.fn();

    plugin.register({
      runtime: {
        cfg: {},
      },
      logger: {
        info: apiLoggerInfo,
        warn: vi.fn(),
        error: apiLoggerError,
      },
      registerHook,
      registerChannel: vi.fn(),
      registerGatewayMethod: vi.fn(),
    } as any);

    const beforeHandler = registerHook.mock.calls.find((call) => call[0] === "before_tool_call")?.[1] as
      | ((payload: unknown) => void)
      | undefined;
    const afterHandler = registerHook.mock.calls.find((call) => call[0] === "after_tool_call")?.[1] as
      | ((payload: unknown) => void)
      | undefined;

    beforeHandler?.({ runId: "run-fallback-1", toolName: "exec", toolCallId: "call-fallback-1", params: { cmd: "pwd" } });
    afterHandler?.({ runId: "run-fallback-1", toolName: "exec", toolCallId: "call-fallback-1", result: { ok: true } });

    const messages = apiLoggerInfo.mock.calls.map((call) => call[0]);
    expect(messages.some((message) => typeof message === "string" && message.includes("wegent_openclaw_before_tool_call_event"))).toBe(true);
    expect(messages.some((message) => typeof message === "string" && message.includes("wegent_openclaw_after_tool_call_event"))).toBe(true);
  });
});
