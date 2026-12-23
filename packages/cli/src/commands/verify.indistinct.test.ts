import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { decidePreflight } from "../preflight/policy";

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

let base: string;
let root: string;

const write = (name: string, extra: Record<string, string> = {}): string => {
  const folder = join(base, name);
  for (const [path, content] of Object.entries({ ...PROJECT, ...extra })) {
    const target = join(folder, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return folder;
};

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
  root = write("same-name");
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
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

describe("autometa verify and one @id: on two scenarios", () => {
  const tagged = (feature: string): string => `Feature: ${feature}

  @id:pay-1
  Scenario: ${feature}
    Given a card
`;

  it("is AM2115, an error: exit 4, with both locations", async () => {
    const folder = write("same-id", { "features/pay.feature": tagged("Pay"), "features/refund.feature": tagged("Refund") });
    const { report } = await verifyProject({ cwd: folder, env: env() });
    expect(report.diagnostics.map((entry) => [entry.code, entry.severity])).toEqual([["AM2115", "error"]]);
    expect(report.diagnostics[0]?.message).toContain("features/pay.feature:4");
    expect(report.diagnostics[0]?.message).toContain("features/refund.feature:4");
    // Found by the plan, as AM7004 is: the project parsed, so it is the resolve stage that fails.
    expect(report.stages.slice(0, 2).map((stage) => "ok" in stage && stage.ok)).toEqual([true, false]);
    expect(report.exitCode).toBe(4);
  });

  it("does not stop a run's preflight, and --strict does with exit 4", () => {
    const found = [{ code: "AM2115" as const, severity: "error" as const, message: "duplicate" }];
    expect(decidePreflight(found)).toEqual({ stop: false });
    expect(decidePreflight(found, { strict: true })).toMatchObject({ stop: true, exitCode: 4, reason: "strict" });
  });
});
