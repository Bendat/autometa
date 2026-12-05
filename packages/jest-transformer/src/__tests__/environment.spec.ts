import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getCacheKey, process as transform } from "../index";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "env-profiles");
const FEATURE = "Feature: Env\n  Scenario: S\n    Given a step\n";

function run(): string {
  const result = transform(FEATURE, join(root, "features", "env.feature"), {
    config: { rootDir: root },
    // The legacy transformer reads the config itself; the manifest path is covered by differential.spec.ts.
    transformerConfig: { legacy: true },
  } as never);
  return typeof result === "string" ? result : result.code;
}

describe("jest transformer environment selection", () => {
  const saved = globalThis.process.env.AUTOMETA_ENVIRONMENT;

  beforeEach(() => {
    delete globalThis.process.env.AUTOMETA_ENVIRONMENT;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete globalThis.process.env.AUTOMETA_ENVIRONMENT;
    } else {
      globalThis.process.env.AUTOMETA_ENVIRONMENT = saved;
    }
  });

  it("uses the default environment when AUTOMETA_ENVIRONMENT is not set", () => {
    const code = run();
    expect(code).toContain("default-steps");
    expect(code).not.toContain("ci-steps");
  });

  it("uses the environment named by AUTOMETA_ENVIRONMENT", () => {
    globalThis.process.env.AUTOMETA_ENVIRONMENT = "ci";
    const code = run();
    expect(code).toContain("ci-steps");
    expect(code).not.toContain("default-steps");
  });

  it("includes AUTOMETA_ENVIRONMENT in the cache key", () => {
    const options = { config: { rootDir: root } };
    const base = getCacheKey(FEATURE, "a.feature", options);
    globalThis.process.env.AUTOMETA_ENVIRONMENT = "ci";
    expect(getCacheKey(FEATURE, "a.feature", options)).not.toBe(base);
  });
});
