import { describe, expect, it } from "vitest";

import { AsyncApiMatcher } from "../src/match";
import { readAsyncApi } from "../src/model";

/** A large made-up document: 40 areas × 25 channels, one send or receive each. Run with SCALE=1 to print timings. */
function large(areas = 40, perArea = 25) {
  const channels: Record<string, unknown> = {};
  const operations: Record<string, unknown> = {};
  for (let a = 0; a < areas; a += 1) {
    for (let c = 0; c < perArea; c += 1) {
      const id = `area${a}event${c}`;
      channels[id] = {
        address: `cafe.{cafeId}.area${a}.event${c}`,
        messages: { m: { payload: { type: "object", required: ["id"], properties: { id: { type: "string" } } } } },
      };
      operations[`op${a}_${c}`] = { action: c % 2 === 0 ? "send" : "receive", channel: { $ref: `#/channels/${id}` } };
    }
  }
  return readAsyncApi({ asyncapi: "3.0.0", info: { title: "large", version: "1" }, channels, operations });
}

describe("matching at scale", () => {
  it("matches 10,000 messages against 1,000 channels", { timeout: 60_000 }, () => {
    const started = performance.now();
    const model = large();
    const matcher = new AsyncApiMatcher(model);
    const read = performance.now();
    let matched = 0;
    for (let i = 0; i < 10_000; i += 1) {
      const a = i % 40;
      const c = (i * 7) % 25;
      const result = matcher.match({ direction: c % 2 === 0 ? "received" : "sent", protocol: "kafka", destination: `cafe.17.area${a}.event${c}`, payload: { id: "x" } });
      if (result.match === "matched") matched += 1;
    }
    const done = performance.now();
    if (process.env.SCALE) {
      process.stderr.write(`read ${model.channels.length} channels in ${(read - started).toFixed(0)} ms; 10,000 matches in ${(done - read).toFixed(0)} ms (${((done - read) / 10).toFixed(2)} µs each)\n`);
    }
    expect(matched).toBe(10_000);
  });
});
