import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * `autometa verify --changed` places a code file that is not a step, support or event file with the import graph (D-153 item 3):
 * a helper counts as a change to every step file that imports it, directly or not.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-changed-graph");

const PROJECT: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["suite.ts", "steps/*.steps.ts"] } },
});
`,
  "suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;
`,
  "steps/orders.steps.ts": `import { Given } from "../suite";
import { price } from "../helpers/prices";

Given("a flat white is ordered", () => {
  void price;
});
`,
  "steps/bills.steps.ts": `import { Given } from "../suite";

Given("the bill is added up", () => {});
`,
  "helpers/prices.ts": `import { money } from "./money";

export const price = money;
`,
  "helpers/money.ts": `export const money = 350;\n`,
  "steps/shared.steps.ts": `import "../helpers/shared-steps";\n`,
  "helpers/shared-steps.ts": `import { Given } from "../suite";
import { label } from "./label";

Given("the tab is closed", () => {
  void label;
});
`,
  "helpers/label.ts": `export const label = "tab";\n`,
  "features/tabs.feature": `Feature: Tabs

  Scenario: A tab is closed
    Given the tab is closed
`,
  "helpers/orphan.ts": `export const orphan = 1;\n`,
  "features/orders.feature": `Feature: Orders

  Scenario: A flat white is ordered
    Given a flat white is ordered
`,
  "features/bills.feature": `Feature: Bills

  Scenario: A bill adds up
    Given the bill is added up
`,
};

const env = (): NodeJS.ProcessEnv => {
  const { AUTOMETA_TAGS, CUCUMBER_FILTER_TAGS, AUTOMETA_CONFIG, AUTOMETA_ENVIRONMENT, AUTOMETA_MANIFEST, ...rest } = process.env;
  void [AUTOMETA_TAGS, CUCUMBER_FILTER_TAGS, AUTOMETA_CONFIG, AUTOMETA_ENVIRONMENT, AUTOMETA_MANIFEST];
  return rest;
};

const git = (cwd: string, ...args: string[]): void => {
  execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_CONFIG_SYSTEM: process.platform === "win32" ? "NUL" : "/dev/null",
    },
  });
};

let base = "";
let counter = 0;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const repo = (): string => {
  const root = join(base, `project-${++counter}`);
  for (const [file, text] of Object.entries(PROJECT)) {
    const target = join(root, ...file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
  }
  git(root, "init", "-q");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  return root;
};

const touch = (root: string, file: string, text: string): void => {
  const target = join(root, ...file.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, "utf8");
};

describe("verify --changed, with the import graph", () => {
  it("reaches the features of the step file that imports a changed helper", async () => {
    const root = repo();
    touch(root, "helpers/prices.ts", `import { money } from "./money";\n\nexport const price = money + 1;\n`);
    const { report } = await verifyProject({ cwd: root, env: env(), changed: true });

    expect(report.selection.changed?.features).toEqual(["features/orders.feature"]);
    const notes = report.selection.changed?.notes ?? [];
    expect(notes.some((note) => note.includes("helpers/prices.ts") && note.includes("steps/orders.steps.ts"))).toBe(true);
    expect(notes.some((note) => note.includes("no import graph places them"))).toBe(false);
  }, 60_000);

  it("follows imports through other helpers", async () => {
    const root = repo();
    touch(root, "helpers/money.ts", `export const money = 360;\n`);
    const { report } = await verifyProject({ cwd: root, env: env(), changed: true });

    expect(report.selection.changed?.features).toEqual(["features/orders.feature"]);
  }, 60_000);

  it("says a helper that no step, support or event file imports reaches nothing, and verifies nothing for it", async () => {
    const root = repo();
    touch(root, "helpers/orphan.ts", `export const orphan = 2;\n`);
    const { report } = await verifyProject({ cwd: root, env: env(), changed: true });

    expect(report.selection.changed?.features).toEqual([]);
    const notes = report.selection.changed?.notes ?? [];
    expect(notes.some((note) => note.includes("helpers/orphan.ts") && note.includes("no step, support or event file imports it"))).toBe(true);
  }, 60_000);

  it("reaches the features that use a step a helper registers when a file that helper imports changes", async () => {
    const root = repo();
    touch(root, "helpers/label.ts", `export const label = "bill";\n`);
    const { report } = await verifyProject({ cwd: root, env: env(), changed: true });

    expect(report.selection.changed?.features).toEqual(["features/tabs.feature"]);
  }, 60_000);

  it("keeps the other changes: a changed step file and a changed helper together", async () => {
    const root = repo();
    touch(root, "steps/bills.steps.ts", `import { Given } from "../suite";\n\nGiven("the bill is added up", () => undefined);\n`);
    touch(root, "helpers/prices.ts", `import { money } from "./money";\n\nexport const price = money + 2;\n`);
    const { report } = await verifyProject({ cwd: root, env: env(), changed: true });

    expect(report.selection.changed?.features).toEqual(["features/bills.feature", "features/orders.feature"]);
  }, 60_000);
});
