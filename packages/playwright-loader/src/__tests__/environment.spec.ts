import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { generateBridgeCode } from "../bridge-generator";

const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "env-profiles");
const FEATURE = "Feature: Env\n  Scenario: S\n    Given a step\n";

const bridge = () =>
  // The legacy bridge reads the config itself; the manifest path is covered by differential.spec.ts.
  generateBridgeCode(join(root, "features", "env.feature"), FEATURE, root, { legacy: true });

describe("playwright bridge environment selection", () => {
  const saved = process.env.AUTOMETA_ENVIRONMENT;

  beforeEach(() => {
    delete process.env.AUTOMETA_ENVIRONMENT;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.AUTOMETA_ENVIRONMENT;
    } else {
      process.env.AUTOMETA_ENVIRONMENT = saved;
    }
  });

  it("uses the default environment when AUTOMETA_ENVIRONMENT is not set", () => {
    const code = bridge();
    expect(code).toContain("default-steps");
    expect(code).not.toContain("ci-steps");
  });

  it("uses the environment named by AUTOMETA_ENVIRONMENT", () => {
    process.env.AUTOMETA_ENVIRONMENT = "ci";
    const code = bridge();
    expect(code).toContain("ci-steps");
    expect(code).not.toContain("default-steps");
  });
});
