import type { OpenclawBridge } from "../types.js";
import {
  beginTaskTrace,
  bindTaskRun,
  clearTaskTrace,
  getToolTraceStore,
  subscribeTaskToolEvents,
} from "./tool-trace-runtime.js";
import { createWegentOutboundStream } from "./wegent-outbound-stream.js";

type CreateOpenclawBridgeParams = {
  runtime: Record<string, unknown>;
  executeTask?: OpenclawBridge["execute"];
  closeTaskSession?: (taskId: number) => Promise<void>;
};

function resolveExecute(runtime: Record<string, unknown>): OpenclawBridge["execute"] | null {
  const candidates = [
    (runtime.channel as Record<string, unknown> | undefined)?.agent,
    runtime.agent,
    runtime.responses,
  ];
  for (const candidate of candidates) {
    const execute = (candidate as { execute?: unknown } | undefined)?.execute;
    if (typeof execute === "function") {
      return execute as OpenclawBridge["execute"];
    }
  }
  return null;
}

type DispatchWithBufferedBlock = (params: {
  ctx: Record<string, unknown>;
  cfg: Record<string, unknown>;
  dispatcherOptions: {
    deliver: (payload: { text?: string; body?: string }, info?: { kind?: string }) => Promise<void>;
  };
  replyOptions?: {
    abortSignal?: AbortSignal;
    disableBlockStreaming?: boolean;
    onPartialReply?: (payload: { text?: string; body?: string }) => Promise<void>;
    onAgentRunStart?: (payload: unknown) => Promise<void> | void;
  };
}) => Promise<unknown>;

function resolveDispatchWithBufferedBlock(runtime: Record<string, unknown>): DispatchWithBufferedBlock | null {
  const fn = (runtime.channel as {
    reply?: { dispatchReplyWithBufferedBlockDispatcher?: unknown };
  } | undefined)?.reply?.dispatchReplyWithBufferedBlockDispatcher;
  return typeof fn === "function" ? (fn as DispatchWithBufferedBlock) : null;
}

type ReplyDeliver = (payload: { text?: string; body?: string }, info?: { kind?: string }) => Promise<void>;

type CreateReplyDispatcherWithTyping = (params: {
  deliver: ReplyDeliver;
  onError?: (error: unknown, info: { kind: string }) => void;
  onIdle?: () => void;
}) => {
  dispatcher?: unknown;
  replyOptions?: Record<string, unknown>;
  markDispatchIdle?: () => void;
};

function resolveCreateReplyDispatcherWithTyping(runtime: Record<string, unknown>): CreateReplyDispatcherWithTyping | null {
  const fn = (runtime.channel as {
    reply?: { createReplyDispatcherWithTyping?: unknown };
  } | undefined)?.reply?.createReplyDispatcherWithTyping;
  return typeof fn === "function" ? (fn as CreateReplyDispatcherWithTyping) : null;
}

type DispatchReplyFromConfig = (params: {
  ctx: Record<string, unknown>;
  cfg: Record<string, unknown>;
  dispatcher: unknown;
  replyOptions?: Record<string, unknown>;
}) => Promise<unknown>;

function resolveDispatchReplyFromConfig(runtime: Record<string, unknown>): DispatchReplyFromConfig | null {
  const fn = (runtime.channel as {
    reply?: { dispatchReplyFromConfig?: unknown };
  } | undefined)?.reply?.dispatchReplyFromConfig;
  return typeof fn === "function" ? (fn as DispatchReplyFromConfig) : null;
}

type WithReplyDispatcher = (params: {
  dispatcher: unknown;
  run: () => Promise<unknown>;
  onSettled?: () => Promise<void> | void;
}) => Promise<unknown>;

function resolveWithReplyDispatcher(runtime: Record<string, unknown>): WithReplyDispatcher | null {
  const fn = (runtime.channel as {
    reply?: { withReplyDispatcher?: unknown };
  } | undefined)?.reply?.withReplyDispatcher;
  return typeof fn === "function" ? (fn as WithReplyDispatcher) : null;
}

