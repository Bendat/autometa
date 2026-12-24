import { describe, expect, it } from "vitest";

import { normalisePath } from "../src/ledger/ledger";

describe("the path an exchange is found by", () => {
  it.each([
    ["/v1/jobs/", "/v1/jobs"],
    ["v1/jobs///?x=1", "/v1/jobs"],
    ["/v1//jobs", "/v1//jobs"],
    ["/", "/"],
    ["///", ""],
  ])("reads %s as %s", (written, path) => {
    expect(normalisePath(written)).toBe(path);
  });

  it("reads a long run of slashes inside a path in linear time", () => {
    const path = `/a${"/".repeat(100_000)}b`;
    const started = performance.now();
    expect(normalisePath(path)).toBe(path);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
