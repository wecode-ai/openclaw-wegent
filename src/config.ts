import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { WegentConfig } from "./types.js";
import { OPENCLAW_BIND_SHELL, OPENCLAW_DEVICE_TYPE } from "./device-type.js";

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const DEFAULT_WS_NAMESPACE = "/local-executor";
const DEFAULT_SOCKET_PATH = "/socket.io";
const DEFAULT_DEVICE_NAME = "macOS-OpenClaw-Device";
const DEFAULT_CAPABILITIES = ["cpu"];
const DEFAULT_EXECUTOR_VERSION = "1.0.0";
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_ACK_TIMEOUT_MS = 10_000;
const DEFAULT_RECONNECT_DELAY_MS = 2_000;
const DEFAULT_RECONNECT_DELAY_MAX_MS = 10_000;

const WegentSchema = z.object({
  backendUrl: z.string().url().optional(),
  websocketUrl: z.string().url().optional(),
  token: z.string().min(1),
  executorVersion: z.string().min(1).optional(),
  deviceId: z.string().min(1).optional(),
  deviceType: z.string().min(1).optional(),
});

function getWegentRaw(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object") {
    throw new Error("Invalid config root for channels[\"wegent-openclaw\"]");
  }
  const root = input as {
    channels?: {
      "wegent-openclaw"?: Record<string, unknown>;
      wegent?: Record<string, unknown>;
    };
  };
  const configured =
    root.channels?.["wegent-openclaw"]
    ?? root.channels?.wegent;
  if (configured && typeof configured === "object") {
    return configured;
  }

  const direct = input as Record<string, unknown>;
  const hasRelevantKey = ["backendUrl", "websocketUrl", "token", "executorVersion", "version", "deviceId", "device_id", "deviceType", "device_type"]
    .some((key) => key in direct);
  if (hasRelevantKey) {
    return direct;
  }
  return {};
}

export function loadWegentConfig(input: unknown): WegentConfig {
  const raw = getWegentRaw(input);
  const requiredKeys = ["token"] as const;
  const missing = requiredKeys.filter((key) => {
    const value = raw[key];
    return typeof value !== "string" || value.trim().length === 0;
  });
  if (missing.length > 0) {
    throw new Error(`Missing required wegent config keys: ${missing.join(", ")}`);
  }
  const hasBackendUrl = typeof raw.backendUrl === "string" && raw.backendUrl.trim().length > 0;
  const hasWebsocketUrl = typeof raw.websocketUrl === "string" && raw.websocketUrl.trim().length > 0;
  if (!hasBackendUrl && !hasWebsocketUrl) {
    throw new Error("Missing required wegent config key: backendUrl or websocketUrl");
  }

  const configuredExecutorVersion = typeof raw.executorVersion === "string" && raw.executorVersion.trim().length > 0
    ? raw.executorVersion.trim()
    : (typeof raw.version === "string" && raw.version.trim().length > 0
      ? raw.version.trim()
      : undefined);
  const configuredDeviceId = typeof raw.deviceId === "string" && raw.deviceId.trim().length > 0
    ? raw.deviceId.trim()
    : (typeof raw.device_id === "string" && raw.device_id.trim().length > 0
      ? raw.device_id.trim()
      : undefined);
  const configuredDeviceType = typeof raw.deviceType === "string" && raw.deviceType.trim().length > 0
    ? raw.deviceType.trim()
    : (typeof raw.device_type === "string" && raw.device_type.trim().length > 0
      ? raw.device_type.trim()
      : undefined);

  const parsed = WegentSchema.parse({
    backendUrl: typeof raw.backendUrl === "string" ? raw.backendUrl.trim() : undefined,
    websocketUrl: typeof raw.websocketUrl === "string" ? raw.websocketUrl.trim() : undefined,
    token: String(raw.token).trim(),
    executorVersion: configuredExecutorVersion,
    deviceId: configuredDeviceId,
    deviceType: configuredDeviceType,
  });
  const derivedBackendUrl = parsed.websocketUrl ? new URL(parsed.websocketUrl).origin : undefined;
  const defaultDeviceId = randomUUID();
  const deviceId = parsed.deviceId ?? defaultDeviceId;
  const deviceNameSuffix = deviceId.split("-").filter(Boolean).at(-1) ?? deviceId;

  return {
    enabled: true,
    backendUrl: parsed.backendUrl ?? derivedBackendUrl ?? DEFAULT_BACKEND_URL,
    websocketUrl: parsed.websocketUrl,
    wsNamespace: DEFAULT_WS_NAMESPACE,
    socketPath: DEFAULT_SOCKET_PATH,
    token: parsed.token,
    deviceId,
    deviceName: `${DEFAULT_DEVICE_NAME}-${deviceNameSuffix}`,
    bindShell: OPENCLAW_BIND_SHELL,
    deviceType: parsed.deviceType ?? OPENCLAW_DEVICE_TYPE,
    capabilities: DEFAULT_CAPABILITIES,
    executorVersion: parsed.executorVersion ?? DEFAULT_EXECUTOR_VERSION,
    heartbeatIntervalMs: DEFAULT_HEARTBEAT_INTERVAL_MS,
    ackTimeoutMs: DEFAULT_ACK_TIMEOUT_MS,
    autoReconnect: true,
    reconnectDelayMs: DEFAULT_RECONNECT_DELAY_MS,
    reconnectDelayMaxMs: DEFAULT_RECONNECT_DELAY_MAX_MS,
  };
}
