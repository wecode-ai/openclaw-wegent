import type { ChannelPlugin } from "openclaw/plugin-sdk";
import { isWegentLogScopeEnabled } from "./logging.js";
import type { DeviceRegisterPayload } from "./protocol/types.js";

const DEFAULT_ACCOUNT_ID = "default";
const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";

type WegentConfigLike = {
  backendUrl?: unknown;
  websocketUrl?: unknown;
  token?: unknown;
  deviceId?: unknown;
  deviceType?: unknown;
  device_type?: unknown;
};

function resolveWegentConfigShape(cfg: unknown): WegentConfigLike | null {
  if (!cfg || typeof cfg !== "object") {
    return null;
  }

  const root = cfg as {
    channels?: {
      "wegent-openclaw"?: WegentConfigLike;
      wegent?: WegentConfigLike;
    };
  };
  const configured = root.channels?.["wegent-openclaw"] ?? root.channels?.wegent;
  if (configured && typeof configured === "object") {
    return configured;
  }

  const direct = cfg as WegentConfigLike;
  const hasRelevantKey = ["backendUrl", "websocketUrl", "token", "deviceId", "deviceType", "device_type"]
    .some((key) => key in direct);
  if (!hasRelevantKey) {
    return null;
  }
  return direct;
}

function isConfigured(cfg: unknown): boolean {
  const wegent = resolveWegentConfigShape(cfg);
  if (!wegent) {
    return false;
  }
  return (
    (
      (typeof wegent.backendUrl === "string" && wegent.backendUrl.trim().length > 0)
      || (typeof wegent.websocketUrl === "string" && wegent.websocketUrl.trim().length > 0)
    )
    && typeof wegent.token === "string"
    && wegent.token.trim().length > 0
  );
}

function waitUntilAbort(signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise<void>(() => undefined);
  }
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

