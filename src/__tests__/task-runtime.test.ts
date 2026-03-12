import { afterEach, describe, expect, it, vi } from "vitest";
import { createTaskRuntime } from "../runtime/task-runtime.js";
import type { ExecutionRequestLike } from "../types.js";

describe("task runtime", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("always logs first-character latency once per task", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };
    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await hooks.onDelta("a");
        await hooks.onDelta("bc");
        await hooks.onCompleted("abc");
      }),
      closeSession: vi.fn(async () => undefined),
    };
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy
      .mockReturnValueOnce(1_000)
      .mockReturnValueOnce(1_025);

    const runtime = createTaskRuntime({
      bridge,
      emitter,
      logger,
    });

    await runtime.startTask({
      task_id: 3,
      subtask_id: 4,
      message_id: 5,
      prompt: "hello",
    });

    expect(logger.info).toHaveBeenCalledWith("wegent_first_char_latency", {
      key: "3:4",
      taskId: 3,
      subtaskId: 4,
      latencyMs: 25,
    });
    expect(
      logger.info.mock.calls.filter((call) => call[0] === "wegent_first_char_latency"),
    ).toHaveLength(1);
  });

  it("streams delta and finishes with completed", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await hooks.onDelta("a");
        await hooks.onDelta("bc");
        await hooks.onCompleted("abc");
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
    });

    await runtime.startTask({
      task_id: 100,
      subtask_id: 200,
      message_id: 1,
      prompt: "hello",
    });

    expect(emitter.outputDelta).toHaveBeenCalledTimes(2);
    expect(emitter.completed).toHaveBeenCalledTimes(1);
    expect(runtime.listRunningTaskIds()).toEqual([]);
  });

  it("emits tool events before text delta when bridge reports tool lifecycle first", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      toolStarted: vi.fn(async () => undefined),
      toolResult: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await hooks.onToolStarted({
          call_id: "call-order-1",
          name: "Exec",
          arguments: "{\"cmd\":\"pwd\"}",
        });
        await hooks.onToolResult({
          call_id: "call-order-1",
          output: "{\"cwd\":\"/tmp\"}",
        });
        await hooks.onDelta("当前工作目录：/tmp");
        await hooks.onCompleted("当前工作目录：/tmp");
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
    });

    await runtime.startTask({
      task_id: 111,
      subtask_id: 222,
      message_id: 333,
      prompt: "执行pwd",
    });

    expect(emitter.toolStarted).toHaveBeenCalledTimes(1);
    expect(emitter.toolResult).toHaveBeenCalledTimes(1);
    expect(emitter.outputDelta).toHaveBeenCalledTimes(1);
    expect(emitter.completed).toHaveBeenCalledTimes(1);

    const toolStartOrder = emitter.toolStarted.mock.invocationCallOrder[0];
    const toolResultOrder = emitter.toolResult.mock.invocationCallOrder[0];
    const deltaOrder = emitter.outputDelta.mock.invocationCallOrder[0];
    expect(toolStartOrder).toBeLessThan(toolResultOrder);
    expect(toolResultOrder).toBeLessThan(deltaOrder);
  });

  it("emits incomplete only once when cancel is repeated", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    let capturedAbortSignal: AbortSignal | undefined;
    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        capturedAbortSignal = hooks.signal;
        await new Promise<void>((resolve) => {
          hooks.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
    });

    void runtime.startTask({
      task_id: 100,
      subtask_id: 200,
      message_id: 1,
      prompt: "hello",
    });

    await Promise.resolve();
    await runtime.cancelTask(100, 200);
    await runtime.cancelTask(100, 200);

    expect(capturedAbortSignal?.aborted).toBe(true);
    expect(emitter.incomplete).toHaveBeenCalledTimes(1);
  });

  it("closeSession interrupts matching tasks and calls bridge close", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await new Promise<void>((resolve) => {
          hooks.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({ bridge, emitter });
    void runtime.startTask({
      task_id: 9,
      subtask_id: 1,
      message_id: 1,
      prompt: "x",
    });
    await Promise.resolve();

    await runtime.closeSession(9);

    expect(emitter.incomplete).toHaveBeenCalledTimes(1);
    expect(emitter.incomplete).toHaveBeenCalledWith(
      expect.objectContaining({ task_id: 9, subtask_id: 1 }),
      "interrupted",
    );
    expect(bridge.closeSession).toHaveBeenCalledWith(9);
  });

  it("logs warning when cancel target task is missing", async () => {
    vi.stubEnv("OPENCLAW_WEGENT_LOG_TASK", "1");
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await new Promise<void>((resolve) => {
          hooks.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
      logger,
    });

    void runtime.startTask({
      task_id: 11,
      subtask_id: 22,
      message_id: 1,
      prompt: "hello",
    });
    await Promise.resolve();

    await runtime.cancelTask(99, 88);

    expect(logger.warn).toHaveBeenCalledWith("cancel_task_not_found", {
      key: "99:88",
      runningTaskCount: 1,
      runningTaskKeys: ["11:22"],
    });

    await runtime.cancelTask(11, 22);
  });

  it("logs when cancel is applied to a running task", async () => {
    vi.stubEnv("OPENCLAW_WEGENT_LOG_TASK", "1");
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const logger = {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };

    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await new Promise<void>((resolve) => {
          hooks.signal.addEventListener("abort", () => resolve(), { once: true });
        });
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
      logger,
    });

    void runtime.startTask({
      task_id: 77,
      subtask_id: 88,
      message_id: 1,
      prompt: "hello",
    });
    await Promise.resolve();

    await runtime.cancelTask(77, 88);

    expect(logger.info).toHaveBeenCalledWith("cancel_task_received", {
      key: "77:88",
      taskId: 77,
      subtaskId: 88,
    });
  });

  it("forwards structured completion payloads to emitter instead of flattening to text", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const completionResponse = {
      id: "resp_tool_2",
      object: "response",
      status: "completed",
      output: [
        {
          type: "function_call",
          id: "fc_2",
          call_id: "call_2",
          name: "Exec",
          arguments: "{\"cmd\":\"ls ~/Downloads\"}",
        },
        {
          type: "function_call_output",
          call_id: "call_2",
          output: "total 116",
        },
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "下载目录有 116 个项目" }],
        },
      ],
    };

    const bridge = {
      execute: vi.fn(async (_req: ExecutionRequestLike, hooks: any) => {
        await hooks.onCompleted(completionResponse as any);
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
    });

    await runtime.startTask({
      task_id: 501,
      subtask_id: 601,
      message_id: 701,
      prompt: "check downloads",
    });

    expect(emitter.completed).toHaveBeenCalledWith(
      expect.objectContaining({
        task_id: 501,
        subtask_id: 601,
        message_id: 701,
      }),
      expect.objectContaining({
        output: expect.arrayContaining([
          expect.objectContaining({
            type: "function_call",
            name: "Exec",
          }),
          expect.objectContaining({
            type: "function_call_output",
            output: "total 116",
          }),
        ]),
      }),
      undefined,
      undefined,
    );
  });
});
