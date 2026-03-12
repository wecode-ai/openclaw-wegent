import { describe, expect, it, vi } from "vitest";
import { createResponsesEmitter } from "../../emitter/responses-emitter.js";
import { createTaskRuntime } from "../../runtime/task-runtime.js";

describe("wegent task runtime integration", () => {
  it("execute -> delta -> completed", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };

    const bridge = {
      execute: vi.fn(async (_req: any, hooks: any) => {
        await hooks.onDelta("hello");
        await hooks.onCompleted("hello");
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
    });
    await runtime.startTask({
      task_id: 1,
      subtask_id: 2,
      message_id: 3,
      prompt: "test",
    });

    expect(emitter.outputDelta).toHaveBeenCalledTimes(1);
    expect(emitter.completed).toHaveBeenCalledTimes(1);
    expect(emitter.error).not.toHaveBeenCalled();
  });

  it("cancel emits incomplete and avoids duplicate terminal events", async () => {
    const emitter = {
      outputDelta: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      incomplete: vi.fn(async () => undefined),
      error: vi.fn(async () => undefined),
    };
    const bridge = {
      execute: vi.fn(async (_req: any, hooks: any) => {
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
      task_id: 1,
      subtask_id: 2,
      message_id: 3,
      prompt: "test",
    });
    await Promise.resolve();

    await runtime.cancelTask(1, 2);
    await runtime.cancelTask(1, 2);

    expect(emitter.incomplete).toHaveBeenCalledTimes(1);
    expect(emitter.completed).not.toHaveBeenCalled();
  });

  it("emits structured response.completed payload through task runtime path", async () => {
    const emitResponse = vi.fn(async () => undefined);
    const emitError = vi.fn(async () => undefined);
    const emitter = createResponsesEmitter({
      emitResponse,
      emitError,
    });

    const bridge = {
      execute: vi.fn(async (_req: any, hooks: any) => {
        await hooks.onCompleted({
          id: "resp-structured-e2e",
          object: "response",
          status: "completed",
          output: [
            {
              type: "function_call",
              id: "fc-e2e-1",
              call_id: "call-e2e-1",
              name: "Exec",
              arguments: "{\"cmd\":\"ls\"}",
            },
            {
              type: "function_call_output",
              call_id: "call-e2e-1",
              output: "total 1",
            },
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: "done" }],
            },
          ],
        });
      }),
      closeSession: vi.fn(async () => undefined),
    };

    const runtime = createTaskRuntime({
      bridge,
      emitter,
    });

    await runtime.startTask({
      task_id: 41,
      subtask_id: 42,
      message_id: 43,
      prompt: "structured",
    });

    expect(emitResponse).toHaveBeenCalledWith(
      "response.completed",
      expect.objectContaining({
        task_id: 41,
        subtask_id: 42,
        message_id: 43,
        data: expect.objectContaining({
          response: expect.objectContaining({
            output: expect.arrayContaining([
              expect.objectContaining({
                type: "function_call",
                name: "Exec",
              }),
              expect.objectContaining({
                type: "function_call_output",
                output: "total 1",
              }),
            ]),
          }),
        }),
      }),
    );
    expect(emitError).not.toHaveBeenCalled();
  });
});