function resolveLoadConfig(runtime: Record<string, unknown>): (() => Promise<Record<string, unknown>>) | null {
  const fn = (runtime.config as { loadConfig?: unknown } | undefined)?.loadConfig;
  return typeof fn === "function" ? (fn as () => Promise<Record<string, unknown>>) : null;
}

function resolveAgentRoute(runtime: Record<string, unknown>): ((params: {
  cfg: Record<string, unknown>;
  channel: string;
  accountId: string;
  peer: { kind: "direct"; id: string };
}) => { agentId?: string; sessionKey?: string; accountId?: string } | undefined) | null {
  const fn = (runtime.channel as {
    routing?: { resolveAgentRoute?: unknown };
  } | undefined)?.routing?.resolveAgentRoute;
  return typeof fn === "function"
    ? (fn as (params: {
      cfg: Record<string, unknown>;
      channel: string;
      accountId: string;
      peer: { kind: "direct"; id: string };
    }) => { agentId?: string; sessionKey?: string; accountId?: string } | undefined)
    : null;
}

function resolveFinalizeInboundContext(runtime: Record<string, unknown>): ((ctx: Record<string, unknown>) => Record<string, unknown>) | null {
  const fn = (runtime.channel as {
    reply?: { finalizeInboundContext?: unknown };
  } | undefined)?.reply?.finalizeInboundContext;
  return typeof fn === "function" ? (fn as (ctx: Record<string, unknown>) => Record<string, unknown>) : null;
}

function readString(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function readRunId(payload: unknown): string | null {
  if (typeof payload === "string") {
    return readString(payload);
  }
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const source = payload as Record<string, unknown>;
  return readString(source.runId) ?? readString(source.run_id) ?? readString(source.id);
}

type MediaItem = {
  path: string;
  contentType?: string | null;
};

type AgentMediaPayload = {
  MediaPath?: string;
  MediaPaths?: string[];
  MediaType?: string;
  MediaTypes?: string[];
  MediaUrl?: string;
  MediaUrls?: string[];
};

type InboundImagePart = {
  imageUrl?: string;
  mimeType?: string;
  filename?: string;
  base64Data?: string;
};

type PromptNormalizationResult = {
  text: string;
  mediaPayload: AgentMediaPayload;
};

const MAX_INBOUND_IMAGE_BYTES = 10 * 1024 * 1024;
const USER_QUESTION_MARKER = "[User Question]:";
const ATTACHMENT_BLOCK_PATTERN = /<attachment>[\s\S]*?<\/attachment>/gi;
const ATTACHMENT_LINE_PATTERN = /^\s*\[(?:Image|File|Audio|Video)\s+Attachment:[^\n]*\]\s*$/gim;

function buildAgentMediaPayloadFallback(mediaList: MediaItem[]): AgentMediaPayload {
  const normalized = mediaList.filter((item) => typeof item.path === "string" && item.path.trim().length > 0);
  if (normalized.length === 0) {
    return {};
  }
  const paths = normalized.map((item) => item.path);
  const types = normalized
    .map((item) => item.contentType ?? undefined)
    .filter((value): value is string => typeof value === "string");
  const payload: AgentMediaPayload = {
    MediaPath: paths[0],
    MediaPaths: paths,
    MediaUrl: paths[0],
    MediaUrls: paths,
  };
  if (types.length > 0) {
    payload.MediaType = types[0];
    payload.MediaTypes = types;
  }
  return payload;
}

function resolveSaveMediaBuffer(
  runtime: Record<string, unknown>,
): ((buffer: Buffer, mimeType: string, role: string, maxBytes: number, filename?: string) => Promise<{ path: string; contentType?: string | null }>) | null {
  const fn = (runtime.channel as {
    media?: { saveMediaBuffer?: unknown };
  } | undefined)?.media?.saveMediaBuffer;
  if (typeof fn !== "function") {
    return null;
  }
  return fn as (
    buffer: Buffer,
    mimeType: string,
    role: string,
    maxBytes: number,
    filename?: string,
  ) => Promise<{ path: string; contentType?: string | null }>;
}

function parseDataImageUrl(dataUrl: string): { mimeType: string; base64Data: string } | null {
  if (!dataUrl.startsWith("data:")) {
    return null;
  }
  const comma = dataUrl.indexOf(",");
  if (comma < 0) {
    return null;
  }
  const header = dataUrl.slice(5, comma);
  const body = dataUrl.slice(comma + 1);
  if (!header.includes(";base64")) {
    return null;
  }
  const mimeType = header.split(";")[0] || "application/octet-stream";
  if (!body) {
    return null;
  }
  return { mimeType, base64Data: body };
}

function extractAttachmentUrlsFromText(text: string): string[] {
  const urls: string[] = [];
  const urlPattern = /URL:\s*([^|\]\n]+)/g;
  let match: RegExpExecArray | null = urlPattern.exec(text);
  while (match) {
    const candidate = match[1]?.trim();
    if (candidate) {
      urls.push(candidate);
    }
    match = urlPattern.exec(text);
  }
  return urls;
}

