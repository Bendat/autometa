import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { WATCH_ENV, WATCH_REPORT_TYPE, type WatchReport, type WatchRequest } from "../watch/protocol";

import { runFeatures, type RunCommandResult } from "./run";

/**
 * A run the watch supervisor started (D-152): the request is in the environment, the run covers what the request reaches (D-153
 * item 2) and sends a report back. These tests are the "scripted supervisor": write a file, ask for the rerun, expect its features.
 * The project is written to a scratch folder and run in this process.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-watch-request");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_RETRIES",
  "AUTOMETA_REPEAT",
  WATCH_ENV,
];

const PROJECT: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/*.steps.ts"], support: ["src/support/*.ts"] } },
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
  "src/steps/tabs.steps.ts": `import { Given } from "../suite";

Given("the tab is closed", () => {
  throw new Error("the till is locked");
});
`,
  "src/support/world.ts": `export const world = 1;\n`,
  "src/helpers/prices.ts": `import { money } from "./money";

export const price = money;
`,
  "src/helpers/money.ts": `export const money = 350;\n`,
  "src/helpers/orphan.ts": `export const orphan = 1;\n`,
  "src/features/orders.feature": `Feature: Orders

  Scenario: A flat white is ordered
    Given a flat white is ordered
`,
  "src/features/bills.feature": `Feature: Bills

  Scenario: A bill adds up
    Given the bill is added up
`,
  "src/features/tabs.feature": `Feature: Tabs

  Scenario: A tab is closed
    Given the tab is closed
`,
};

const ORDERS = "src/features/orders.feature";
const BILLS = "src/features/bills.feature";
const TABS = "src/features/tabs.feature";

describe("a run the watch supervisor started", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let lines: string[] = [];
  let reports: WatchReport[] = [];
  const hadSend = Object.prototype.hasOwnProperty.call(process, "send");
  const originalSend = process.send;

  beforeAll(() => {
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
    lines = [];
    reports = [];
    // The IPC channel to the supervisor: what the run sends is collected.
    (process as { send?: unknown }).send = (message: { type?: string; report?: WatchReport }, callback?: () => void) => {
      if (message.type === WATCH_REPORT_TYPE && message.report) {
        reports.push(message.report);
      }
      callback?.();
      return true;
    };
    vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
      lines.push(String(line));
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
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

  const rerun = async (request: WatchRequest, options: { readonly preflight?: false } = {}): Promise<RunCommandResult> => {
    process.env[WATCH_ENV] = JSON.stringify(request);
    return runFeatures({ cwd: dir, mode: "standalone", ...options });
  };

  const featuresOf = (summary: RunCommandResult): string[] =>
    Array.from(new Set(summary.scenarios.map((scenario) => scenario.path[0] ?? ""))).sort();

  const touch = (file: string, text: string): void => {
    writeFileSync(join(dir, ...file.split("/")), text, "utf8");
  };

  it("runs the whole selection when the request is all, and reports the features that ran and failed", async () => {
    const summary = await rerun({ all: true });

    expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      ran: [BILLS, ORDERS, TABS],
      failed: [TABS],
      nothing: false,
      summary: { total: 3, passed: 2, failed: 1 },
    });
  });

  it("runs the feature of a changed step file, and only that one", async () => {
    const summary = await rerun({ changed: { files: ["src/steps/bills.steps.ts"], deleted: [] } });

    expect(featuresOf(summary)).toEqual(["Bills"]);
    expect(reports[0]).toMatchObject({ ran: [BILLS], failed: [], nothing: false });
  });

  it("runs a changed feature file", async () => {
    const summary = await rerun({ changed: { files: [ORDERS], deleted: [] } });
    expect(featuresOf(summary)).toEqual(["Orders"]);
  });

  it("places a changed helper with the import graph: the features of the step file that imports it, directly or not", async () => {
    touch("src/helpers/prices.ts", `import { money } from "./money";\n\nexport const price = money + 1;\n`);
    expect(featuresOf(await rerun({ changed: { files: ["src/helpers/prices.ts"], deleted: [] } }))).toEqual(["Orders"]);

    reports = [];
    touch("src/helpers/money.ts", `export const money = 360;\n`);
    expect(featuresOf(await rerun({ changed: { files: ["src/helpers/money.ts"], deleted: [] } }))).toEqual(["Orders"]);
    expect(reports[0]?.ran).toEqual([ORDERS]);
  });

  it("places a helper when two step files would share a name in the graph build (steps/foo.ts and steps/foo.js)", async () => {
    writeFileSync(
      join(dir, "autometa.config.ts"),
      (PROJECT["autometa.config.ts"] ?? "").replace('"src/steps/*.steps.ts"', '"src/steps/*.steps.ts", "src/steps/foo.ts", "src/steps/foo.js"')
    );
    touch("src/steps/foo.ts", `import { Given } from "../suite";\nimport { price } from "../helpers/prices";\n\nGiven("a foo is made", () => {\n  void price;\n});\n`);
    touch("src/steps/foo.js", `exports.unused = 1;\n`);
    touch("src/features/foo.feature", `Feature: Foo\n\n  Scenario: A foo is made\n    Given a foo is made\n`);

    const summary = await rerun({ changed: { files: ["src/helpers/prices.ts"], deleted: [] } });
    expect(featuresOf(summary)).toEqual(["Foo", "Orders"]);
  });

  it("follows a changed step entry that registers no definition, a shared suite, to the step files that import it", async () => {
    touch("src/suite.ts", `import { defineSuite } from "@autometa/suite-tree";\n\nexport const root = defineSuite({});\nexport const { Given } = root;\nexport const shared = 1;\n`);
    const summary = await rerun({ changed: { files: ["src/suite.ts"], deleted: [] } });

    expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    expect(lines.some((line) => line.startsWith("Nothing to rerun"))).toBe(false);
    expect(reports[0]).toMatchObject({ ran: [BILLS, ORDERS, TABS], nothing: false });
  });

  it("follows the importers of a step entry that registers a definition and also exports a value another step file uses", async () => {
    touch(
      "src/steps/orders.steps.ts",
      `import { Given } from "../suite";\n\nexport const tip = 2;\n\nGiven("a flat white is ordered", () => {});\n`
    );
    touch(
      "src/steps/bills.steps.ts",
      `import { Given } from "../suite";\nimport { tip } from "./orders.steps";\n\nGiven("the bill is added up", () => {\n  void tip;\n});\n`
    );
    const summary = await rerun({ changed: { files: ["src/steps/orders.steps.ts"], deleted: [] } });

    // Orders by its own definition, Bills by the step file that imports the export.
    expect(featuresOf(summary)).toEqual(["Bills", "Orders"]);
    expect(reports[0]).toMatchObject({ ran: [BILLS, ORDERS], nothing: false });
  });

  it("follows a changed step entry that registers no definition to its importers, and only those", async () => {
    // A helper listed as a step entry, imported by one step file only.
    writeFileSync(
      join(dir, "autometa.config.ts"),
      (PROJECT["autometa.config.ts"] ?? "").replace('"src/steps/*.steps.ts"', '"src/steps/*.steps.ts", "src/helpers/prices.ts"')
    );
    touch("src/helpers/prices.ts", `import { money } from "./money";\n\nexport const price = money + 1;\n`);
    expect(featuresOf(await rerun({ changed: { files: ["src/helpers/prices.ts"], deleted: [] } }))).toEqual(["Orders"]);
  });

  it("reruns the selection when a file the config imports changes", async () => {
    writeFileSync(
      join(dir, "autometa.config.ts"),
      `import { defineConfig } from "@autometa/config";\nimport { settings } from "./settings";\n\nexport default defineConfig({\n  default: { runner: "vitest", roots: settings.roots },\n});\n`
    );
    touch("settings.ts", `export const settings = { roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/*.steps.ts"] } };\n`);
    const summary = await rerun({ changed: { files: ["settings.ts"], deleted: [] } });

    expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    expect(lines.some((line) => line.startsWith("Nothing to rerun"))).toBe(false);
  });

  it("covers the features of every changed file at once", async () => {
    const summary = await rerun({ changed: { files: ["src/helpers/prices.ts", ORDERS, "src/steps/tabs.steps.ts"], deleted: [] } });
    expect(featuresOf(summary)).toEqual(["Orders", "Tabs"]);
  });

  it("runs everything for the config, the quarantine file, a support file and an env file", async () => {
    for (const file of ["autometa.config.ts", "autometa.quarantine.json", "src/support/world.ts", ".env", ".env.local"]) {
      const summary = await rerun({ changed: { files: [file], deleted: [] } });
      expect(featuresOf(summary), file).toEqual(["Bills", "Orders", "Tabs"]);
    }
  });

  it("says when the changed files reach no feature, runs nothing, and tells the supervisor", async () => {
    const summary = await rerun({ changed: { files: ["src/helpers/orphan.ts"], deleted: [] } });

    expect(summary).toMatchObject({ success: true, total: 0 });
    expect(lines.some((line) => line.startsWith("Nothing to rerun: src/helpers/orphan.ts reaches no feature in the selection."))).toBe(true);
    expect(reports).toEqual([{ ran: [], failed: [], nothing: true }]);
  });

  it("runs the features it is given, as they are", async () => {
    const summary = await rerun({ features: [TABS, "src/features/gone.feature"] });

    expect(featuresOf(summary)).toEqual(["Tabs"]);
    expect(reports[0]).toMatchObject({ ran: [TABS], failed: [TABS] });
  });

  it("runs the union of the features it is given and the ones the changed files reach", async () => {
    const summary = await rerun({ features: [TABS], changed: { files: ["src/steps/bills.steps.ts"], deleted: [] } });
    expect(featuresOf(summary)).toEqual(["Bills", "Tabs"]);
  });

  it("stays inside the command's selection: a path typed on the command line narrows what a change can reach", async () => {
    process.env[WATCH_ENV] = JSON.stringify({ changed: { files: ["src/steps/bills.steps.ts", "src/steps/orders.steps.ts"], deleted: [] } });
    const summary = await runFeatures({ cwd: dir, mode: "standalone", patterns: [ORDERS] });
    expect(featuresOf(summary)).toEqual(["Orders"]);
  });

  it("runs the whole selection, and says why, when the project could not be checked first", async () => {
    const summary = await rerun({ changed: { files: ["src/steps/bills.steps.ts"], deleted: [] } }, { preflight: false });

    expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    expect(lines).toContain("The project could not be checked first, so every feature in the selection runs.");
  });

  it("is an ordinary run when no watch started it", async () => {
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    expect(reports).toEqual([]);
  });
});
