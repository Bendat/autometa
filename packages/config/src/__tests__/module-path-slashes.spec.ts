import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";

const configWith = (modules: readonly string[]) =>
  defineConfig({
    default: {
      runner: "vitest" as const,
      roots: { features: ["features"], steps: ["steps"] },
      modules: {
        relativeRoots: { steps: ["steps"] },
        groups: { shop: { root: "apps/shop", modules: [...modules] } },
      },
    },
  });

const stepRoots = (modules: readonly string[], selector: string): readonly string[] | undefined =>
  configWith(modules).resolve({ modules: [selector] }).config.roots.steps;

describe("slashes around module paths", () => {
  it("drops every leading and trailing slash of a declared module and keeps the ones inside", () => {
    expect(stepRoots(["///orders//late///"], "shop/orders/late")).toContain("apps/shop/orders/late/steps");
    expect(stepRoots(["\\\\orders\\"], "shop/orders")).toContain("apps/shop/orders/steps");
  });

  it("ignores a declared module that is only slashes", () => {
    expect(stepRoots(["////", "orders"], "orders")).toContain("apps/shop/orders/steps");
  });

  it.each(["shop:///orders///", "shop//orders//", "shop:\\orders\\"])("reads the selector %s", (selector) => {
    expect(stepRoots(["orders"], selector)).toContain("apps/shop/orders/steps");
  });

  // A regular expression anchored only at the end retries at every slash of a run: tens of seconds at this length.
  const run = "/".repeat(100_000);

  it.each([
    ["a selector", () => stepRoots(["orders"], `shop:x${run}y`)],
    ["a declared module", () => stepRoots([`x${run}y`], "shop/nothing")],
    ["a declared parent module", () => configWith([{ name: `x${run}y` }] as never).resolve({ modules: ["shop/nothing"] })],
  ])("reads %s with a long run of slashes inside it in linear time", (_label, resolve) => {
    const started = performance.now();
    expect(resolve).toThrow(/not found/u);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 120_000);
});
