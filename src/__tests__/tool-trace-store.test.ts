import { describe, expect, it } from "vitest";
import { createToolTraceStore } from "../runtime/tool-trace-store.js";

describe("tool trace store", () => {
  it("builds completed output with function_call + function_call_output + message", () => {
    const store = createToolTraceStore();
    const taskKey = "1:2:3";

    store.beginTask(taskKey, { task_id: 1, subtask_id: 2, message_id: 3 }, "agent:main:wegent:direct:wegent-task-1");
    store.bindRun(taskKey, "run-1");
    store.recordBeforeToolCall({ runId: "run-1", toolName: "Exec", params: { cmd: "ls" }, toolCallId: "call-1" });
    store.recordAfterToolCall({ runId: "run-1", toolName: "Exec", result: "total 1", toolCallId: "call-1" });

    const completion = store.buildCompletedResponse(taskKey, "done");
    expect(completion?.output).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "function_call", call_id: "call-1", name: "Exec" }),
        expect.objectContaining({ type: "function_call_output", call_id: "call-1" }),
        expect.objectContaining({ type: "message", role: "assistant" }),
      ]),
    );
  });

  it("keeps deterministic multi-tool ordering when toolCallId is missing", () => {
    const store = createToolTraceStore();
    const taskKey = "11:22:33";
    store.beginTask(taskKey, { task_id: 11, subtask_id: 22, message_id: 33 }, "agent:main:wegent:direct:wegent-task-11");
    store.bindRun(taskKey, "run-11");

    store.recordBeforeToolCall({ runId: "run-11", toolName: "Exec", params: { cmd: "ls" } });
    store.recordAfterToolCall({ runId: "run-11", toolName: "Exec", result: { ok: true } });
    store.recordBeforeToolCall({ runId: "run-11", toolName: "Read", params: { path: "/tmp/a" } });
    store.recordAfterToolCall({ runId: "run-11", toolName: "Read", result: "done" });

    const completion = store.buildCompletedResponse(taskKey, "all done");
    const items = completion?.output ?? [];
    const callItems = items.filter((item) => item.type === "function_call");
    const outputItems = items.filter((item) => item.type === "function_call_output");

    expect(callItems).toHaveLength(2);
    expect(outputItems).toHaveLength(2);
    expect(callItems[0]).toEqual(expect.objectContaining({
      type: "function_call",
      call_id: "call_auto_1",
      name: "Exec",
    }));
    expect(outputItems[0]).toEqual(expect.objectContaining({
      type: "function_call_output",
      call_id: "call_auto_1",
    }));
    expect(callItems[1]).toEqual(expect.objectContaining({
      type: "function_call",
      call_id: "call_auto_2",
      name: "Read",
    }));
  });

  it("recovers valid tool pair when after_tool_call arrives before before_tool_call", () => {
    const store = createToolTraceStore();
    const taskKey = "21:22:23";
    store.beginTask(taskKey, { task_id: 21, subtask_id: 22, message_id: 23 }, "agent:main:wegent:direct:wegent-task-21");
    store.bindRun(taskKey, "run-21");

    store.recordAfterToolCall({ runId: "run-21", toolName: "Exec", result: "late first", toolCallId: "call-late-1" });
    store.recordBeforeToolCall({ runId: "run-21", toolName: "Exec", params: { cmd: "pwd" }, toolCallId: "call-late-1" });

    const completion = store.buildCompletedResponse(taskKey, "done");
    expect(completion?.output).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "function_call",
        call_id: "call-late-1",
        name: "Exec",
        arguments: "{\"cmd\":\"pwd\"}",
      }),
      expect.objectContaining({
        type: "function_call_output",
        call_id: "call-late-1",
        output: "\"late first\"",
      }),
    ]));
  });

  it("serializes non-string tool results safely", () => {
    const store = createToolTraceStore();
    const taskKey = "31:32:33";
    store.beginTask(taskKey, { task_id: 31, subtask_id: 32, message_id: 33 }, "agent:main:wegent:direct:wegent-task-31");
    store.bindRun(taskKey, "run-31");

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    store.recordBeforeToolCall({ runId: "run-31", toolName: "Exec", params: { cmd: "echo hi" }, toolCallId: "call-safe-1" });
    store.recordAfterToolCall({ runId: "run-31", toolName: "Exec", result: circular, toolCallId: "call-safe-1" });

    const completion = store.buildCompletedResponse(taskKey, "ok");
    expect(completion?.output).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "function_call_output",
        call_id: "call-safe-1",
        output: "[object Object]",
      }),
    ]));
  });

  it("includes wegent blocks in completed response for cloud-device rendering", () => {
    const store = createToolTraceStore();
    const taskKey = "41:42:43";
    store.beginTask(taskKey, { task_id: 41, subtask_id: 42, message_id: 43 }, "agent:main:wegent:direct:wegent-task-41");
    store.bindRun(taskKey, "run-41");

    store.recordBeforeToolCall({ runId: "run-41", toolName: "Exec", params: { cmd: "pwd" }, toolCallId: "call-block-1" });
    store.recordAfterToolCall({ runId: "run-41", toolName: "Exec", result: { cwd: "/tmp" }, toolCallId: "call-block-1" });

    const completion = store.buildCompletedResponse(taskKey, "当前工作目录：/tmp");

    expect(completion?.blocks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "call-block-1",
        type: "tool",
        tool_use_id: "call-block-1",
        tool_name: "Exec",
        status: "done",
      }),
      expect.objectContaining({
        type: "text",
        content: "当前工作目录：/tmp",
        status: "done",
      }),
    ]));
  });
});
