import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-exclude");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_NO_EXCLUDE",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_CACHE_DIR",
];

const FEATURE = `Feature: Tagged

  @smoke
  Scenario: selected
    Given a step that passes

  @smoke @wip
  Scenario: selected and work in progress
    Given a step that passes

  @wip
  Scenario: work in progress
    Given a step that passes

  Scenario: untagged
    Given a step that passes
`;

/**
 * `test.exclude` is ANDed as `not (...)` with whichever selection wins (D-181). The project is written to a scratch folder and
 * run in this process on the built-in runtime, as `autometa run --standalone` runs it.
 */
describe("autometa run with test.exclude", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of environmentKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    printed = [];
    vi.spyOn(console, "log").mockImplementation((line?: unknown) => {
      printed.push(String(line));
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

  const scaffold = (test: string, environments = ""): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { roots: { features: ["src/features"], steps: ["src/suite.ts"] }, test: ${test} },${environments}
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
`,
      "src/features/tagged.feature": FEATURE,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const ran = (summary: Awaited<ReturnType<typeof runFeatures>>): string[] =>
    summary.scenarios.filter((scenario) => scenario.status === "passed").map((scenario) => scenario.name).sort();

  it("leaves out a scenario the selection keeps when it is excluded, whichever of --tags selects", async () => {
    scaffold(`{ exclude: "@wip" }`);

    const summary = await runFeatures({ cwd: dir, tags: "@smoke" });

    expect(summary).toMatchObject({ success: true, total: 1, passed: 1, skipped: 0, notSelected: 3 });
    expect(ran(summary)).toEqual(["selected"]);
  }, 60_000);

  it("holds when AUTOMETA_TAGS selects", async () => {
    scaffold(`{ exclude: "@wip" }`);
    process.env.AUTOMETA_TAGS = "@smoke";

    expect(ran(await runFeatures({ cwd: dir }))).toEqual(["selected"]);
  }, 60_000);

  it("is alone enough: with no selection it keeps the excluded scenarios out and runs the rest", async () => {
    scaffold(`{ exclude: "@wip" }`);

    expect(ran(await runFeatures({ cwd: dir }))).toEqual(["selected", "untagged"]);
  }, 60_000);

  it("narrows test.tagFilter too: both apply", async () => {
    scaffold(`{ tagFilter: "@smoke or @wip", exclude: "@wip" }`);

    expect(ran(await runFeatures({ cwd: dir }))).toEqual(["selected"]);
  }, 60_000);

  it("is replaced by a profile's own test.exclude", async () => {
    scaffold(`{ exclude: "@wip" }`, `\n  environments: { local: { test: { exclude: "@smoke" } } },`);

    expect(ran(await runFeatures({ cwd: dir, environment: "local" }))).toEqual(["untagged", "work in progress"]);
  }, 60_000);

  it("is dropped by --no-exclude", async () => {
    scaffold(`{ exclude: "@wip" }`);

    const summary = await runFeatures({ cwd: dir, tags: "@smoke", noExclude: true });

    expect(summary).toMatchObject({ total: 2, passed: 2, skipped: 0, notSelected: 2 });
    expect(ran(summary)).toEqual(["selected", "selected and work in progress"]);
  }, 60_000);

  it("is dropped by AUTOMETA_NO_EXCLUDE", async () => {
    scaffold(`{ exclude: "@wip" }`);
    process.env.AUTOMETA_NO_EXCLUDE = "1";

    expect(ran(await runFeatures({ cwd: dir, tags: "@smoke" }))).toEqual(["selected", "selected and work in progress"]);
  }, 60_000);

  describe("the run header", () => {
    it("names the exclusion before anything runs", async () => {
      scaffold(`{ exclude: "@wip or @quarantine" }`);

      await runFeatures({ cwd: dir, tags: "@smoke" });

      expect(printed[0]).toBe("[autometa] Excluding @wip or @quarantine (test.exclude)");
      expect(printed.filter((line) => line.includes("Excluding"))).toHaveLength(1);
    }, 60_000);

    it("names it on a dry run too", async () => {
      scaffold(`{ exclude: "@wip" }`);

      await runFeatures({ cwd: dir, dryRun: true });

      expect(printed).toContain("[autometa] Excluding @wip (test.exclude)");
    }, 60_000);

    it("says when --no-exclude set the exclusion aside", async () => {
      scaffold(`{ exclude: "@wip" }`);

      await runFeatures({ cwd: dir, noExclude: true });

      expect(printed[0]).toBe("[autometa] Not excluding @wip: --no-exclude");
    }, 60_000);

    it("says when AUTOMETA_NO_EXCLUDE did", async () => {
      scaffold(`{ exclude: "@wip" }`);
      process.env.AUTOMETA_NO_EXCLUDE = "1";

      await runFeatures({ cwd: dir });

      expect(printed[0]).toBe("[autometa] Not excluding @wip: AUTOMETA_NO_EXCLUDE");
    }, 60_000);

    it("prints nothing extra when nothing is excluded", async () => {
      scaffold(`{ tagFilter: "@smoke" }`);

      await runFeatures({ cwd: dir });

      expect(printed.some((line) => line.includes("xcluding"))).toBe(false);
    }, 60_000);
  });

  it("names where a selection that does not parse came from, not the combined expression (AM1206)", async () => {
    scaffold(`{ exclude: "@wip" }`);

    await expect(runFeatures({ cwd: dir, tags: "@smoke and" })).rejects.toThrow(/AM1206.*"@smoke and" \(from --tags\)/su);
  }, 60_000);
});
