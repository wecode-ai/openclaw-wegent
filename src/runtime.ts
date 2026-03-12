import type { PluginRuntime } from "openclaw/plugin-sdk";
import type { WegentService } from "./index.js";

let wegentRuntime: PluginRuntime | undefined;
let runtimeService: WegentService | undefined;

export function setWegentRuntime(runtime: PluginRuntime): void {
  wegentRuntime = runtime;
}

export function getWegentRuntime(): PluginRuntime {
  if (!wegentRuntime) {
    throw new Error("Wegent runtime not initialized");
  }
  return wegentRuntime;
}

export function setWegentService(service: WegentService): void {
  runtimeService = service;
}

export async function stopWegentServiceIfRunning(): Promise<void> {
  if (!runtimeService) {
    return;
  }
  await runtimeService.stop();
  runtimeService = undefined;
}
