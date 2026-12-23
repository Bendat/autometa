import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * `autometa verify` and two scenarios nothing tells apart (D-196): AM2114, a warning. The scratch folder sits under
 * `packages/cli/.conformance`, below this package's `node_modules`.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-indistinct");

const PROJECT: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/*.steps.ts"] } },
});
`,
  "steps/suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then } = root;
`,
  "steps/pay.steps.ts": `import { Given } from "./suite";

Given("a card", () => {});
`,
  "features/pay.feature": `Feature: Pay

  Scenario: Pay by card
    Given a card

  Scenario: Pay by card
    Given a card
`,
};

let root: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  root = mkdtempSync(join(scratch, "case-"));
  for (const [path, content] of Object.entries(PROJECT)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const env = (): NodeJS.ProcessEnv => {
  const clean = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete clean[key];
  }
  return clean;
};

describe("autometa verify and scenarios that cannot be told apart", () => {
  it("warns with AM2114: exit 0, and 4 under --strict", async () => {
    const plain = await verifyProject({ cwd: root, env: env() });
    expect(plain.report.diagnostics.map((entry) => entry.code)).toEqual(["AM2114"]);
    expect(plain.report.exitCode).toBe(0);
    const strict = await verifyProject({ cwd: root, env: env(), strict: true });
    expect(strict.report.exitCode).toBe(4);
  });
});