function stripAttachmentMetadata(text: string): string {
  return text
    .replace(ATTACHMENT_BLOCK_PATTERN, "\n")
    .replace(ATTACHMENT_LINE_PATTERN, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizePromptTextBlock(text: string): string {
  const raw = text.trim();
  if (!raw) {
    return "";
  }

  const markerIndex = raw.lastIndexOf(USER_QUESTION_MARKER);
  if (markerIndex < 0) {
    return stripAttachmentMetadata(raw);
  }

  const beforeMarker = raw.slice(0, markerIndex);
  const afterMarker = raw.slice(markerIndex + USER_QUESTION_MARKER.length).trim();
  const cleanedPrefix = stripAttachmentMetadata(beforeMarker);
  return [cleanedPrefix, afterMarker].filter((part) => part.length > 0).join("\n\n").trim();
}

function parseImagePart(block: Record<string, unknown>): InboundImagePart {
  const part: InboundImagePart = {
    imageUrl: readString(block.image_url)
      ?? readString((block.image as Record<string, unknown> | undefined)?.url)
      ?? undefined,
    mimeType: readString(block.mime_type)
      ?? readString((block.image as Record<string, unknown> | undefined)?.mime_type)
      ?? undefined,
    filename: readString(block.filename) ?? undefined,
  };

  const source = block.source as Record<string, unknown> | undefined;
  if (source && typeof source === "object") {
    const sourceType = readString(source.type);
    const mediaType = readString(source.media_type);
    const data = readString(source.data);
    if (mediaType) {
      part.mimeType = mediaType;
    }
    if (sourceType === "base64" && data) {
      part.base64Data = data;
    }
  }

  if (part.imageUrl?.startsWith("data:")) {
    const parsed = parseDataImageUrl(part.imageUrl);
    if (parsed) {
      part.mimeType = part.mimeType ?? parsed.mimeType;
      part.base64Data = part.base64Data ?? parsed.base64Data;
    }
  }

  return part;
}

type PromptParts = {
  texts: string[];
  images: InboundImagePart[];
  hasStructuredParts: boolean;
};

function collectPromptParts(input: unknown, acc: PromptParts): void {
  if (!input) {
    return;
  }
  if (Array.isArray(input)) {
    for (const item of input) {
      collectPromptParts(item, acc);
    }
    return;
  }
  if (typeof input !== "object") {
    return;
  }

  const block = input as Record<string, unknown>;
  const type = readString(block.type);
  if (type === "input_text") {
    acc.hasStructuredParts = true;
    const text = readString(block.text) ?? readString(block.content);
    if (text) {
      acc.texts.push(text);
    }
    return;
  }
  if (type === "input_image") {
    acc.hasStructuredParts = true;
    acc.images.push(parseImagePart(block));
    return;
  }

  if (Array.isArray(block.content)) {
    acc.hasStructuredParts = true;
    collectPromptParts(block.content, acc);
    return;
  }

  const fallbackText = readString(block.text) ?? readString(block.content);
  if (fallbackText) {
    acc.texts.push(fallbackText);
  }
}

async function buildMediaPayloadFromParts(
  runtime: Record<string, unknown>,
  imageParts: InboundImagePart[],
  textContent: string,
): Promise<AgentMediaPayload> {
  if (imageParts.length === 0) {
    return {};
  }

  const saveMediaBuffer = resolveSaveMediaBuffer(runtime);
  const fallbackUrls = extractAttachmentUrlsFromText(textContent);
  let fallbackCursor = 0;
  const mediaList: MediaItem[] = [];

  for (const image of imageParts) {
    if (image.imageUrl && !image.imageUrl.startsWith("data:")) {
      mediaList.push({
        path: image.imageUrl,
        contentType: image.mimeType ?? null,
      });
      continue;
    }

    if (saveMediaBuffer && image.base64Data) {
      try {
        const buffer = Buffer.from(image.base64Data, "base64");
        if (buffer.length > 0) {
          const mimeType = image.mimeType ?? "application/octet-stream";
          const saved = await saveMediaBuffer(
            buffer,
            mimeType,
            "inbound",
            MAX_INBOUND_IMAGE_BYTES,
            image.filename,
          );
          mediaList.push({
            path: saved.path,
            contentType: saved.contentType ?? mimeType,
          });
          continue;
        }
      } catch {
        // Fall through to attachment URL fallback.
      }
    }

    const fallbackUrl = fallbackUrls[fallbackCursor];
    if (fallbackUrl) {
      fallbackCursor += 1;
      mediaList.push({
        path: fallbackUrl,
        contentType: image.mimeType ?? null,
      });
    }
  }

  return buildAgentMediaPayloadFallback(mediaList);
}

async function normalizePrompt(
  runtime: Record<string, unknown>,
  prompt: unknown,
): Promise<PromptNormalizationResult> {
  if (typeof prompt === "string") {
    return { text: prompt, mediaPayload: {} };
  }
  if (Array.isArray(prompt) || (prompt && typeof prompt === "object")) {
    const parts: PromptParts = {
      texts: [],
      images: [],
      hasStructuredParts: false,
    };
    collectPromptParts(prompt, parts);
    if (parts.hasStructuredParts || parts.texts.length > 0 || parts.images.length > 0) {
      const rawText = parts.texts.join("\n");
      const text = parts.texts
        .map((entry) => normalizePromptTextBlock(entry))
        .filter((entry) => entry.length > 0)
        .join("\n")
        .trim();
      const mediaPayload = await buildMediaPayloadFromParts(runtime, parts.images, rawText);
      return { text, mediaPayload };
    }
  }
  if (prompt && typeof prompt === "object") {
    const fromText = readString((prompt as Record<string, unknown>).text);
    if (fromText) {
      return { text: fromText, mediaPayload: {} };
    }
    try {
      return { text: JSON.stringify(prompt), mediaPayload: {} };
    } catch {
      return { text: "", mediaPayload: {} };
    }
  }
  return { text: "", mediaPayload: {} };
}

function resolveTaskConversationId(req: Record<string, unknown>): string {
  const taskId = readString(req.task_id) ?? "unknown";
  return `wegent-task-${taskId}`;
}

function resolveTaskSessionKey(taskConversationId: string): string {
  return `agent:main:wegent:direct:${taskConversationId}`;
}

function resolveTaskKey(req: Record<string, unknown>): string | null {
  const taskId = readString(req.task_id);
  const subtaskId = readString(req.subtask_id);
  const messageId = readString(req.message_id);
  if (!taskId || !subtaskId || !messageId) {
    return null;
  }
  return `${taskId}:${subtaskId}:${messageId}`;
}

function hasToolItems(output: unknown): boolean {
  if (!Array.isArray(output)) {
    return false;
  }
  return output.some((item) => Boolean(item) && typeof item === "object" && (item as Record<string, unknown>).type === "function_call");
}

async function executeWithChannelReply(
  runtime: Record<string, unknown>,
  req: Record<string, unknown>,
  hooks: Parameters<OpenclawBridge["execute"]>[1],
): Promise<boolean> {
  const dispatch = resolveDispatchWithBufferedBlock(runtime);
  const createReplyDispatcherWithTyping = resolveCreateReplyDispatcherWithTyping(runtime);
  const dispatchReplyFromConfig = resolveDispatchReplyFromConfig(runtime);
  const withReplyDispatcher = resolveWithReplyDispatcher(runtime);
  const loadConfig = resolveLoadConfig(runtime);
  const resolveRoute = resolveAgentRoute(runtime);
  const finalizeInboundContext = resolveFinalizeInboundContext(runtime);
  if (!loadConfig || !resolveRoute || !finalizeInboundContext) {
    return false;
  }

  const cfg = await loadConfig();
  const accountId = readString(req.account_id) ?? "default";
  const taskConversationId = resolveTaskConversationId(req);
  const route = resolveRoute({
    cfg,
    channel: "wegent-openclaw",
    accountId,
    peer: { kind: "direct", id: taskConversationId },
  }) ?? {};

  const normalizedPrompt = await normalizePrompt(runtime, req.prompt);
  const promptText = normalizedPrompt.text;
  const senderName = taskConversationId;
  const sessionKey = resolveTaskSessionKey(taskConversationId);
  const toolTraceStore = getToolTraceStore();
  const taskKey = resolveTaskKey(req);
  const taskId = typeof req.task_id === "number" ? req.task_id : null;
  const subtaskId = typeof req.subtask_id === "number" ? req.subtask_id : null;
  const messageId = typeof req.message_id === "number" ? req.message_id : null;
  if (taskKey && taskId !== null && subtaskId !== null && messageId !== null) {
    beginTaskTrace(taskKey, { task_id: taskId, subtask_id: subtaskId, message_id: messageId }, sessionKey);
  }
  const unsubscribeToolEvents = taskKey
    ? subscribeTaskToolEvents(taskKey, async (event) => {
      if (event.phase === "before") {
        await hooks.onToolStarted?.({
          call_id: event.call_id,
          name: event.name,
          arguments: event.arguments,
        });
        return;
      }
      await hooks.onToolResult?.({
        call_id: event.call_id,
        output: event.output,
      });
    })
    : () => undefined;
  const bindRun = (payload: unknown): void => {
    if (!taskKey) {
      return;
    }
    const runId = readRunId(payload);
    if (!runId) {
      return;
    }
    bindTaskRun(taskKey, runId);
  };

  const msgCtx = finalizeInboundContext({
    Body: promptText,
    BodyForAgent: promptText,
    BodyForCommands: promptText,
    RawBody: promptText,
    CommandBody: promptText,
    From: taskConversationId,
    To: taskConversationId,
    SessionKey: sessionKey,
    AccountId: readString(route.accountId) ?? accountId,
    OriginatingChannel: "wegent-openclaw",
    OriginatingTo: taskConversationId,
    ChatType: "direct",
    SenderName: senderName,
    SenderId: taskConversationId,
    Provider: "wegent-openclaw",
    Surface: "wegent-openclaw",
    ConversationLabel: senderName,
    Timestamp: Date.now(),
    CommandAuthorized: true,
    AgentId: readString(route.agentId) ?? "main",
    ...normalizedPrompt.mediaPayload,
  });

  const outboundStream = createWegentOutboundStream({
    emitDelta: async (delta: string) => {
      if (!delta) {
        return;
      }
      await hooks.onDelta(delta);
    },
  });

  const deliver: ReplyDeliver = async (payload, info) => {
    const text = readString(payload?.text) ?? readString(payload?.body) ?? "";
    await outboundStream.pushDeliverText({
      text,
      isFinal: info?.kind !== "block",
    });
  };
  try {
    if (dispatch) {
      await dispatch({
        ctx: msgCtx,
        cfg,
        dispatcherOptions: { deliver },
        replyOptions: {
          abortSignal: hooks.signal,
          disableBlockStreaming: true,
          onPartialReply: async (payload) => {
            const text = readString(payload?.text) ?? readString(payload?.body) ?? "";
            await outboundStream.pushPartialSnapshot(text);
          },
          onAgentRunStart: bindRun,
        },
      });
      await outboundStream.settle();
      const finalText = outboundStream.getEmittedText();
      const completion = taskKey ? toolTraceStore.buildCompletedResponse(taskKey, finalText) : null;
      if (completion && hasToolItems(completion.output)) {
        await hooks.onCompleted(completion);
      } else {
        await hooks.onCompleted(finalText);
      }
      return true;
    }

    if (createReplyDispatcherWithTyping && dispatchReplyFromConfig) {
      const dispatcherState = createReplyDispatcherWithTyping({
        deliver,
        onError: () => undefined,
        onIdle: () => undefined,
      });
      const dispatcher = dispatcherState.dispatcher;
      if (!dispatcher) {
        return false;
      }
      const replyOptions = {
        ...(dispatcherState.replyOptions ?? {}),
        abortSignal: hooks.signal,
        disableBlockStreaming: true,
        onPartialReply: async (payload: { text?: string; body?: string }) => {
          const text = readString(payload?.text) ?? readString(payload?.body) ?? "";
          await outboundStream.pushPartialSnapshot(text);
        },
        onAgentRunStart: bindRun,
      };
      const markDispatchIdle = dispatcherState.markDispatchIdle;
      const onSettled = async (): Promise<void> => {
        await outboundStream.settle();
        markDispatchIdle?.();
      };

      const runDispatch = () => dispatchReplyFromConfig({
        ctx: msgCtx,
        cfg,
        dispatcher,
        replyOptions,
      });

      if (withReplyDispatcher) {
        await withReplyDispatcher({
          dispatcher,
          run: runDispatch,
          onSettled,
        });
      } else {
        try {
          await runDispatch();
        } finally {
          await onSettled();
        }
      }

      const finalText = outboundStream.getEmittedText();
      const completion = taskKey ? toolTraceStore.buildCompletedResponse(taskKey, finalText) : null;
      if (completion && hasToolItems(completion.output)) {
        await hooks.onCompleted(completion);
      } else {
        await hooks.onCompleted(finalText);
      }
      return true;
    }

    return false;
  } finally {
    unsubscribeToolEvents();
    if (taskKey) {
      clearTaskTrace(taskKey);
    }
  }
}

function resolveCloseSession(runtime: Record<string, unknown>): ((taskId: number) => Promise<void>) | null {
  const candidates = [
    (runtime.channel as Record<string, unknown> | undefined)?.session,
    runtime.session,
  ];
  for (const candidate of candidates) {
    const fn = (candidate as { closeByTaskId?: unknown } | undefined)?.closeByTaskId;
    if (typeof fn === "function") {
      return fn as (taskId: number) => Promise<void>;
    }
  }
  return null;
}

export function createOpenclawBridge(params: CreateOpenclawBridgeParams): OpenclawBridge {
  return {
    async execute(req, hooks): Promise<void> {
      const execute = params.executeTask ?? resolveExecute(params.runtime);
      if (execute) {
        await execute(req, hooks);
        return;
      }

      const bridged = await executeWithChannelReply(
        params.runtime,
        req as unknown as Record<string, unknown>,
        hooks,
      );
      if (!bridged) {
        throw new Error("OpenClaw runtime execute method is unavailable");
      }
    },

    async closeSession(taskId: number): Promise<void> {
      const close = params.closeTaskSession ?? resolveCloseSession(params.runtime);
      if (!close) {
        return;
      }
      await close(taskId);
    },
  };
}
