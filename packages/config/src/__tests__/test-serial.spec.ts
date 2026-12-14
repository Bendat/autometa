import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.serial", () => {
  it("is a list of paths or globs, kept as written", () => {
    const config = defineConfig({ default: { ...base, test: { serial: ["src/groups/billing", "features/till-*.feature"] } } });
    expect(config.resolve().config.test).toEqual({ serial: ["src/groups/billing", "features/till-*.feature"] });
  });

  it("is unset by default", () => {
    expect(defineConfig({ default: base }).resolve().config.test?.serial).toBeUndefined();
  });

  it("may be an empty list", () => {
    const config = defineConfig({ default: { ...base, test: { serial: [] } } });
    expect(config.resolve().config.test?.serial).toEqual([]);
  });

  it("merges over the default in an environment, as the other test settings do", () => {
    const config = defineConfig({
      default: { ...base, test: { serial: ["a"], timeout: 5000 } },
      environments: { ci: { test: { serial: ["a", "b"] } } },
    });
    expect(config.resolve({ environment: "ci" }).config.test).toEqual({ serial: ["a", "b"], timeout: 5000 });
    expect(config.resolve().config.test).toEqual({ serial: ["a"], timeout: 5000 });
  });

  it.each([["billing"], [5], [[1]], [[""]]])("refuses %j", (serial) => {
    expect(() => defineConfig({ default: { ...base, test: { serial: serial as never } } })).toThrow();
  });

  it("is not an unknown key", () => {
    const config = defineConfig({ default: { ...base, test: { serial: ["a"] } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});
