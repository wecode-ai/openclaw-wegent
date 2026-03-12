type DeviceState = {
  connected: boolean;
  lastError: string | null;
  runningKeys: Set<string>;
};

export function createDeviceState() {
  const state: DeviceState = {
    connected: false,
    lastError: null,
    runningKeys: new Set<string>(),
  };

  return {
    setConnected(connected: boolean): void {
      state.connected = connected;
    },
    setLastError(error: string | null): void {
      state.lastError = error;
    },
    markRunning(key: string): void {
      state.runningKeys.add(key);
    },
    markTerminal(key: string): void {
      state.runningKeys.delete(key);
    },
    listRunningTaskIds(): number[] {
      const ids = new Set<number>();
      for (const key of state.runningKeys) {
        const [taskId] = key.split(":");
        if (taskId) {
          ids.add(Number(taskId));
        }
      }
      return Array.from(ids.values());
    },
    snapshot(): { connected: boolean; lastError: string | null; runningCount: number } {
      return {
        connected: state.connected,
        lastError: state.lastError,
        runningCount: state.runningKeys.size,
      };
    },
  };
}
