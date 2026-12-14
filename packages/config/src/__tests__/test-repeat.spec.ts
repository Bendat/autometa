import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.repeat", () => {
  it("is a whole number of repetitions, kept as written", () => {
    const config = defineConfig({ default: { ...base, test: { repeat: 5, timeout: "30s" } } });
    expect(config.resolve().config.test).toEqual({ repeat: 5, timeout: "30s" });
  });

  it("is unset by default", () => {
    expect(defineConfig({ default: base }).resolve().config.test?.repeat).toBeUndefined();
  });

  it("merges over the default in an environment, as the other test settings do", () => {
    const config = defineConfig({
      default: { ...base, test: { repeat: 2, timeout: 5000 } },
      environments: { eval: { test: { repeat: 20 } } },
    });
    expect(config.resolve({ environment: "eval" }).config.test).toEqual({ repeat: 20, timeout: 5000 });
    expect(config.resolve().config.test).toEqual({ repeat: 2, timeout: 5000 });
  });

  it.each([0, -1, 1.5, Number.NaN])("refuses %s", (repeat) => {
    expect(() => defineConfig({ default: { ...base, test: { repeat } } })).toThrow();
  });

  it("is not an unknown key", () => {
    const config = defineConfig({ default: { ...base, test: { repeat: 3, timeout: 5000 } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});
