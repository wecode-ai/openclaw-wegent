import { describe, expect, it, vi } from "vitest";
import { createOpenclawBridge } from "../runtime/openclaw-bridge.js";
import { recordAfterToolHook, recordBeforeToolHook } from "../runtime/tool-trace-runtime.js";

describe("openclaw bridge", () => {
  it("keeps input_text in body and maps input_image into media payload fields", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-image",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const saveMediaBuffer = vi.fn(async () => ({
      path: "/tmp/inbound/CleanShot.png",
      contentType: "image/png",
    }));
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(async () => undefined);

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          media: { saveMediaBuffer },
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 500,
        subtask_id: 600,
        message_id: 700,
        user: { id: "user-image", name: "ImageUser" },
        prompt: [
          { type: "input_text", text: "这是啥？" },
          {
            type: "input_image",
            image_url: "data:image/png;base64,AAAABBBBCCCCDDDDEEEEFFFF",
          },
        ],
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    const inboundCtx = finalizeInboundContext.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(saveMediaBuffer).toHaveBeenCalledTimes(1);
    expect(inboundCtx?.Body).toBe("这是啥？");
    expect(inboundCtx?.BodyForAgent).toBe("这是啥？");
    expect(inboundCtx?.RawBody).toBe("这是啥？");
    expect(inboundCtx?.Body).not.toContain("AAAABBBBCCCCDDDDEEEEFFFF");
    expect(inboundCtx?.MediaPath).toBe("/tmp/inbound/CleanShot.png");
    expect(inboundCtx?.MediaUrl).toBe("/tmp/inbound/CleanShot.png");
    expect(inboundCtx?.MediaType).toBe("image/png");
    expect(inboundCtx?.MediaPaths).toEqual(["/tmp/inbound/CleanShot.png"]);
    expect(inboundCtx?.MediaUrls).toEqual(["/tmp/inbound/CleanShot.png"]);
    expect(inboundCtx?.MediaTypes).toEqual(["image/png"]);
    expect(onCompleted).toHaveBeenCalledWith("");
  });

  it("uses attachment URL fallback for data-image prompts when media persistence is unavailable", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-image-url-fallback",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(async () => undefined);

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 510,
        subtask_id: 610,
        message_id: 710,
        user: { id: "user-image-url-fallback", name: "ImageFallback" },
        prompt: [
          {
            type: "input_text",
            text: "<attachment>\n[Image Attachment: demo.png | URL: /api/attachments/48537/download | File Path: /tmp/demo.png]\n</attachment>\n\n这是啥？",
          },
          {
            type: "input_image",
            image_url: "data:image/png;base64,AAAABBBBCCCCDDDDEEEEFFFF",
          },
        ],
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    const inboundCtx = finalizeInboundContext.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(inboundCtx?.Body).toContain("这是啥？");
    expect(inboundCtx?.Body).not.toContain("AAAABBBBCCCCDDDDEEEEFFFF");
    expect(inboundCtx?.MediaPath).toBe("/api/attachments/48537/download");
    expect(inboundCtx?.MediaUrl).toBe("/api/attachments/48537/download");
    expect(inboundCtx?.MediaPaths).toEqual(["/api/attachments/48537/download"]);
    expect(inboundCtx?.MediaUrls).toEqual(["/api/attachments/48537/download"]);
    expect(onCompleted).toHaveBeenCalledWith("");
  });

  it("extracts nested [User Question] text and strips attachment metadata while mapping nested input_image", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-nested",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const saveMediaBuffer = vi.fn(async () => ({
      path: "/tmp/inbound/nested.png",
      contentType: "image/png",
    }));
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(async () => undefined);

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          media: { saveMediaBuffer },
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 520,
        subtask_id: 620,
        message_id: 720,
        user: { id: "user-nested", name: "NestedUser" },
        prompt: [
          {
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: "<attachment>\n[Image Attachment: demo.png | URL: /api/attachments/48567/download]\n</attachment>\n\n[User Question]:\n再看看这个",
              },
              {
                type: "input_image",
                image_url: "data:image/png;base64,AAAABBBBCCCCDDDDEEEEFFFF",
              },
            ],
          },
        ],
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    const inboundCtx = finalizeInboundContext.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(inboundCtx?.Body).toBe("再看看这个");
    expect(inboundCtx?.Body).not.toContain("AAAABBBBCCCCDDDDEEEEFFFF");
    expect(inboundCtx?.Body).not.toContain("<attachment>");
    expect(inboundCtx?.MediaPath).toBe("/tmp/inbound/nested.png");
    expect(inboundCtx?.MediaType).toBe("image/png");
    expect(onCompleted).toHaveBeenCalledWith("");
  });

  it("keeps plain user text while removing attachment wrapper for top-level prompt blocks", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-top-level-question",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(async () => undefined);

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 530,
        subtask_id: 630,
        message_id: 730,
        user: { id: "user-top-level-question", name: "TopQuestionUser" },
        prompt: [
          {
            type: "input_text",
            text: "<attachment>\n[Image Attachment: demo.png | URL: /api/attachments/48576/download]\n</attachment>\n\n[User Question]:\n再来一次",
          },
          {
            type: "input_image",
            image_url: "data:image/png;base64,AAAABBBBCCCCDDDDEEEEFFFF",
          },
        ],
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    const inboundCtx = finalizeInboundContext.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(inboundCtx?.Body).toBe("再来一次");
    expect(inboundCtx?.Body).not.toContain("<attachment>");
    expect(inboundCtx?.MediaPath).toBe("/api/attachments/48576/download");
    expect(onCompleted).toHaveBeenCalledWith("");
  });

  it("falls back to channel reply dispatcher when execute API is unavailable", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-1",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(
      async (params: {
        dispatcherOptions: {
          deliver: (payload: { text?: string; body?: string }) => Promise<void>;
        };
      }) => {
        await params.dispatcherOptions.deliver({ text: "hello " });
        await params.dispatcherOptions.deliver({ text: "world" });
      },
    );

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 1,
        subtask_id: 2,
        message_id: 3,
        user: { id: "user-1", name: "Alice" },
        prompt: "ping",
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect(resolveAgentRoute).toHaveBeenCalledWith(expect.objectContaining({
      channel: "wegent-openclaw",
      accountId: "default",
      peer: { kind: "direct", id: "wegent-task-1" },
    }));
    const inboundCtx = finalizeInboundContext.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(inboundCtx?.SessionKey).toBe("agent:main:wegent:direct:wegent-task-1");
    expect(inboundCtx?.SenderName).toBe("wegent-task-1");
    expect(inboundCtx?.ConversationLabel).toBe("wegent-task-1");
    expect(dispatchReplyWithBufferedBlockDispatcher).toHaveBeenCalledTimes(1);
    expect(onDelta).toHaveBeenCalledTimes(2);
    expect(onDelta).toHaveBeenNthCalledWith(1, "hello ");
    expect(onDelta).toHaveBeenNthCalledWith(2, "world");
    expect(onCompleted).toHaveBeenCalledWith("hello world");
    expect(onError).not.toHaveBeenCalled();
  });

  it("streams incremental deltas from partial snapshots without duplicate final replay", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-partial",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(
      async (params: {
        dispatcherOptions: {
          deliver: (payload: { text?: string; body?: string }) => Promise<void>;
        };
        replyOptions?: {
          onPartialReply?: (payload: { text?: string; body?: string }) => Promise<void>;
        };
      }) => {
        await params.replyOptions?.onPartialReply?.({ text: "h" });
        await params.replyOptions?.onPartialReply?.({ text: "he" });
        await params.replyOptions?.onPartialReply?.({ text: "hello" });
        await params.dispatcherOptions.deliver({ text: "hello" });
      },
    );

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 100,
        subtask_id: 200,
        message_id: 300,
        user: { id: "user-partial", name: "Partial" },
        prompt: "partial stream",
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    expect(onDelta).toHaveBeenCalledTimes(3);
    expect(onDelta).toHaveBeenNthCalledWith(1, "h");
    expect(onDelta).toHaveBeenNthCalledWith(2, "e");
    expect(onDelta).toHaveBeenNthCalledWith(3, "llo");
    expect(onCompleted).toHaveBeenCalledWith("hello");
    expect(dispatchReplyWithBufferedBlockDispatcher).toHaveBeenCalledWith(expect.objectContaining({
      replyOptions: expect.objectContaining({
        disableBlockStreaming: true,
      }),
    }));
    expect(onError).not.toHaveBeenCalled();
  });

  it("streams deliver blocks immediately when no partial stream exists in compat path", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-2",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const createReplyDispatcherWithTyping = vi.fn(({ deliver }: {
      deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => Promise<void>;
    }) => ({
      dispatcher: {
        deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => deliver(payload, info),
      },
      replyOptions: { fromTyping: true },
      markDispatchIdle: vi.fn(),
    }));
    const dispatchReplyFromConfig = vi.fn(async (params: {
      dispatcher: {
        deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => Promise<void>;
      };
    }) => {
      await params.dispatcher.deliver({ text: "compat " }, { kind: "block" });
      await params.dispatcher.deliver({ text: "path" }, { kind: "final" });
      return { queuedFinal: true, counts: { final: 1 } };
    });

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            createReplyDispatcherWithTyping,
            dispatchReplyFromConfig,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 10,
        subtask_id: 20,
        message_id: 30,
        user: { id: "user-2", name: "Bob" },
        prompt: "pong",
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    expect(loadConfig).toHaveBeenCalledTimes(1);
    expect(resolveAgentRoute).toHaveBeenCalledWith(expect.objectContaining({
      channel: "wegent-openclaw",
      accountId: "default",
      peer: { kind: "direct", id: "wegent-task-10" },
    }));
    expect(createReplyDispatcherWithTyping).toHaveBeenCalledTimes(1);
    expect(dispatchReplyFromConfig).toHaveBeenCalledTimes(1);
    expect(onDelta).toHaveBeenCalledTimes(2);
    expect(onDelta).toHaveBeenNthCalledWith(1, "compat ");
    expect(onDelta).toHaveBeenNthCalledWith(2, "path");
    expect(onCompleted).toHaveBeenCalledWith("compat path");
    expect(dispatchReplyFromConfig).toHaveBeenCalledWith(expect.objectContaining({
      replyOptions: expect.objectContaining({
        disableBlockStreaming: true,
      }),
    }));
    expect(onError).not.toHaveBeenCalled();
  });

  it("uses partial snapshots in compat path and avoids duplicate delta from final deliver", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-compat-partial",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const createReplyDispatcherWithTyping = vi.fn(({ deliver }: {
      deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => Promise<void>;
    }) => ({
      dispatcher: {
        deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => deliver(payload, info),
      },
      replyOptions: { fromTyping: true },
      markDispatchIdle: vi.fn(),
    }));
    const dispatchReplyFromConfig = vi.fn(async (params: {
      dispatcher: {
        deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => Promise<void>;
      };
      replyOptions?: {
        onPartialReply?: (payload: { text?: string; body?: string }) => Promise<void>;
      };
    }) => {
      await params.replyOptions?.onPartialReply?.({ text: "compat " });
      await params.replyOptions?.onPartialReply?.({ text: "compat path" });
      await params.dispatcher.deliver({ text: "compat path" }, { kind: "final" });
      return { queuedFinal: true, counts: { final: 1 } };
    });

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            createReplyDispatcherWithTyping,
            dispatchReplyFromConfig,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 101,
        subtask_id: 201,
        message_id: 301,
        user: { id: "user-compat-partial", name: "CompatPartial" },
        prompt: "compat partial stream",
      },
      {
        onDelta,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    expect(onDelta).toHaveBeenCalledTimes(2);
    expect(onDelta).toHaveBeenNthCalledWith(1, "compat ");
    expect(onDelta).toHaveBeenNthCalledWith(2, "path");
    expect(onCompleted).toHaveBeenCalledWith("compat path");
    expect(onError).not.toHaveBeenCalled();
  });

  it("emits structured response completion payload when tool trace exists for task run", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-structured",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(
      async (params: {
        dispatcherOptions: {
          deliver: (payload: { text?: string; body?: string }) => Promise<void>;
        };
        replyOptions?: {
          onAgentRunStart?: (payload: unknown) => Promise<void> | void;
        };
      }) => {
        const runId = "run-structured-1";
        await params.replyOptions?.onAgentRunStart?.({ runId });
        await recordBeforeToolHook({
          runId,
          toolName: "Exec",
          params: { cmd: "ls" },
          toolCallId: "call-structured-1",
        });
        await recordAfterToolHook({
          runId,
          toolName: "Exec",
          result: "total 1",
          toolCallId: "call-structured-1",
        });
        await params.dispatcherOptions.deliver({ text: "done" });
      },
    );

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onDelta = vi.fn(async () => undefined);
    const onToolStarted = vi.fn(async () => undefined);
    const onToolResult = vi.fn(async () => undefined);
    const onCompleted = vi.fn(async () => undefined);
    const onError = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 901,
        subtask_id: 902,
        message_id: 903,
        user: { id: "user-structured", name: "Structured" },
        prompt: "show tools",
      },
      {
        onDelta,
        onToolStarted,
        onToolResult,
        onCompleted,
        onError,
        signal: new AbortController().signal,
      },
    );

    expect(onToolStarted).toHaveBeenCalledTimes(1);
    expect(onToolResult).toHaveBeenCalledTimes(1);
    expect(onToolStarted).toHaveBeenCalledWith(expect.objectContaining({
      call_id: "call-structured-1",
      name: "Exec",
    }));
    expect(onToolResult).toHaveBeenCalledWith(expect.objectContaining({
      call_id: "call-structured-1",
      output: "\"total 1\"",
    }));
    const toolStartOrder = onToolStarted.mock.invocationCallOrder[0];
    const toolResultOrder = onToolResult.mock.invocationCallOrder[0];
    const deltaOrder = onDelta.mock.invocationCallOrder[0];
    expect(toolStartOrder).toBeLessThan(toolResultOrder);
    expect(toolResultOrder).toBeLessThan(deltaOrder);

    expect(onCompleted).toHaveBeenCalledWith(expect.objectContaining({
      output: expect.arrayContaining([
        expect.objectContaining({ type: "function_call", call_id: "call-structured-1", name: "Exec" }),
        expect.objectContaining({ type: "function_call_output", call_id: "call-structured-1" }),
        expect.objectContaining({ type: "message", role: "assistant" }),
      ]),
    }));
  });

  it("keeps text-only completion when no trace is captured", async () => {
    const loadConfig = vi.fn(async () => ({ channels: { wegent: {} } }));
    const resolveAgentRoute = vi.fn(() => ({
      agentId: "main",
      accountId: "default",
      sessionKey: "agent:main:wegent:direct:user-plain",
    }));
    const finalizeInboundContext = vi.fn((ctx: Record<string, unknown>) => ctx);
    const dispatchReplyWithBufferedBlockDispatcher = vi.fn(
      async (params: {
        dispatcherOptions: {
          deliver: (payload: { text?: string; body?: string }) => Promise<void>;
        };
      }) => {
        await params.dispatcherOptions.deliver({ text: "plain completion" });
      },
    );

    const bridge = createOpenclawBridge({
      runtime: {
        config: { loadConfig },
        channel: {
          routing: { resolveAgentRoute },
          reply: {
            finalizeInboundContext,
            dispatchReplyWithBufferedBlockDispatcher,
          },
        },
      },
    });

    const onCompleted = vi.fn(async () => undefined);

    await bridge.execute(
      {
        task_id: 910,
        subtask_id: 920,
        message_id: 930,
        user: { id: "user-plain", name: "Plain" },
        prompt: "plain",
      },
      {
        onDelta: vi.fn(async () => undefined),
        onCompleted,
        onError: vi.fn(async () => undefined),
        signal: new AbortController().signal,
      },
    );

    expect(onCompleted).toHaveBeenCalledWith("plain completion");
  });
});
