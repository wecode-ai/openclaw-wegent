import type {
  ResponseCompletedData,
  ResponseFunctionCallArgumentsDoneData,
  ResponseEnvelope,
  ResponseIncompleteData,
  ResponseOutputItemAddedData,
  ResponseOutputDeltaData,
  WegentErrorData,
  WegentResponseEventName,
} from "../protocol/types.js";
import type {
  ResponsesEmitter,
  ResponseTerminalReason,
  StructuredResponseLike,
  TaskMeta,
  ToolResultLike,
  ToolStartLike,
  UsageLike,
} from "../types.js";

type ResponsesEmitterDeps = {
  emitResponse: (
    event: WegentResponseEventName,
    payload: ResponseEnvelope<Record<string, unknown>>,
  ) => Promise<void>;
  emitError: (payload: ResponseEnvelope<WegentErrorData>) => Promise<void>;
  responseIdFactory?: () => string;
};

function makeResponseId(): string {
  return `resp_${Date.now()}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function buildTextOnlyResponse(
  responseIdFactory: () => string,
  fullText: string,
  usage?: UsageLike,
  stopReason?: string,
): StructuredResponseLike {
  return {
    id: responseIdFactory(),
    object: "response",
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: fullText }],
      },
    ],
    ...(usage ? { usage } : {}),
    ...(stopReason ? { stop_reason: stopReason } : {}),
  };
}

function normalizeCompletedResponse(
  responseIdFactory: () => string,
  completion: string | StructuredResponseLike,
  usage?: UsageLike,
  stopReason?: string,
): StructuredResponseLike {
  if (typeof completion === "string") {
    return buildTextOnlyResponse(responseIdFactory, completion, usage, stopReason);
  }
  const raw = isObjectRecord(completion) ? completion : {};
  const normalized: StructuredResponseLike = {
    ...raw,
    id: readString(raw.id) ?? responseIdFactory(),
    object: readString(raw.object) ?? "response",
    status: readString(raw.status) ?? "completed",
  };
  if (!("usage" in raw) && usage) {
    normalized.usage = usage;
  }
  if (!("stop_reason" in raw) && stopReason) {
    normalized.stop_reason = stopReason;
  }
  return normalized;
}

export function createResponsesEmitter(deps: ResponsesEmitterDeps): ResponsesEmitter {
  const responseIdFactory = deps.responseIdFactory ?? makeResponseId;

  return {
    async outputDelta(meta: TaskMeta, delta: string, offset: number): Promise<void> {
      const payload: ResponseEnvelope<ResponseOutputDeltaData> = {
        ...meta,
        data: {
          delta,
          offset,
        },
      };
      await deps.emitResponse("response.output_text.delta", payload);
    },

    async toolStarted(meta: TaskMeta, payload: ToolStartLike): Promise<void> {
      const data: ResponseOutputItemAddedData = {
        output_index: 0,
        item: {
          type: "function_call",
          id: `fc_${payload.call_id}`,
          call_id: payload.call_id,
          name: payload.name,
          arguments: payload.arguments,
        },
      };
      await deps.emitResponse("response.output_item.added", {
        ...meta,
        data,
      });
    },

    async toolResult(meta: TaskMeta, payload: ToolResultLike): Promise<void> {
      const data: ResponseFunctionCallArgumentsDoneData = {
        call_id: payload.call_id,
        output: payload.output,
      };
      await deps.emitResponse("response.function_call_arguments.done", {
        ...meta,
        data,
      });
    },

    async completed(
      meta: TaskMeta,
      completion: string | StructuredResponseLike,
      usage?: UsageLike,
      stopReason?: string,
    ): Promise<void> {
      const data: ResponseCompletedData = {
        response: normalizeCompletedResponse(responseIdFactory, completion, usage, stopReason),
      };
      await deps.emitResponse("response.completed", { ...meta, data });
    },

    async incomplete(meta: TaskMeta, reason: ResponseTerminalReason): Promise<void> {
      const data: ResponseIncompleteData = {
        response: {
          status: "incomplete",
          incomplete_details: {
            reason,
          },
        },
      };
      await deps.emitResponse("response.incomplete", { ...meta, data });
    },

    async error(meta: TaskMeta, message: string, code = "internal_error"): Promise<void> {
      const payload: ResponseEnvelope<WegentErrorData> = {
        ...meta,
        data: {
          message,
          code,
        },
      };
      await deps.emitError(payload);
    },
  };
}
