import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.workers", () => {
  it("is a whole number of workers, kept as written", () => {
    const config = defineConfig({ default: { ...base, test: { workers: 4 } } });
    expect(config.resolve().config.test).toEqual({ workers: 4 });
  });

  it("may be \"auto\"", () => {
    const config = defineConfig({ default: { ...base, test: { workers: "auto" } } });
    expect(config.resolve().config.test?.workers).toBe("auto");
  });

  it("is unset by default", () => {
    expect(defineConfig({ default: base }).resolve().config.test?.workers).toBeUndefined();
  });

  it("merges over the default in an environment, as the other test settings do", () => {
    const config = defineConfig({
      default: { ...base, test: { workers: 2, timeout: 5000 } },
      environments: { ci: { test: { workers: "auto" } } },
    });
    expect(config.resolve({ environment: "ci" }).config.test).toEqual({ workers: "auto", timeout: 5000 });
    expect(config.resolve().config.test).toEqual({ workers: 2, timeout: 5000 });
  });

  it.each([0, -1, 1.5, Number.NaN, "many", "AUTO"])("refuses %s", (workers) => {
    expect(() => defineConfig({ default: { ...base, test: { workers: workers as never } } })).toThrow();
  });

  it("is not an unknown key", () => {
    const config = defineConfig({ default: { ...base, test: { workers: 3 } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});
