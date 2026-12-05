import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { JEST_LEGACY_ENV_VAR, getCacheKey, process as transform } from "../index";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery", "app");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";
const featurePath = join(root, "features", "deep.feature");

const generate = (transformerConfig?: { configPath?: string; legacy?: boolean }): string => {
  const result = transform(FEATURE, featurePath, { config: { rootDir: root }, transformerConfig } as never);
  return typeof result === "string" ? result : result.code;
};

describe("the transform that asks the project", () => {
  const saved = globalThis.process.env[JEST_LEGACY_ENV_VAR];
  beforeEach(() => {
    delete globalThis.process.env[JEST_LEGACY_ENV_VAR];
  });
  afterEach(() => {
    if (saved === undefined) {
      delete globalThis.process.env[JEST_LEGACY_ENV_VAR];
    } else {
      globalThis.process.env[JEST_LEGACY_ENV_VAR] = saved;
    }
  });

  it("generates a module that hands Jest's require to loadFeature and pastes nothing about the project", () => {
    const code = generate({ configPath: "autometa.config.ts" });
    expect(code).toContain("loadFeature({");
    expect(code).toContain("load: (file) => require(file)");
    // The module uses forward slashes on every platform.
    expect(code).toContain(JSON.stringify(featurePath.replace(/\\/gu, "/")));
    expect(code).toContain(JSON.stringify(root.replace(/\\/gu, "/")));
    expect(code).toContain('config: "autometa.config.ts"');
    // The legacy module carried the step roots and the resolved config; this one carries neither.
    expect(code).not.toContain("stepModules");
    expect(code).not.toContain("found-steps");
    expect(code).not.toContain("stepScoping");
  });

  it("does not read the config when it transforms, so a missing config is the test's failure, not the transform's", () => {
    expect(() => generate({ configPath: "does-not-exist.config.ts" })).not.toThrow();
  });

  it("requires the runtime by absolute path, so it resolves where the project does not list this package's dependencies", () => {
    const line = generate()
      .split("\n")
      .find((candidate) => candidate.includes("loadFeature } = require("));
    expect(line).toBeDefined();
    const start = (line ?? "").indexOf("require(") + "require(".length;
    const specifier = JSON.parse((line ?? "").slice(start, (line ?? "").lastIndexOf(")"))) as string;
    expect(specifier).toMatch(/^(\/|[A-Za-z]:\/)/u);
    expect(specifier).toContain("runtime.");
  });

  it("uses the legacy transform for legacy: true or AUTOMETA_JEST_LEGACY, and the option wins", () => {
    const options = { configPath: "autometa.config.ts" };
    expect(generate({ ...options, legacy: true })).toContain("found-steps");

    globalThis.process.env[JEST_LEGACY_ENV_VAR] = "1";
    expect(generate(options)).toContain("found-steps");
    expect(generate({ ...options, legacy: false })).toContain("loadFeature({");

    globalThis.process.env[JEST_LEGACY_ENV_VAR] = "0";
    expect(generate(options)).toContain("loadFeature({");
    expect(generate({ ...options, legacy: true })).toContain("found-steps");
  });

  it("keeps the two transforms' cache entries apart", () => {
    const options = { config: { rootDir: root } };
    const current = getCacheKey(FEATURE, featurePath, options);
    expect(getCacheKey(FEATURE, featurePath, { ...options, transformerConfig: { legacy: true } })).not.toBe(current);
    globalThis.process.env[JEST_LEGACY_ENV_VAR] = "1";
    expect(getCacheKey(FEATURE, featurePath, options)).not.toBe(current);
  });
});
