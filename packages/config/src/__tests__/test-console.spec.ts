import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.console", () => {
  it.each(["capture", "inherit"] as const)("takes %s, kept as written", (value) => {
    const config = defineConfig({ default: { ...base, test: { console: value } } });
    expect(config.resolve().config.test).toEqual({ console: value });
  });

  it("is unset by default: the standalone runtime captures", () => {
    expect(defineConfig({ default: base }).resolve().config.test?.console).toBeUndefined();
  });

  it("merges over the default in an environment, as the other test settings do", () => {
    const config = defineConfig({
      default: { ...base, test: { console: "capture", timeout: 5000 } },
      environments: { debug: { test: { console: "inherit" } } },
    });
    expect(config.resolve({ environment: "debug" }).config.test).toEqual({ console: "inherit", timeout: 5000 });
    expect(config.resolve().config.test).toEqual({ console: "capture", timeout: 5000 });
  });

  it("refuses any other word", () => {
    expect(() => defineConfig({ default: { ...base, test: { console: "mute" as never } } })).toThrow();
  });

  it("is not an unknown key", () => {
    const config = defineConfig({ default: { ...base, test: { console: "inherit" } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});
