import { describe, expect, it } from "vitest";
import { loadWegentConfig } from "../config.js";
import { OPENCLAW_BIND_SHELL, OPENCLAW_DEVICE_TYPE } from "../device-type.js";

describe("loadWegentConfig", () => {
  it("throws when required keys are missing", () => {
    expect(() => loadWegentConfig({ channels: {} })).toThrow(/backendurl|websocketurl|token/i);
  });

  it("applies defaults for non-exposed fields", () => {
    const cfg = loadWegentConfig({
      channels: {
        "wegent-openclaw": {
          backendUrl: "http://127.0.0.1:8000",
          token: "wg-1",
        },
      },
    });
    expect(cfg.heartbeatIntervalMs).toBe(30_000);
    expect(cfg.ackTimeoutMs).toBe(10_000);
    expect(cfg.capabilities).toEqual(["cpu"]);
    expect(cfg.bindShell).toBe(OPENCLAW_BIND_SHELL);
    expect(cfg.deviceType).toBe(OPENCLAW_DEVICE_TYPE);
    expect(cfg.wsNamespace).toBe("/local-executor");
    expect(cfg.socketPath).toBe("/socket.io");
    expect(cfg.autoReconnect).toBe(true);
    expect(cfg.reconnectDelayMs).toBe(2_000);
    expect(cfg.reconnectDelayMaxMs).toBe(10_000);
    expect(cfg.deviceId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(cfg.deviceName).toBe(`macOS-OpenClaw-Device-${cfg.deviceId.split("-").at(-1)}`);
    expect(cfg.executorVersion).toBe("1.0.0");
  });

  it("accepts executorVersion from config", () => {
    const cfg = loadWegentConfig({
      channels: {
        "wegent-openclaw": {
          backendUrl: "http://127.0.0.1:8000",
          token: "wg-1",
          executorVersion: "1.0.0",
        },
      },
    });

    expect(cfg.executorVersion).toBe("1.0.0");
  });

  it("accepts deviceId from config", () => {
    const cfg = loadWegentConfig({
      channels: {
        "wegent-openclaw": {
          backendUrl: "http://127.0.0.1:8000",
          token: "wg-1",
          deviceId: "custom-device-id",
        },
      },
    });

    expect(cfg.deviceId).toBe("custom-device-id");
    expect(cfg.deviceName).toBe("macOS-OpenClaw-Device-id");
  });

  it("accepts deviceType from config", () => {
    const cfg = loadWegentConfig({
      channels: {
        "wegent-openclaw": {
          backendUrl: "http://127.0.0.1:8000",
          token: "wg-1",
          deviceType: "remote",
        },
      },
    });

    expect(cfg.deviceType).toBe("remote");
  });

  it("accepts legacy device_type from config", () => {
    const cfg = loadWegentConfig({
      channels: {
        "wegent-openclaw": {
          backendUrl: "http://127.0.0.1:8000",
          token: "wg-1",
          device_type: "embedded",
        },
      },
    });

    expect(cfg.deviceType).toBe("embedded");
  });

  it("accepts direct account-level config shape", () => {
    const cfg = loadWegentConfig({
      backendUrl: "http://127.0.0.1:8000",
      token: "wg-1",
    });

    expect(cfg.backendUrl).toBe("http://127.0.0.1:8000");
    expect(cfg.token).toBe("wg-1");
    expect(cfg.wsNamespace).toBe("/local-executor");
  });

  it("accepts websocketUrl-only config and derives backend origin", () => {
    const cfg = loadWegentConfig({
      channels: {
        "wegent-openclaw": {
          websocketUrl: "https://ws-a.b.c.com",
          token: "wg-1",
        },
      },
    });

    expect(cfg.websocketUrl).toBe("https://ws-a.b.c.com");
    expect(cfg.backendUrl).toBe("https://ws-a.b.c.com");
  });

  it("requires backendUrl or websocketUrl", () => {
    expect(() =>
      loadWegentConfig({
        channels: {
          "wegent-openclaw": {
            token: "wg-1",
          },
        },
      }))
      .toThrow(/backendurl or websocketurl/i);
  });

  it("supports legacy channels.wegent config shape for backward compatibility", () => {
    const cfg = loadWegentConfig({
      channels: {
        wegent: {
          backendUrl: "http://127.0.0.1:8000",
          token: "wg-1",
        },
      },
    });

    expect(cfg.backendUrl).toBe("http://127.0.0.1:8000");
    expect(cfg.token).toBe("wg-1");
  });
});
