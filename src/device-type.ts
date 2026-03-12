export const OPENCLAW_BIND_SHELL = "openclaw" as const;
export const OPENCLAW_DEVICE_TYPE = "local" as const;

export type OpenclawBindShell = typeof OPENCLAW_BIND_SHELL;
export type OpenclawDeviceType = string;
