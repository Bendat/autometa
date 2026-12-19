import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { WATCH_ENV, WATCH_REPORT_TYPE, type WatchReport } from "../watch/protocol";

import { runFeatures } from "./run";

/**
 * A watch run with workers (D-152): the scenarios run in worker processes, so the failures the supervisor keeps for the `f` key
 * come from the views the workers send, as well as from this process's own (a feature that did not load).
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-watch-workers");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_WORKERS",
  WATCH_ENV,
];

const PROJECT: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    modules: { groups: { api: { root: "groups/api", modules: ["main"] } } },
  },
});
`,
  "steps/suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;
`,
  "steps/orders.steps.ts": `import { Given } from "./suite";

Given("a flat white is ordered", () => {});
`,
  "steps/tabs.steps.ts": `import { Given } from "./suite";

Given("the tab is closed", () => {
  throw new Error("the till is locked");
});
`,
  "features/orders.feature": `Feature: Orders\n\n  Scenario: A flat white is ordered\n    Given a flat white is ordered\n`,
  "features/bills.feature": `Feature: Bills\n\n  Scenario: A flat white is billed\n    Given a flat white is ordered\n`,
  "features/tabs.feature": `Feature: Tabs\n\n  Scenario: A tab is closed\n    Given the tab is closed\n`,
  // A group the config does not declare: the feature fails in this process (AM2108) and the others run.
  "features/ghost.feature": `@scope(ghost)\nFeature: Ghost\n\n  Scenario: A ghost is seen\n    Given a flat white is ordered\n`,
};

const ORDERS = "features/orders.feature";
const BILLS = "features/bills.feature";
const TABS = "features/tabs.feature";
const GHOST = "features/ghost.feature";

describe("a watch run with workers", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let reports: WatchReport[] = [];
  const hadSend = Object.prototype.hasOwnProperty.call(process, "send");
  const originalSend = process.send;

  beforeAll(() => {
    expect(existsSync(join(packageDir, "dist", "worker.cjs")), "build @autometa/cli first: dist/worker.cjs is the worker entry").toBe(true);
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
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
    reports = [];
    (process as { send?: unknown }).send = (message: { type?: string; report?: WatchReport }, callback?: () => void) => {
      if (message.type === WATCH_REPORT_TYPE && message.report) {
        reports.push(message.report);
      }
      callback?.();
      return true;
    };
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (hadSend) {
      process.send = originalSend;
    } else {
      delete (process as { send?: unknown }).send;
    }
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("keeps a feature that failed in a worker in the failed set when another feature did not load (AM2108)", async () => {
    process.env[WATCH_ENV] = JSON.stringify({ all: true });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });

    expect(reports).toHaveLength(1);
    expect(reports[0]?.ran).toEqual([BILLS, GHOST, ORDERS, TABS]);
    expect(reports[0]?.failed).toEqual([GHOST, TABS]);
  }, 60_000);

  it("reports the same failed set with one worker, as the views of this process see it", async () => {
    process.env[WATCH_ENV] = JSON.stringify({ all: true });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });

    expect(reports[0]?.failed).toEqual([GHOST, TABS]);
  }, 60_000);

  it("keeps a failure when the features that failed are rerun by name and one of them passes now", async () => {
    process.env[WATCH_ENV] = JSON.stringify({ features: [TABS, ORDERS, BILLS] });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 2 });

    expect(reports[0]).toMatchObject({ ran: [BILLS, ORDERS, TABS], failed: [TABS] });
  }, 60_000);
});
