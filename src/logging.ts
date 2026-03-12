import type { LoggerLike } from "./types.js";

export type WegentLogScope = "socket" | "service" | "task" | "gateway";

export const BASIC_WEGENT_LOG_MESSAGES = {
  messageTypeReceived: "wegent_message_type_received",
  firstCharLatency: "wegent_first_char_latency",
} as const;

const ENABLED_VALUES = new Set(["1", "true", "yes", "on"]);
const SCOPE_ENV_KEY: Record<WegentLogScope, string> = {
  socket: "OPENCLAW_WEGENT_LOG_SOCKET",
  service: "OPENCLAW_WEGENT_LOG_SERVICE",
  task: "OPENCLAW_WEGENT_LOG_TASK",
  gateway: "OPENCLAW_WEGENT_LOG_GATEWAY",
};

function isEnvEnabled(raw: string | undefined): boolean {
  if (!raw) {
    return false;
  }
  return ENABLED_VALUES.has(raw.trim().toLowerCase());
}

export function isWegentLogScopeEnabled(scope: WegentLogScope): boolean {
  if (isEnvEnabled(process.env.OPENCLAW_WEGENT_LOG_ALL)) {
    return true;
  }
  return isEnvEnabled(process.env[SCOPE_ENV_KEY[scope]]);
}

type ScopedLoggerOptions = {
  scope: WegentLogScope;
  alwaysOnMessages?: string[];
};

export function createScopedWegentLogger(
  logger: Partial<LoggerLike> | undefined,
  options: ScopedLoggerOptions,
): Required<LoggerLike> {
  const info = logger?.info ?? (() => undefined);
  const warn = logger?.warn ?? (() => undefined);
  const error = logger?.error ?? (() => undefined);
  const alwaysOn = new Set(options.alwaysOnMessages ?? []);
  const shouldEmit = (message: string): boolean => (
    alwaysOn.has(message) || isWegentLogScopeEnabled(options.scope)
  );

  return {
    info(message, context) {
      if (!shouldEmit(message)) {
        return;
      }
      info(message, context);
    },
    warn(message, context) {
      if (!shouldEmit(message)) {
        return;
      }
      warn(message, context);
    },
    error(message, context) {
      if (!shouldEmit(message)) {
        return;
      }
      error(message, context);
    },
  };
}
