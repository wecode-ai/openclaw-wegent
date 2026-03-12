import { describe, expect, it, vi } from "vitest";
import { createResponsesEmitter } from "../emitter/responses-emitter.js";

describe("responses emitter", () => {
  it("emits completed payload with full output text", async () => {
    const emitResponse = vi.fn(async () => undefined);
    const emitError = vi.fn(async () => undefined);
    const emitter = createResponsesEmitter({
      emitResponse,
      emitError,
    });

    await emitter.completed({ task_id: 1, subtask_id: 2, message_id: 3 }, "final text");

    expect(emitResponse).toHaveBeenCalledWith(
      "response.completed",
      expect.objectContaining({
        task_id: 1,
        subtask_id: 2,
        message_id: 3,
      }),
    );
  });

  it("emits delta with offset", async () => {
    const emitResponse = vi.fn(async () => undefined);
    const emitter = createResponsesEmitter({
      emitResponse,
      emitError: vi.fn(async () => undefined),
    });

    await emitter.outputDelta({ task_id: 1, subtask_id: 2, message_id: 3 }, "hello", 5);

    expect(emitResponse).toHaveBeenCalledWith(
      "response.output_text.delta",
      expect.objectContaining({
        data: expect.objectContaining({ delta: "hello", offset: 5 }),
      }),
    );
  });

  it("emits error payload", async () => {
    const emitError = vi.fn(async () => undefined);
    const emitter = createResponsesEmitter({
      emitResponse: vi.fn(async () => undefined),
      emitError,
    });

    await emitter.error({ task_id: 1, subtask_id: 2, message_id: 3 }, "boom", "internal_error");

    expect(emitError).toHaveBeenCalledWith(
      expect.objectContaining({
        task_id: 1,
        subtask_id: 2,
        data: expect.objectContaining({
          message: "boom",
          code: "internal_error",
        }),
      }),
    );
  });

  it("emits tool lifecycle events in responses-api format", async () => {
    const emitResponse = vi.fn(async () => undefined);
    const emitter = createResponsesEmitter({
      emitResponse,
      emitError: vi.fn(async () => undefined),
    });

    await emitter.toolStarted?.(
      { task_id: 1, subtask_id: 2, message_id: 3 },
      { call_id: "call-live-1", name: "Exec", arguments: "{\"cmd\":\"pwd\"}" },
    );
    await emitter.toolResult?.(
      { task_id: 1, subtask_id: 2, message_id: 3 },
      { call_id: "call-live-1", output: "{\"cwd\":\"/tmp\"}" },
    );

    expect(emitResponse).toHaveBeenNthCalledWith(
      1,
      "response.output_item.added",
      expect.objectContaining({
        task_id: 1,
        subtask_id: 2,
        message_id: 3,
        data: expect.objectContaining({
          item: expect.objectContaining({
            type: "function_call",
            call_id: "call-live-1",
            name: "Exec",
          }),
        }),
      }),
    );

    expect(emitResponse).toHaveBeenNthCalledWith(
      2,
      "response.function_call_arguments.done",
      expect.objectContaining({
        task_id: 1,
        subtask_id: 2,
        message_id: 3,
        data: expect.objectContaining({
          call_id: "call-live-1",
          output: "{\"cwd\":\"/tmp\"}",
        }),
      }),
    );
  });

  it("passes through structured completed response output including tool items", async () => {
    const emitResponse = vi.fn(async () => undefined);
    const emitter = createResponsesEmitter({
      emitResponse,
      emitError: vi.fn(async () => undefined),
    });

    const structuredResponse = {
      id: "resp_tool_1",
      object: "response",
      status: "completed",
      output: [
        {
          type: "function_call",
          id: "fc_1",
          call_id: "call_1",
          name: "Exec",
          arguments: "{\"cmd\":\"ls -la\"}",
        },
        {
          type: "function_call_output",
          call_id: "call_1",
          output: "total 2",
        },
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "done" }],
        },
      ],
    };

    await (emitter.completed as any)(
      { task_id: 9, subtask_id: 8, message_id: 7 },
      structuredResponse,
    );

    expect(emitResponse).toHaveBeenCalledWith(
      "response.completed",
      expect.objectContaining({
        task_id: 9,
        subtask_id: 8,
        message_id: 7,
        data: expect.objectContaining({
          response: expect.objectContaining({
            output: expect.arrayContaining([
              expect.objectContaining({
                type: "function_call",
                name: "Exec",
              }),
              expect.objectContaining({
                type: "function_call_output",
                output: "total 2",
              }),
            ]),
          }),
        }),
      }),
    );
  });
});
