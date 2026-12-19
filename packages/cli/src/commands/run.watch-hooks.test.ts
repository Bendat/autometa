import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { WATCH_ENV, WATCH_REPORT_TYPE, WATCH_SESSION_ENV, type WatchReport, type WatchRequest } from "../watch/protocol";

import { runFeatures, type RunCommandResult } from "./run";

/**
 * A step entry that registers hooks and no steps (a `hooks.steps.ts`) is a consumer of the features its hooks apply to: a change
 * to it reruns them (D-153 item 2). An unscoped hook reaches every feature, one limited by a tag expression the features that can
 * carry the tags.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-watch-hooks");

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
  WATCH_SESSION_ENV,
];

const PROJECT: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/*.steps.ts"] } },
});
`,
  "src/suite.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, Before, After, BeforeAll, AfterAll, BeforeFeature } = root;
`,
  "src/steps/orders.steps.ts": `import { Given } from "../suite";

Given("a flat white is ordered", () => {});
`,
  "src/steps/bills.steps.ts": `import { Given } from "../suite";

Given("the bill is added up", () => {});
`,
  "src/steps/hooks.steps.ts": `import { Before } from "../suite";

Before(() => {});
`,
  "src/features/orders.feature": `Feature: Orders

  @slow
  Scenario: A flat white is ordered
    Given a flat white is ordered
`,
  "src/features/bills.feature": `Feature: Bills

  Scenario: A bill adds up
    Given the bill is added up
`,
  "src/features/tabs.feature": `@slow @tabs
Feature: Tabs

  Scenario: A tab is closed
    Given the bill is added up
`,
};

const ORDERS = "src/features/orders.feature";
const BILLS = "src/features/bills.feature";
const TABS = "src/features/tabs.feature";
const HOOKS = "src/steps/hooks.steps.ts";

describe("a rerun for a step entry that registers hooks and no steps", () => {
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
    // The runs of one test are runs of one watch: they share the record the run before leaves.
    process.env[WATCH_SESSION_ENV] = `hooks${counter}`;
    lines = [];
    reports = [];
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

  const rerun = async (request: WatchRequest): Promise<RunCommandResult> => {
    process.env[WATCH_ENV] = JSON.stringify(request);
    return runFeatures({ cwd: dir, mode: "standalone" });
  };

  const featuresOf = (summary: RunCommandResult): string[] =>
    Array.from(new Set(summary.scenarios.map((scenario) => scenario.path[0] ?? ""))).sort();

  const writeHooks = (text: string): void => {
    writeFileSync(join(dir, ...HOOKS.split("/")), text, "utf8");
  };

  const changed = (file: string): WatchRequest => ({ changed: { files: [file], deleted: [] } });

  it("reruns every feature for an unscoped Before hook", async () => {
    const summary = await rerun(changed(HOOKS));

    expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    expect(lines.some((line) => line.startsWith("Nothing to rerun"))).toBe(false);
    expect(reports[0]).toMatchObject({ ran: [BILLS, ORDERS, TABS], nothing: false });
  });

  it("reruns every feature for a run-level hook, BeforeAll or AfterAll", async () => {
    writeHooks(`import { BeforeAll, AfterAll } from "../suite";\n\nBeforeAll(() => {});\nAfterAll(() => {});\n`);
    expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Bills", "Orders", "Tabs"]);
  });

  it("reruns every feature for an After hook with no tag filter", async () => {
    writeHooks(`import { After } from "../suite";\n\nAfter(() => {});\n`);
    expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Bills", "Orders", "Tabs"]);
  });

  it("reruns the features a tag-limited hook can apply to, and only those", async () => {
    writeHooks(`import { Before } from "../suite";\n\nBefore({ tags: "@slow" }, () => {});\n`);
    const summary = await rerun(changed(HOOKS));

    expect(featuresOf(summary)).toEqual(["Orders", "Tabs"]);
    expect(reports[0]).toMatchObject({ ran: [ORDERS, TABS], nothing: false });
  });

  it("reads a tag expression, not only one tag", async () => {
    writeHooks(`import { Before } from "../suite";\n\nBefore({ tags: "@slow and not @tabs" }, () => {});\n`);
    expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Orders"]);
  });

  it("joins the features of every hook in the file", async () => {
    writeHooks(`import { Before, After } from "../suite";\n\nBefore({ tags: "@tabs" }, () => {});\nAfter({ tags: "not @slow" }, () => {});\n`);
    expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Bills", "Tabs"]);
  });

  it("says nothing to rerun when a tag-limited hook can apply to no feature in the selection", async () => {
    writeHooks(`import { Before } from "../suite";\n\nBefore({ tags: "@nowhere" }, () => {});\n`);
    const summary = await rerun(changed(HOOKS));

    expect(summary).toMatchObject({ total: 0 });
    expect(lines.some((line) => line.startsWith("Nothing to rerun"))).toBe(true);
  });

  it("reads a feature-level hook against the feature's tags", async () => {
    writeHooks(`import { BeforeFeature } from "../suite";\n\nBeforeFeature({ tags: "@tabs" }, () => {});\n`);
    expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Tabs"]);
  });

  it("reruns every feature when a hook's tag expression cannot be read", async () => {
    writeHooks(`import { Before } from "../suite";\n\nBefore({ tags: "@slow and (" }, () => {});\n`);
    expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Bills", "Orders", "Tabs"]);
  });

  it("reaches the features of a hook registered in a helper that a step file imports", async () => {
    writeFileSync(
      join(dir, "src", "steps", "bills.steps.ts"),
      `import { Given } from "../suite";\nimport "../helpers/hooks";\n\nGiven("the bill is added up", () => {});\n`,
      "utf8"
    );
    mkdirSync(join(dir, "src", "helpers"), { recursive: true });
    writeFileSync(join(dir, "src", "helpers", "hooks.ts"), `import { Before } from "../suite";\n\nBefore({ tags: "@slow" }, () => {});\n`, "utf8");

    // Orders is reached by the hook alone; Bills and Tabs by the step file that imports the helper.
    expect(featuresOf(await rerun(changed("src/helpers/hooks.ts")))).toEqual(["Bills", "Orders", "Tabs"]);
  });

  it("reaches the features of a hook when the helper that supplies its tags changes, two imports below the step file", async () => {
    writeFileSync(
      join(dir, "src", "steps", "bills.steps.ts"),
      `import { Given } from "../suite";\nimport "../helpers/hooks";\n\nGiven("the bill is added up", () => {});\n`,
      "utf8"
    );
    mkdirSync(join(dir, "src", "helpers"), { recursive: true });
    writeFileSync(join(dir, "src", "helpers", "tags.ts"), `export const slow = "@slow";\n`, "utf8");
    writeFileSync(
      join(dir, "src", "helpers", "hooks.ts"),
      `import { Before } from "../suite";\nimport { slow } from "./tags";\n\nBefore({ tags: slow }, () => {});\n`,
      "utf8"
    );

    // Orders is reached by the hook alone; Bills and Tabs by the step file that imports the chain.
    expect(featuresOf(await rerun(changed("src/helpers/tags.ts")))).toEqual(["Bills", "Orders", "Tabs"]);
  });

  describe("a helper that registers what the features use, however many imports below the step file", () => {
    const write = (file: string, text: string): void => {
      mkdirSync(dirname(join(dir, ...file.split("/"))), { recursive: true });
      writeFileSync(join(dir, ...file.split("/")), text, "utf8");
    };

    it("reruns the scenarios that use a step the helper registers when a file the helper imports changes", async () => {
      write("src/steps/bills.steps.ts", `import "../helpers/definitions";\n`);
      write(
        "src/helpers/definitions.ts",
        `import { Given } from "../suite";\nimport { total } from "./values";\n\nGiven("the bill is added up", () => {\n  void total;\n});\n`
      );
      write("src/helpers/values.ts", `export const total = 1;\n`);

      // Bills and Tabs use the Given the helper registers; Orders uses its own entry's.
      const summary = await rerun(changed("src/helpers/values.ts"));

      expect(featuresOf(summary)).toEqual(["Bills", "Tabs"]);
      expect(reports[0]).toMatchObject({ ran: [BILLS, TABS], nothing: false });
    });

    it("reruns them when the helper that registers the step is the file that was saved", async () => {
      write("src/steps/bills.steps.ts", `import "../helpers/definitions";\n`);
      write("src/helpers/definitions.ts", `import { Given } from "../suite";\n\nGiven("the bill is added up", () => {});\n`);

      expect(featuresOf(await rerun(changed("src/helpers/definitions.ts")))).toEqual(["Bills", "Tabs"]);
    });

    it("reruns the features a hook helper's hook applied to when a flag it reads is switched off", async () => {
      write("src/steps/bills.steps.ts", `import { Given } from "../suite";\nimport "../helpers/hooks";\n\nGiven("the bill is added up", () => {});\n`);
      write(
        "src/helpers/hooks.ts",
        `import { Before } from "../suite";\nimport { enabled } from "./enabled";\n\nif (enabled) {\n  Before({ tags: "@slow" }, () => {});\n}\n`
      );
      write("src/helpers/enabled.ts", `export const enabled = true;\n`);
      await rerun({ all: true });

      // The hook is gone from the model now. Orders ran under it before; Bills and Tabs are the step file's.
      write("src/helpers/enabled.ts", `export const enabled = false;\n`);
      const summary = await rerun(changed("src/helpers/enabled.ts"));

      expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
    });
  });

  describe("a step file that stopped importing a helper that registers hooks", () => {
    const write = (file: string, text: string): void => {
      mkdirSync(dirname(join(dir, ...file.split("/"))), { recursive: true });
      writeFileSync(join(dir, ...file.split("/")), text, "utf8");
    };
    const BILLS_STEPS = "src/steps/bills.steps.ts";
    const withImport = `import { Given } from "../suite";\nimport "../helpers/hooks";\n\nGiven("the bill is added up", () => {});\n`;
    const withoutImport = `import { Given } from "../suite";\n\nGiven("the bill is added up", () => {});\n`;

    beforeEach(() => {
      // Both step files import the helper, which registers a hook for @slow: Orders and Tabs are what it applies to.
      write("src/helpers/hooks.ts", `import { Before } from "../suite";\n\nBefore({ tags: "@slow" }, () => {});\n`);
      write(BILLS_STEPS, withImport);
      write("src/steps/orders.steps.ts", `import { Given } from "../suite";\nimport "../helpers/hooks";\n\nGiven("a flat white is ordered", () => {});\n`);
    });

    it("reruns what the helper applied to at the last run, though the file no longer reaches it", async () => {
      await rerun({ all: true });

      write(BILLS_STEPS, withoutImport);
      const summary = await rerun(changed(BILLS_STEPS));

      // Bills and Tabs use the file's own step; Orders is the helper's, which the file imported at the last run.
      expect(featuresOf(summary)).toEqual(["Bills", "Orders", "Tabs"]);
      expect(reports.at(-1)).toMatchObject({ ran: [BILLS, ORDERS, TABS], nothing: false });
    });

    it("compares with the run before it: once that run has seen the import gone, a later save reruns only the file's own", async () => {
      await rerun({ all: true });
      write(BILLS_STEPS, withoutImport);
      await rerun(changed(BILLS_STEPS));

      write(BILLS_STEPS, `${withoutImport}// a comment\n`);
      expect(featuresOf(await rerun(changed(BILLS_STEPS)))).toEqual(["Bills", "Tabs"]);
    });

    it("reruns only the file's own features when no earlier run is known", async () => {
      write(BILLS_STEPS, withoutImport);

      expect(featuresOf(await rerun(changed(BILLS_STEPS)))).toEqual(["Bills", "Tabs"]);
    });
  });

  it("still reruns only the features of a step file that registers steps and no hook", async () => {
    expect(featuresOf(await rerun(changed("src/steps/bills.steps.ts")))).toEqual(["Bills", "Tabs"]);
  });

  describe("after a hook was removed or narrowed", () => {
    // A rerun is a fresh process: what the previous run saw of each file's consumers is kept in the cache folder, and the
    // rerun for a changed file covers the old consumers as well as the new ones.
    const scoped = `import { Before } from "../suite";\n\nBefore({ tags: "@slow" }, () => {});\n`;

    it("reruns the features of the last hook a file registered, now that it registers none", async () => {
      writeHooks(scoped);
      await rerun({ all: true });

      writeHooks(`export {};\n`);
      const summary = await rerun(changed(HOOKS));

      expect(featuresOf(summary)).toEqual(["Orders", "Tabs"]);
      expect(reports.at(-1)).toMatchObject({ ran: [ORDERS, TABS], nothing: false });
    });

    it("reruns the features of the old tag expression and of the new one when a hook is narrowed", async () => {
      writeHooks(scoped);
      await rerun({ all: true });

      writeHooks(`import { Before } from "../suite";\n\nBefore({ tags: "@slow and not @tabs" }, () => {});\n`);
      expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Orders", "Tabs"]);
    });

    it("compares a change with the run before it, not with the first one", async () => {
      writeHooks(scoped);
      await rerun({ all: true });
      writeHooks(`import { Before } from "../suite";\n\nBefore({ tags: "@tabs" }, () => {});\n`);
      await rerun(changed(HOOKS));

      // The file was last seen with a hook for @tabs: that is what it used to affect.
      writeHooks(`export {};\n`);
      expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Tabs"]);
    });

    it("reruns the whole selection for a file that registers nothing and nothing imports when no earlier run is known", async () => {
      writeHooks(`export {};\n`);
      expect(featuresOf(await rerun(changed(HOOKS)))).toEqual(["Bills", "Orders", "Tabs"]);
    });

    it("reruns nothing for a file that registered nothing before and registers nothing now", async () => {
      writeHooks(`export {};\n`);
      await rerun({ all: true });

      writeHooks(`export {};\n// a comment\n`);
      const summary = await rerun(changed(HOOKS));
      expect(summary).toMatchObject({ total: 0 });
      expect(lines.some((line) => line.startsWith("Nothing to rerun"))).toBe(true);
    });
  });
});
