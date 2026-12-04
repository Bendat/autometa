import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineConfig, resolveTagFilterOverride } from "../config";

const baseConfig = (tagFilter?: string) => ({
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
  ...(tagFilter ? { test: { tagFilter } } : {}),
});

describe("tag filter override", () => {
  const saved = {
    AUTOMETA_TAGS: process.env.AUTOMETA_TAGS,
    CUCUMBER_FILTER_TAGS: process.env.CUCUMBER_FILTER_TAGS,
  };

  beforeEach(() => {
    delete process.env.AUTOMETA_TAGS;
    delete process.env.CUCUMBER_FILTER_TAGS;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("keeps test.tagFilter from config when nothing overrides it", () => {
    const config = defineConfig({ default: baseConfig("@smoke") });
    expect(config.resolve().config.test?.tagFilter).toBe("@smoke");
  });

  it("leaves test undefined when there is no config value and no override", () => {
    const config = defineConfig({ default: baseConfig() });
    expect(config.resolve().config.test).toBeUndefined();
  });

  it("applies AUTOMETA_TAGS over the configured filter", () => {
    process.env.AUTOMETA_TAGS = "@api and not @slow";
    const config = defineConfig({ default: baseConfig("@smoke") });
    expect(config.resolve().config.test?.tagFilter).toBe("@api and not @slow");
  });

  it("accepts CUCUMBER_FILTER_TAGS for v0 parity", () => {
    process.env.CUCUMBER_FILTER_TAGS = "@legacy";
    const config = defineConfig({ default: baseConfig() });
    expect(config.resolve().config.test?.tagFilter).toBe("@legacy");
  });

  it("prefers AUTOMETA_TAGS over CUCUMBER_FILTER_TAGS", () => {
    process.env.AUTOMETA_TAGS = "@new";
    process.env.CUCUMBER_FILTER_TAGS = "@old";
    const config = defineConfig({ default: baseConfig() });
    expect(config.resolve().config.test?.tagFilter).toBe("@new");
  });

  it("prefers the explicit tags option over the environment", () => {
    process.env.AUTOMETA_TAGS = "@env";
    const config = defineConfig({ default: baseConfig("@config") });
    expect(config.resolve({ tags: "(@a or @b) and not @c" }).config.test?.tagFilter).toBe(
      "(@a or @b) and not @c"
    );
  });

  it("ignores blank values and preserves other test settings", () => {
    process.env.AUTOMETA_TAGS = "   ";
    const config = defineConfig({
      default: {
        ...baseConfig(),
        test: { timeout: [5, "s"] as [number, "s"], tagFilter: "@keep" },
      },
    });
    const resolved = config.resolve({ tags: " " }).config.test;
    expect(resolved?.tagFilter).toBe("@keep");

    process.env.AUTOMETA_TAGS = "@override";
    const overridden = config.resolve().config.test;
    expect(overridden?.tagFilter).toBe("@override");
    expect(overridden?.timeout).toEqual([5, "s"]);
  });

  it("does not mutate the frozen definition between resolutions", () => {
    const config = defineConfig({ default: baseConfig("@config") });
    process.env.AUTOMETA_TAGS = "@env";
    expect(config.resolve().config.test?.tagFilter).toBe("@env");
    delete process.env.AUTOMETA_TAGS;
    expect(config.resolve().config.test?.tagFilter).toBe("@config");
  });

  it("resolveTagFilterOverride reads from a supplied env", () => {
    expect(resolveTagFilterOverride(undefined, { CUCUMBER_FILTER_TAGS: "@x" })).toBe("@x");
    expect(resolveTagFilterOverride(undefined, {})).toBeUndefined();
  });
});
