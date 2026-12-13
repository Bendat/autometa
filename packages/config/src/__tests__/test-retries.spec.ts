import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.retries", () => {
  it("is a whole number, kept as written", () => {
    const config = defineConfig({ default: { ...base, test: { retries: 2, timeout: "30s" } } });
    expect(config.resolve().config.test).toEqual({ retries: 2, timeout: "30s" });
  });

  it("is unset by default", () => {
    expect(defineConfig({ default: base }).resolve().config.test?.retries).toBeUndefined();
  });

  it("merges over the default in an environment, as the other test settings do", () => {
    const config = defineConfig({
      default: { ...base, test: { retries: 1, timeout: 5000 } },
      environments: { ci: { test: { retries: 3 } } },
    });
    expect(config.resolve({ environment: "ci" }).config.test).toEqual({ retries: 3, timeout: 5000 });
    expect(config.resolve().config.test).toEqual({ retries: 1, timeout: 5000 });
  });

  it.each([-1, 1.5, Number.NaN])("refuses %s", (retries) => {
    expect(() => defineConfig({ default: { ...base, test: { retries } } })).toThrow();
  });

  it("is not an unknown key", () => {
    const config = defineConfig({ default: { ...base, test: { retries: 1, timeout: 5000 } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});
