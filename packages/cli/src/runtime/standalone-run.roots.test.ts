import { describe, expect, it } from "vitest";

import { patternIsUnderRoot } from "./standalone-run";

describe("patternIsUnderRoot", () => {
  it.each(["apps/shop", "./apps/shop/", "apps\\shop\\\\", "apps/shop///"])("reads the root %s", (root) => {
    expect(patternIsUnderRoot("apps/shop/orders", root)).toBe(true);
    expect(patternIsUnderRoot("apps/shop", root)).toBe(true);
    expect(patternIsUnderRoot("apps/shopping", root)).toBe(false);
  });

  it("finds nothing under a root that is only slashes", () => {
    expect(patternIsUnderRoot("apps/shop", "///")).toBe(false);
  });

  it("reads a root with a long run of slashes inside it in linear time", () => {
    const root = `apps${"/".repeat(100_000)}shop`;
    const started = performance.now();
    expect(patternIsUnderRoot("apps/shop", root)).toBe(false);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
