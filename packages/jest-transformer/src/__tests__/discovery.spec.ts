import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getCacheKey, process as transform } from "../index";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";

function run(rootDir: string, transformerConfig?: { configPath?: string }): string {
  const result = transform(FEATURE, join(rootDir, "deep.feature"), {
    config: { rootDir },
    // These tests are about the legacy transformer, which reads the config itself. The manifest path
    // is exercised end to end by differential.spec.ts.
    transformerConfig: { ...transformerConfig, legacy: true },
  } as never);
  return typeof result === "string" ? result : result.code;
}

describe("jest transformer config discovery", () => {
  const saved = globalThis.process.env.AUTOMETA_CONFIG;
  const deep = join(fixtures, "app", "deep");

  beforeEach(() => {
    delete globalThis.process.env.AUTOMETA_CONFIG;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete globalThis.process.env.AUTOMETA_CONFIG;
    } else {
      globalThis.process.env.AUTOMETA_CONFIG = saved;
    }
  });

  it("finds the config in a parent folder of rootDir", () => {
    const code = run(deep);
    expect(code).toContain("found-steps");
    expect(code).not.toContain("other-steps");
  });

  it("uses the config named by AUTOMETA_CONFIG, and re-loads when it changes", () => {
    expect(run(deep)).toContain("found-steps");
    globalThis.process.env.AUTOMETA_CONFIG = join(fixtures, "other", "autometa.config.ts");
    const code = run(deep);
    expect(code).toContain("other-steps");
    expect(code).not.toContain("found-steps");
  });

  it("lets the configPath option win over AUTOMETA_CONFIG, relative to rootDir", () => {
    globalThis.process.env.AUTOMETA_CONFIG = join(fixtures, "other", "autometa.config.ts");
    const code = run(deep, { configPath: "../autometa.config.ts" });
    expect(code).toContain("found-steps");
  });

  it("fails with AM1001 when AUTOMETA_CONFIG names a missing file", () => {
    globalThis.process.env.AUTOMETA_CONFIG = join(fixtures, "missing.config.ts");
    expect(() => run(deep)).toThrow(/AM1001/);
  });

  it("includes AUTOMETA_CONFIG in the cache key", () => {
    const options = { config: { rootDir: deep } };
    const base = getCacheKey(FEATURE, "a.feature", options);
    globalThis.process.env.AUTOMETA_CONFIG = join(fixtures, "other", "autometa.config.ts");
    expect(getCacheKey(FEATURE, "a.feature", options)).not.toBe(base);
  });
});
