declare module "openclaw/plugin-sdk" {
  export type ChannelPlugin<TAccount = unknown> = {
    id: string;
    meta?: Record<string, unknown>;
    [key: string]: unknown;
  };

  export type PluginRuntime = {
    cfg?: unknown;
    log?: (...args: unknown[]) => void;
    error?: (...args: unknown[]) => void;
    [key: string]: unknown;
  };

  export type OpenClawPluginApi = {
    logger: {
      debug?: (message: string) => void;
      info: (message: string) => void;
      warn: (message: string) => void;
      error: (message: string) => void;
    };
    runtime: PluginRuntime;
    registerChannel?: (args: { plugin: ChannelPlugin }) => void;
    registerGatewayMethod?: (
      name: string,
      handler: (args: {
        params: Record<string, unknown>;
        respond: (ok: boolean, result?: unknown, error?: { code: string; message: string }) => void;
        context: Record<string, unknown>;
      }) => Promise<void> | void,
    ) => void;
    registerHook?: (
      name: "before_tool_call" | "after_tool_call" | string,
      handler: (payload: Record<string, unknown>, context?: Record<string, unknown>) => Promise<void> | void,
      opts?: {
        name?: string;
        description?: string;
        register?: boolean;
      },
    ) => void;
    on?: (
      name: "before_tool_call" | "after_tool_call" | string,
      handler: (payload: Record<string, unknown>, context?: Record<string, unknown>) => Promise<void> | void,
      opts?: {
        priority?: number;
      },
    ) => void;
  };
}
