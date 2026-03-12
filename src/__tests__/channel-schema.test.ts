import { describe, expect, it } from "vitest";
import { wegentChannelPlugin } from "../channel.js";

describe("wegent channel schema", () => {
  it("exposes editable config fields for form mode", () => {
    const schema = (wegentChannelPlugin as any).configSchema?.schema;
    expect(schema?.type).toBe("object");
    expect(schema?.additionalProperties).toBe(false);
    expect(Object.keys(schema?.properties ?? {}).sort()).toEqual([
      "backendUrl",
      "deviceId",
      "deviceType",
      "executorVersion",
      "token",
      "websocketUrl",
    ]);
    expect(schema?.properties).toEqual(expect.objectContaining({
      backendUrl: expect.objectContaining({ type: "string" }),
      deviceId: expect.objectContaining({ type: "string" }),
      deviceType: expect.objectContaining({ type: "string" }),
      websocketUrl: expect.objectContaining({ type: "string" }),
      token: expect.objectContaining({ type: "string" }),
      executorVersion: expect.objectContaining({ type: "string" }),
    }));
  });

  it("exposes gateway startAccount lifecycle hook", () => {
    expect(typeof (wegentChannelPlugin as any).gateway?.startAccount).toBe("function");
  });

  it("resolves account as configured with SDK positional cfg argument", () => {
    const account = (wegentChannelPlugin as any).config.resolveAccount({
      channels: {
        "wegent-openclaw": {
          websocketUrl: "https://a.b.c.com/",
          token: "wg-1",
        },
      },
    });
    expect(account?.configured).toBe(true);
    expect(account?.accountId).toBe("default");
  });

  it("keeps legacy channels.wegent compatibility", () => {
    const account = (wegentChannelPlugin as any).config.resolveAccount({
      channels: {
        wegent: {
          websocketUrl: "https://a.b.c.com/",
          token: "wg-1",
        },
      },
    });

    expect(account?.configured).toBe(true);
  });

  it("watches both current and legacy config prefixes", () => {
    expect((wegentChannelPlugin as any).reload?.configPrefixes).toEqual([
      "channels.wegent-openclaw",
      "channels.wegent",
    ]);
  });
});