export const wegentChannelPlugin: ChannelPlugin = {
  id: "wegent-openclaw",
  meta: {
    id: "wegent-openclaw",
    label: "wegent-openclaw",
    selectionLabel: "wegent-openclaw (Local Executor)",
    docsPath: "/channels/wegent-openclaw",
    docsLabel: "wegent-openclaw",
    blurb: "Wegent local executor plugin.",
    order: 85,
  },
  capabilities: {
    chatTypes: ["direct"],
    polls: false,
    threads: false,
    media: false,
    reactions: false,
    edit: false,
    reply: false,
  },
  reload: { configPrefixes: ["channels.wegent-openclaw", "channels.wegent"] },
  configSchema: {
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        backendUrl: {
          type: "string",
          format: "uri",
          default: DEFAULT_BACKEND_URL,
          title: "Backend 地址",
          description: "可选。Wegent backend 基础地址；与 WebSocket 地址二选一",
        },
        websocketUrl: {
          type: "string",
          format: "uri",
          title: "WebSocket 地址",
          description: "可选。可填 host 或完整地址；留空时使用 Backend 地址",
        },
        token: {
          type: "string",
          title: "Token",
          description: "Wegent API Key（wg-前缀）或 JWT",
        },
        deviceId: {
          type: "string",
          title: "Device ID",
          description: "可选。留空时自动生成 UUID 作为默认 device_id",
        },
        deviceType: {
          type: "string",
          default: "local",
          title: "Device Type",
          description: "可选。上报给 Wegent 的 device_type",
        },
        executorVersion: {
          type: "string",
          default: "1.0.0",
          title: "Executor Version",
          description: "可选。上报给 Wegent 的 executor_version",
        },
      },
    },
  },
  config: {
    listAccountIds: () => [DEFAULT_ACCOUNT_ID],
    resolveAccount: (cfg: unknown) => ({
      accountId: DEFAULT_ACCOUNT_ID,
      enabled: true,
      configured: isConfigured(cfg),
      name: "wegent-openclaw",
      config: {},
    }),
    defaultAccountId: () => DEFAULT_ACCOUNT_ID,
    setAccountEnabled: ({ cfg }: { cfg: unknown }) => cfg,
    deleteAccount: ({ cfg }: { cfg: unknown }) => cfg,
    isConfigured: (account: { configured?: unknown }) => Boolean(account?.configured),
    describeAccount: () => ({
      accountId: DEFAULT_ACCOUNT_ID,
      enabled: true,
      configured: true,
      name: "wegent-openclaw",
    }),
    resolveAllowFrom: () => [],
    formatAllowFrom: () => [],
  },
  security: {
    collectWarnings: () => [],
  },
  setup: {
    resolveAccountId: () => DEFAULT_ACCOUNT_ID,
    applyAccountConfig: ({ cfg }: { cfg: unknown }) => cfg,
  },
  messaging: {
    normalizeTarget: (raw: string) => raw || undefined,
    targetResolver: {
      looksLikeId: () => true,
      hint: "<target>",
    },
  },
  directory: {
    self: async () => null,
    listPeers: async () => [],
    listGroups: async () => [],
    listPeersLive: async () => [],
    listGroupsLive: async () => [],
  },
  outbound: {
    deliveryMode: "direct",
    chunker: (text: string) => [text],
    chunkerMode: "text",
    textChunkLimit: 4_000,
    sendText: async () => {
      throw new Error("wegent channel does not support direct sendText");
    },
    sendMedia: async () => {
      throw new Error("wegent channel does not support media");
    },
  },
  status: {
    defaultRuntime: {
      accountId: DEFAULT_ACCOUNT_ID,
      running: false,
      connected: false,
      mode: "idle",
      reconnectAttempts: 0,
      lastConnectedAt: null,
      lastDisconnect: null,
      lastStartAt: null,
      lastStopAt: null,
      lastInboundAt: null,
      lastOutboundAt: null,
      lastError: null,
      port: null,
    } as never,
  },
  gateway: {
    startAccount: async (ctx: any) => {
      const { buildDefaultWegentService } = await import("./bootstrap.js");
      const { getWegentRuntime, setWegentService, stopWegentServiceIfRunning } = await import("./runtime.js");
      const pluginRuntime = getWegentRuntime() as Record<string, unknown>;
      const runtimeLog = (pluginRuntime as {
        log?: (message: string, context?: Record<string, unknown>) => void;
      } | undefined)?.log ?? (ctx.runtime as {
        log?: (message: string, context?: Record<string, unknown>) => void;
      } | undefined)?.log;
      const runtimeError = (pluginRuntime as {
        error?: (message: string, context?: Record<string, unknown>) => void;
      } | undefined)?.error ?? (ctx.runtime as {
        error?: (message: string, context?: Record<string, unknown>) => void;
      } | undefined)?.error;
      const runtimeWithCfg = {
        ...pluginRuntime,
        cfg: ctx.cfg,
        log: (message: string, context?: Record<string, unknown>) => {
          if (ctx.log?.info) {
            ctx.log.info(message, context);
            return;
          }
          runtimeLog?.(message, context);
        },
        error: (message: string, context?: Record<string, unknown>) => {
          if (ctx.log?.error) {
            ctx.log.error(message, context);
            return;
          }
          runtimeError?.(message, context);
        },
        onRegisterPayload: (payload: DeviceRegisterPayload) => {
          pluginInfo("建连请求体", {
            event: "device:register",
            payload,
          });
        },
      };
      const gatewayLogEnabled = isWegentLogScopeEnabled("gateway");
      const gatewayInfo = (message: string): void => {
        if (!gatewayLogEnabled) {
          return;
        }
        if (ctx.log?.info) {
          ctx.log.info(message);
          return;
        }
        runtimeLog?.(message);
      };
      const gatewayError = (message: string): void => {
        if (!gatewayLogEnabled) {
          return;
        }
        if (ctx.log?.error) {
          ctx.log.error(message);
          return;
        }
        runtimeError?.(message);
      };
      const pluginInfo = (message: string, context?: Record<string, unknown>): void => {
        const text = `[wegent:${ctx.accountId}] 插件 ${message}`;
        if (ctx.log?.info) {
          ctx.log.info(text, context);
          return;
        }
        runtimeLog?.(text, context);
      };
      const pluginError = (message: string, context?: Record<string, unknown>): void => {
        const text = `[wegent:${ctx.accountId}] 插件 ${message}`;
        if (ctx.log?.error) {
          ctx.log.error(text, context);
          return;
        }
        runtimeError?.(text, context);
      };

      pluginInfo("建立连接");
      ctx.setStatus?.({
        accountId: ctx.accountId,
        running: true,
        connected: false,
        mode: "connecting",
        lastStartAt: Date.now(),
        lastError: null,
      } as never);
      gatewayInfo(`[wegent:${ctx.accountId}] starting service`);

      try {
        await stopWegentServiceIfRunning();
        const service = buildDefaultWegentService(runtimeWithCfg);
        setWegentService(service);
        await service.start();
        ctx.setStatus?.({
          accountId: ctx.accountId,
          running: true,
          connected: true,
          mode: "connected",
          lastConnectedAt: Date.now(),
          lastError: null,
        } as never);
        pluginInfo("建连成功");
        gatewayInfo(`[wegent:${ctx.accountId}] service started`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ctx.setStatus?.({
          accountId: ctx.accountId,
          running: false,
          connected: false,
          mode: "error",
          lastError: message,
        } as never);
        pluginError("建连失败，失败原因", { reason: message });
        gatewayError(`[wegent:${ctx.accountId}] service failed to start: ${message}`);
        throw error;
      }

      await waitUntilAbort(ctx.abortSignal);
      gatewayInfo(`[wegent:${ctx.accountId}] abort received, stopping service`);
      await stopWegentServiceIfRunning();
      pluginInfo("建连断开");
      ctx.setStatus?.({
        accountId: ctx.accountId,
        running: false,
        connected: false,
        mode: "stopped",
        lastStopAt: Date.now(),
      } as never);
      gatewayInfo(`[wegent:${ctx.accountId}] service stopped`);
    },
  },
};
