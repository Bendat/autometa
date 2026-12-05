import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { generateBridgeCode } from "../bridge-generator";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";
const deep = join(fixtures, "app", "deep");

// These tests are about the legacy bridge, which reads the config itself. The manifest path is
// exercised end to end by differential.spec.ts.
const bridge = () => generateBridgeCode(join(deep, "deep.feature"), FEATURE, deep, { legacy: true });

describe("playwright bridge config discovery", () => {
  const saved = process.env.AUTOMETA_CONFIG;

  beforeEach(() => {
    delete process.env.AUTOMETA_CONFIG;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.AUTOMETA_CONFIG;
    } else {
      process.env.AUTOMETA_CONFIG = saved;
    }
  });

  it("finds the config in a parent folder of the project root", () => {
    const code = bridge();
    expect(code).toContain("found-steps");
    expect(code).not.toContain("other-steps");
  });

  it("uses the config named by AUTOMETA_CONFIG instead of searching", () => {
    process.env.AUTOMETA_CONFIG = join(fixtures, "other", "autometa.config.ts");
    const code = bridge();
    expect(code).toContain("other-steps");
    expect(code).not.toContain("found-steps");
  });

  it("fails with AM1001 when AUTOMETA_CONFIG names a missing file", () => {
    process.env.AUTOMETA_CONFIG = join(fixtures, "missing.config.ts");
    expect(bridge).toThrow(/AM1001/);
  });
});
