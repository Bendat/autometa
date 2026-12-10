import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getCacheKey, process as transform } from "../index";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery", "app");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";
const featurePath = join(root, "features", "deep.feature");

const generate = (transformerConfig?: { configPath?: string }): string => {
  const result = transform(FEATURE, featurePath, { config: { rootDir: root }, transformerConfig } as never);
  return typeof result === "string" ? result : result.code;
};

describe("the transform that asks the project", () => {
  it("generates a module that hands Jest's require to loadFeature and pastes nothing about the project", () => {
    const code = generate({ configPath: "autometa.config.ts" });
    expect(code).toContain("loadFeature({");
    expect(code).toContain("load: (file) => require(file)");
    // The module uses forward slashes on every platform.
    expect(code).toContain(JSON.stringify(featurePath.replace(/\\/gu, "/")));
    expect(code).toContain(JSON.stringify(root.replace(/\\/gu, "/")));
    expect(code).toContain('config: "autometa.config.ts"');
    // The module carries neither the step roots nor the resolved config.
    expect(code).not.toContain("stepModules");
    expect(code).not.toContain("found-steps");
    expect(code).not.toContain("stepScoping");
    expect(code).not.toContain("CucumberRunner");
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

  describe("the cache key", () => {
    const options = { config: { rootDir: root } };
    const saved = { environment: globalThis.process.env.AUTOMETA_ENVIRONMENT, config: globalThis.process.env.AUTOMETA_CONFIG };
    const restore = (name: string, value: string | undefined): void => {
      if (value === undefined) {
        delete globalThis.process.env[name];
      } else {
        globalThis.process.env[name] = value;
      }
    };
    beforeEach(() => {
      delete globalThis.process.env.AUTOMETA_ENVIRONMENT;
      delete globalThis.process.env.AUTOMETA_CONFIG;
    });
    afterEach(() => {
      restore("AUTOMETA_ENVIRONMENT", saved.environment);
      restore("AUTOMETA_CONFIG", saved.config);
    });

    it("includes AUTOMETA_ENVIRONMENT, so a profile's output is not reused for another", () => {
      const base = getCacheKey(FEATURE, "a.feature", options);
      globalThis.process.env.AUTOMETA_ENVIRONMENT = "ci";
      expect(getCacheKey(FEATURE, "a.feature", options)).not.toBe(base);
    });

    it("includes AUTOMETA_CONFIG, so another config's output is not reused", () => {
      const base = getCacheKey(FEATURE, "a.feature", options);
      globalThis.process.env.AUTOMETA_CONFIG = join(root, "elsewhere.config.ts");
      expect(getCacheKey(FEATURE, "a.feature", options)).not.toBe(base);
    });
  });
});
