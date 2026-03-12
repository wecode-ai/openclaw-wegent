import { describe, expect, it, vi } from "vitest";
import { createWegentOutboundStream } from "../runtime/wegent-outbound-stream.js";

describe("wegent outbound stream", () => {
  it("streams non-final deliver text immediately when no partial snapshot exists", async () => {
    const emitDelta = vi.fn(async () => undefined);
    const stream = createWegentOutboundStream({ emitDelta });

    await stream.pushDeliverText({ text: "compat ", isFinal: false });

    expect(emitDelta).toHaveBeenCalledTimes(1);
    expect(emitDelta).toHaveBeenCalledWith("compat ");
  });

  it("avoids duplicate delta when partial snapshot arrives after streamed deliver text", async () => {
    const emitDelta = vi.fn(async () => undefined);
    const stream = createWegentOutboundStream({ emitDelta });

    await stream.pushDeliverText({ text: "compat ", isFinal: false });
    await stream.pushPartialSnapshot("compat path");

    expect(emitDelta).toHaveBeenCalledTimes(2);
    expect(emitDelta).toHaveBeenNthCalledWith(1, "compat ");
    expect(emitDelta).toHaveBeenNthCalledWith(2, "path");
  });

  it("emits only incremental final delta when final deliver contains full snapshot", async () => {
    const emitDelta = vi.fn(async () => undefined);
    const stream = createWegentOutboundStream({ emitDelta });

    await stream.pushDeliverText({ text: "compat ", isFinal: false });
    await stream.pushDeliverText({ text: "compat path", isFinal: true });

    expect(emitDelta).toHaveBeenCalledTimes(2);
    expect(emitDelta).toHaveBeenNthCalledWith(1, "compat ");
    expect(emitDelta).toHaveBeenNthCalledWith(2, "path");
  });
});
