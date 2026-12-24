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
      .find((candidate) => candidate.includes("coordinateRunnerFeature } = require("));
    expect(line).toBeDefined();
    const start = (line ?? "").indexOf("require(") + "require(".length;
    const specifier = JSON.parse((line ?? "").slice(start, (line ?? "").lastIndexOf(")"))) as string;
    expect(specifier).toMatch(/^(\/|[A-Za-z]:\/)/u);
    expect(specifier).toContain("runtime.");
  });

  it("requires the host and the transformer's own runtime and no other package, so a project need not list them (D-119)", () => {
    const specifiers = [...generate().matchAll(/\brequire\(("[^"]+"|'[^']+')\)/gu)].map((match) => (match[1] ?? "").slice(1, -1));
    const [host, ...rest] = specifiers;
    expect(host).toBe("@jest/globals");
    // The runtime's absolute path, then the step files' `require(file)` is a variable, so it is not matched here.
    expect(rest).toHaveLength(1);
    expect(rest[0]).toMatch(/^(\/|[A-Za-z]:\/)/u);
    expect(rest[0]).toMatch(/\/runtime\.[cm]?[jt]s$/u);
    expect(generate()).not.toMatch(/@autometa\/(jest-executor|runner)['"]/u);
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

    it("includes AUTOMETA_NO_EXCLUDE, so output generated without test.exclude is not reused with it", () => {
      const before = globalThis.process.env.AUTOMETA_NO_EXCLUDE;
      try {
        delete globalThis.process.env.AUTOMETA_NO_EXCLUDE;
        const base = getCacheKey(FEATURE, "a.feature", options);
        globalThis.process.env.AUTOMETA_NO_EXCLUDE = "1";
        expect(getCacheKey(FEATURE, "a.feature", options)).not.toBe(base);
      } finally {
        restore("AUTOMETA_NO_EXCLUDE", before);
      }
    });

    it("includes AUTOMETA_CONFIG, so another config's output is not reused", () => {
      const base = getCacheKey(FEATURE, "a.feature", options);
      globalThis.process.env.AUTOMETA_CONFIG = join(root, "elsewhere.config.ts");
      expect(getCacheKey(FEATURE, "a.feature", options)).not.toBe(base);
    });
  });
});

describe("strings written into the generated module", () => {
  // Strings that would end a script element or a line if written into the generated source as they are.
  const hostile = "</script><script>alert(1)</script>\u2028\u2029\"'`${x}";

  it("keeps the feature's text and paths inside their literals, with the same values", () => {
    const hostileRoot = join(root, hostile);
    const path = join(hostileRoot, "deep.feature");
    const result = transform(hostile, path, { config: { rootDir: hostileRoot }, transformerConfig: { configPath: hostile } } as never);
    const code = typeof result === "string" ? result : result.code;
    const literal = (key: string): unknown => JSON.parse(new RegExp(`^\\s*${key}: (".*"),$`, "mu").exec(code)?.[1] ?? "null");

    expect(code).not.toMatch(/[<\u2028\u2029]/u);
    expect(literal("source")).toBe(hostile);
    expect(literal("config")).toBe(hostile);
    expect(literal("feature")).toBe(path.replace(/\\/gu, "/"));
    expect(literal("cwd")).toBe(hostileRoot.replace(/\\/gu, "/"));
  });

  it("writes `undefined` when no config is named", () => {
    expect(generate()).toContain("config: undefined,");
  });
});
