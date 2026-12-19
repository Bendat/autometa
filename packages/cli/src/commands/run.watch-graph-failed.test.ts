import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { WATCH_ENV } from "../watch/protocol";

import { runFeatures } from "./run";
import { verifyProject } from "./verify";

// The import graph cannot be built (a project esbuild cannot bundle that the runtime can): nothing can place a changed helper.
vi.mock("../compiler/import-graph", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../compiler/import-graph")>()),
  buildImportGraph: async () => undefined,
}));

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-watch-graph-failed");

const PROJECT: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/*.steps.ts"] } },
});
`,
  "src/suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;
`,
  "src/steps/orders.steps.ts": `import { Given } from "../suite";
import { price } from "../helpers/prices";

Given("a flat white is ordered", () => {
  void price;
});
`,
  "src/steps/bills.steps.ts": `import { Given } from "../suite";

Given("the bill is added up", () => {});
`,
  "src/helpers/prices.ts": `export const price = 350;\n`,
  "src/features/orders.feature": `Feature: Orders\n\n  Scenario: A flat white is ordered\n    Given a flat white is ordered\n`,
  "src/features/bills.feature": `Feature: Bills\n\n  Scenario: A bill adds up\n    Given the bill is added up\n`,
};

describe("a changed helper when the import graph cannot be built", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let lines: string[] = [];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });
  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    for (const key of [WATCH_ENV, "AUTOMETA_CACHE_DIR", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_MANIFEST"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    for (const [file, text] of Object.entries(PROJECT)) {
      const target = join(dir, ...file.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text, "utf8");
    }
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    lines = [];
    vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
      lines.push(String(line));
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("reruns the whole selection in a watch, and says why, instead of running nothing", async () => {
    process.env[WATCH_ENV] = JSON.stringify({ changed: { files: ["src/helpers/prices.ts"], deleted: [] } });
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });

    expect(new Set(summary.scenarios.map((scenario) => scenario.path[0]))).toEqual(new Set(["Bills", "Orders"]));
    expect(lines.some((line) => line.includes("src/helpers/prices.ts") && line.includes("every feature in the selection runs"))).toBe(true);
  });

  it("verifies every feature for --changed, and says why, instead of none", async () => {
    const git = (...args: string[]): void => {
      execFileSync("git", args, {
        cwd: dir,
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
    git("init", "-q");
    git("config", "commit.gpgsign", "false");
    git("add", "-A");
    git("commit", "-q", "-m", "initial");
    writeFileSync(join(dir, "src", "helpers", "prices.ts"), `export const price = 360;\n`, "utf8");

    const { report } = await verifyProject({ cwd: dir, env: { ...process.env }, changed: true });
    expect(report.selection.changed?.features).toEqual(["src/features/bills.feature", "src/features/orders.feature"]);
    expect((report.selection.changed?.notes ?? []).some((note) => note.includes("src/helpers/prices.ts") && note.includes("every feature"))).toBe(true);
  }, 60_000);
});
