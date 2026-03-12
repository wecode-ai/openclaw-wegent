import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { buildDefaultWegentService } from "./src/bootstrap.js";
import { wegentChannelPlugin } from "./src/channel.js";
import { recordAfterToolHook, recordBeforeToolHook } from "./src/runtime/tool-trace-runtime.js";
import { setWegentRuntime, setWegentService, stopWegentServiceIfRunning } from "./src/runtime.js";

type LegacyRuntimeLogger = {
  info?: (message: string, context?: Record<string, unknown>) => void;
  log?: (message: string, context?: Record<string, unknown>) => void;
  error?: (message: string, context?: Record<string, unknown>) => void;
};

function readString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

type StructuredLogger = {
  info: (message: string, context?: Record<string, unknown>) => void;
  error: (message: string, context?: Record<string, unknown>) => void;
};

type ToolHookHandler = (payload: unknown) => void;

function serializeContext(context?: Record<string, unknown>): string {
  if (!context) {
    return "";
  }
  try {
    return ` ${JSON.stringify(context)}`;
  } catch {
    return " [context_unserializable]";
  }
}

function formatMessageWithContext(message: string, context?: Record<string, unknown>): string {
  return `${message}${serializeContext(context)}`;
}

function resolveStructuredLogger(api: OpenClawPluginApi): StructuredLogger {
  const runtimeRecord = api.runtime as Record<string, unknown> | undefined;
  const runtimeLogging = (runtimeRecord as {
    logging?: {
      getChildLogger?: (bindings?: Record<string, unknown>) => {
        info?: (message: string, context?: Record<string, unknown>) => void;
        error?: (message: string, context?: Record<string, unknown>) => void;
      };
    };
  } | undefined)?.logging;

  if (typeof runtimeLogging?.getChildLogger === "function") {
    const child = runtimeLogging.getChildLogger({
      subsystem: "gateway/channels/wegent-openclaw",
      component: "tool-hooks",
    });
    if (typeof child?.info === "function" && typeof child?.error === "function") {
      return {
        info: (message, context) => child.info?.(formatMessageWithContext(message, context), context),
        error: (message, context) => child.error?.(formatMessageWithContext(message, context), context),
      };
    }
  }

  const runtime = api.runtime as LegacyRuntimeLogger | undefined;
  const info = runtime?.info;
  const log = runtime?.log;
  const error = runtime?.error;
  const apiLoggerInfo = api.logger?.info;
  const apiLoggerError = api.logger?.error;

  return {
    info(message, context) {
      if (typeof info === "function") {
        info(message, context);
        return;
      }
      if (typeof log === "function") {
        log(message, context);
        return;
      }
      apiLoggerInfo?.(`${message}${serializeContext(context)}`);
    },
    error(message, context) {
      if (typeof error === "function") {
        error(message, context);
        return;
      }
      apiLoggerError?.(`${message}${serializeContext(context)}`);
    },
  };
}

function emitRuntimeInfo(logger: StructuredLogger, message: string, context?: Record<string, unknown>): void {
  logger.info(message, context);
}

function emitRuntimeError(logger: StructuredLogger, message: string, context?: Record<string, unknown>): void {
  logger.error(message, context);
}

function isLegacyRuntimeInfoAvailable(runtime: unknown): boolean {
  return typeof (runtime as LegacyRuntimeLogger | undefined)?.info === "function";
}

function isLegacyRuntimeLogAvailable(runtime: unknown): boolean {
  return typeof (runtime as LegacyRuntimeLogger | undefined)?.log === "function";
}

function isRuntimeChildLoggerAvailable(runtime: unknown): boolean {
  const logging = (runtime as {
    logging?: {
      getChildLogger?: unknown;
    };
  } | undefined)?.logging;
  return typeof logging?.getChildLogger === "function";
}

