import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * `autometa verify` and the two findings of this slice: AM1027 for an entry of `test.serial` that matches no feature file (D-146
 * item 4), and AM1028 for a `@perf:...` tag that performance mode does not read (D-204). Both are warnings: exit 0, and 4
 * under `--strict`. A `@perf:weight=` with a value it cannot use is AM3604, an error. The scratch folders sit under `packages/cli/.conformance`, below this package's `node_modules`.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-serial");

const config = (test = ""): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/*.steps.ts"] }${test ? `, test: { ${test} }` : ""} },
});
`;

const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then } = root;
`;

const STEPS = `import { Given } from "./suite";

Given("a card", () => {});
`;

const feature = (title: string, tag = ""): string => `${tag ? `${tag}\n` : ""}Feature: ${title}\n\n  Scenario: Pay by card\n    Given a card\n`;

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (name: string, test: string, features: Record<string, string>): string => {
  const root = join(base, name);
  const files: Record<string, string> = {
    "autometa.config.ts": config(test),
    "steps/suite.ts": SUITE,
    "steps/pay.steps.ts": STEPS,
    ...features,
  };
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

const env = (): NodeJS.ProcessEnv => {
  const clean = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete clean[key];
  }
  return clean;
};

describe("verify: test.serial (AM1027)", () => {
  const features = { "features/billing/pay.feature": feature("Pay"), "features/orders/order.feature": feature("Order") };

  it("is quiet when every entry matches a feature file, a folder's or a glob's", async () => {
    const root = write("holds", `serial: ["features/billing", "features/orders/*.feature"]`, features);
    const { report } = await verifyProject({ cwd: root, env: env() });
    expect(report.diagnostics).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  it("is quiet when the config has no test.serial", async () => {
    const { report } = await verifyProject({ cwd: write("absent", "", features), env: env() });
    expect(report.diagnostics).toEqual([]);
  });

  it("warns for each entry that matches no feature file, naming the entry: exit 0, and 4 under --strict", async () => {
    const root = write("unmatched", `serial: ["features/billing", "features/biling", "features/orders/*.nothing"]`, features);
    const lax = await verifyProject({ cwd: root, env: env() });
    expect(lax.report.diagnostics).toEqual([
      expect.objectContaining({
        code: "AM1027",
        severity: "warning",
        stage: "resolve",
        location: { file: "autometa.config.ts" },
        details: expect.objectContaining({ entry: 1 }),
      }),
      expect.objectContaining({ code: "AM1027", severity: "warning", details: expect.objectContaining({ entry: 2 }) }),
    ]);
    expect(lax.report.diagnostics[0]?.message).toContain('"features/biling"');
    expect(lax.report.diagnostics[0]?.message).toContain("test.serial");
    expect(lax.report.exitCode).toBe(0);
    expect(lax.text).toContain("AM1027");

    const strict = await verifyProject({ cwd: root, env: env(), strict: true });
    expect(strict.report.exitCode).toBe(4);
  });

  it("matches against every feature file of the project, not only the ones this run selected", async () => {
    const root = write("selected", `serial: ["features/billing"]`, features);
    const { report } = await verifyProject({ cwd: root, env: env(), paths: ["features/orders/order.feature"] });
    expect(report.diagnostics).toEqual([]);
  });
});

describe("verify: the @perf tags (D-204)", () => {
  it("says nothing about @perf or a weight, and warns for a @perf: tag outside the grammar: exit 0, and 4 under --strict", async () => {
    const root = write("perf", "", {
      "features/pay.feature":
        `Feature: Pay\n\n  @perf:weight=3\n  Scenario: Pay by card\n    Given a card\n\n  @perf:load\n  Scenario: Pay twice\n    Given a card\n` +
        `\n  @perf\n  Scenario: Pay in cash\n    Given a card\n`,
    });
    const lax = await verifyProject({ cwd: root, env: env() });
    expect(lax.report.diagnostics).toEqual([
      expect.objectContaining({ code: "AM1028", severity: "warning", stage: "resolve", location: { file: "features/pay.feature", line: 8 } }),
    ]);
    expect(lax.report.diagnostics[0]?.message).toContain("is not a tag performance mode reads");
    expect(lax.report.exitCode).toBe(0);
    expect((await verifyProject({ cwd: root, env: env(), strict: true })).report.exitCode).toBe(4);
  });

  it("refuses a weight that is not a number above 0 as AM3604, an error: exit 4", async () => {
    const root = write("perf-weight", "", {
      "features/pay.feature": `Feature: Pay\n\n  @perf:weight=0\n  Scenario: Pay by card\n    Given a card\n`,
    });
    const { report } = await verifyProject({ cwd: root, env: env() });
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: "AM3604", severity: "error", stage: "resolve", location: { file: "features/pay.feature", line: 4 } }),
    ]);
    expect(report.exitCode).toBe(4);
  });

  it("says nothing about the tags Autometa gives a meaning, or about a tag that only starts with perf", async () => {
    const root = write("tags", "", { "features/pay.feature": feature("Pay", "@serial @concurrent @sequential @performance @perfect") });
    const { report } = await verifyProject({ cwd: root, env: env() });
    expect(report.diagnostics).toEqual([]);
  });
});