function summarizeRegistrationDiagnostics(api: OpenClawPluginApi): Record<string, unknown> {
  return {
    hasRuntimeInfo: isLegacyRuntimeInfoAvailable(api.runtime),
    hasRuntimeLog: isLegacyRuntimeLogAvailable(api.runtime),
    hasRuntimeChildLogger: isRuntimeChildLoggerAvailable(api.runtime),
    envOpenclawWegentLogAll: readString(process.env.OPENCLAW_WEGENT_LOG_ALL) ?? null,
    pid: process.pid,
  };
}

function summarizeToolHookError(error: unknown): Record<string, unknown> {
  const message = error instanceof Error ? error.message : String(error);
  return { message };
}

function registerToolHooks(api: OpenClawPluginApi, handlers: {
  before: ToolHookHandler;
  after: ToolHookHandler;
}): void {
  const on = (api as {
    on?: (name: "before_tool_call" | "after_tool_call", handler: (payload: unknown) => void) => void;
  }).on;
  if (typeof on === "function") {
    on("before_tool_call", handlers.before);
    on("after_tool_call", handlers.after);
    return;
  }

  api.registerHook?.(
    "before_tool_call",
    handlers.before as (payload: Record<string, unknown>) => Promise<void> | void,
    { name: "wegent-before-tool-call" },
  );
  api.registerHook?.(
    "after_tool_call",
    handlers.after as (payload: Record<string, unknown>) => Promise<void> | void,
    { name: "wegent-after-tool-call" },
  );
}

const plugin = {
  id: "wegent-openclaw",
  name: "wegent-openclaw",
  description: "OpenClaw Wegent local executor plugin",
  configSchema: { type: "object" as const, properties: {} },
  register(api: OpenClawPluginApi) {
    const logger = resolveStructuredLogger(api);
    setWegentRuntime(api.runtime);
    emitRuntimeInfo(logger, "wegent_openclaw_plugin_registered", summarizeRegistrationDiagnostics(api));
    registerToolHooks(api, {
      before: async (payload) => {
        emitRuntimeInfo(
          logger,
          "wegent_openclaw_before_tool_call_event",
          summarizeToolHookPayload(payload),
        );
        try {
          await recordBeforeToolHook(payload as Record<string, unknown>);
        } catch (error) {
          emitRuntimeError(logger, "wegent_tool_trace_before_hook_failed", summarizeToolHookError(error));
        }
      },
      after: async (payload) => {
        emitRuntimeInfo(
          logger,
          "wegent_openclaw_after_tool_call_event",
          summarizeToolHookPayload(payload),
        );
        try {
          await recordAfterToolHook(payload as Record<string, unknown>);
        } catch (error) {
          emitRuntimeError(logger, "wegent_tool_trace_after_hook_failed", summarizeToolHookError(error));
        }
      },
    });
    api.registerChannel?.({ plugin: wegentChannelPlugin });

    api.registerGatewayMethod?.("wegent.restart", async ({ respond }) => {
      try {
        await stopWegentServiceIfRunning();
        const service = buildDefaultWegentService(api.runtime as Record<string, unknown>);
        setWegentService(service);
        await service.start();
        respond(true, { ok: true });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        respond(false, undefined, {
          code: "wegent_restart_failed",
          message,
        });
      }
    });
  },
};

function summarizeToolHookPayload(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== "object") {
    return { payloadType: typeof payload };
  }
  const record = payload as Record<string, unknown>;
  const keys = Object.keys(record);
  const runId = readString(record.runId) ?? readString(record.run_id);
  const toolName = readString(record.toolName) ?? readString(record.tool_name);
  const toolCallId = readString(record.toolCallId) ?? readString(record.tool_call_id);
  const params = record.params ?? record.arguments ?? record.args;
  const result = record.result ?? record.output;
  const error = record.error;
  return {
    runId: runId ?? null,
    toolName: toolName ?? null,
    toolCallId: toolCallId ?? null,
    keyCount: keys.length,
    keys: keys.slice(0, 16),
    hasParams: typeof params !== "undefined",
    paramsType: typeof params,
    hasResult: typeof result !== "undefined",
    resultType: typeof result,
    hasError: typeof error !== "undefined" && error !== null,
    errorType: typeof error,
  };
}

export default plugin;
