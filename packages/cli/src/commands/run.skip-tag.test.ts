import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-skip-tag");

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
  "AUTOMETA_WORKERS",
];

// The skipped scenarios have a step that fails, so a run that started one would fail.
const ORDERS = `Feature: Orders

  @smoke
  Scenario: order a coffee
    Given a step that passes

  @smoke @skip
  Scenario: order a gift card
    Given a step that fails

  Scenario: order a tea
    Given a step that passes

  @skip
  Rule: Refunds

    Scenario: refund a coffee
      Given a step that fails
`;

const LOYALTY = `@skip
Feature: Loyalty

  Scenario: earn a stamp
    Given a step that fails
`;

/**
 * `@skip` skips by default (D-195), and a scenario the tag filter leaves out is not selected rather than skipped. The
 * project is written to a scratch folder and run in this process on the built-in runtime.
 */
describe("autometa run and test.skipTag", () => {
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
      printed.push(stripVTControlCharacters(String(line)));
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

  const scaffold = (test = "{}"): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { roots: { features: ["src/features"], steps: ["src/suite.ts"] }, test: ${test} },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Given("a step that passes", () => undefined);
root.Given("a step that fails", () => {
  throw new Error("this scenario should not have run");
});
`,
      "src/features/loyalty.feature": LOYALTY,
      "src/features/orders.feature": ORDERS,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const named = (summary: Awaited<ReturnType<typeof runFeatures>>): string[] =>
    summary.scenarios.map((scenario) => `${scenario.name}: ${scenario.status}${scenario.reason ? ` (${scenario.reason})` : ""}`).sort();

  const summaryLine = (): string => (printed.find((line) => line.startsWith("Environment:")) ?? "").replace(/Duration: .*$/u, "");

  const scenarioLines = (): string[] => printed.filter((line) => /Scenario: /u.test(line)).map((line) => line.trim().replace(/ \([\d.]+ m?s\)$/u, ""));

  it("skips a tagged scenario, rule and feature by default, and says so", async () => {
    scaffold();

    const summary = await runFeatures({ cwd: dir });

    expect(summary).toMatchObject({ success: true, total: 5, passed: 2, skipped: 3, notSelected: 0 });
    expect(scenarioLines()).toContain("○ Scenario: order a gift card (skipped: skip-tag)");
    expect(scenarioLines()).toContain("○ Scenario: refund a coffee (skipped: skip-tag)");
    expect(scenarioLines()).toContain("○ Scenario: earn a stamp (skipped: skip-tag)");
    expect(summaryLine()).toBe("Environment: default | Total: 5 | Passed: 2 | Skipped: 3 | ");
  }, 60_000);

  it("does not run them for --tags @skip, and counts the rest as not selected", async () => {
    scaffold();

    const summary = await runFeatures({ cwd: dir, tags: "@skip" });

    expect(summary).toMatchObject({ success: true, total: 3, passed: 0, skipped: 3, notSelected: 2 });
    expect(named(summary)).toEqual([
      "earn a stamp: skipped (skip-tag)",
      "order a gift card: skipped (skip-tag)",
      "refund a coffee: skipped (skip-tag)",
    ]);
    expect(summaryLine()).toBe("Environment: default | Total: 3 | Skipped: 3 | Not selected: 2 | ");
  }, 60_000);

  it("counts what the tag filter leaves out in one number, and lists none of it", async () => {
    scaffold();

    const summary = await runFeatures({ cwd: dir, tags: "@smoke" });

    expect(summary).toMatchObject({ success: true, total: 2, passed: 1, skipped: 1, notSelected: 3 });
    expect(scenarioLines()).toEqual(["✓ Scenario: order a coffee", "○ Scenario: order a gift card (skipped: skip-tag)"]);
    // A feature none of whose scenarios were selected gets no heading either.
    expect(printed.some((line) => line.includes("Feature: Loyalty"))).toBe(false);
    expect(summaryLine()).toBe("Environment: default | Total: 2 | Passed: 1 | Skipped: 1 | Not selected: 3 | ");
  }, 60_000);

  it("lists them with --verbose", async () => {
    scaffold();

    const summary = await runFeatures({ cwd: dir, tags: "@smoke", verbose: true });

    expect(summary).toMatchObject({ total: 2, notSelected: 3 });
    expect(scenarioLines()).toEqual(
      expect.arrayContaining([
        "○ Scenario: order a tea (not selected)",
        "○ Scenario: refund a coffee (not selected)",
        "○ Scenario: earn a stamp (not selected)",
      ])
    );
  }, 60_000);

  it("keeps them out of a dry run's list and count too", async () => {
    scaffold();

    const summary = await runFeatures({ cwd: dir, tags: "@smoke", dryRun: true });

    expect(summary).toMatchObject({ total: 2, pending: 1, skipped: 1, notSelected: 3 });
    expect(scenarioLines().some((line) => line.includes("order a tea"))).toBe(false);
  }, 60_000);

  it("counts the same with workers", async () => {
    scaffold();

    const summary = await runFeatures({ cwd: dir, tags: "@smoke", workers: 2 });

    expect(summary).toMatchObject({ success: true, total: 2, passed: 1, skipped: 1, notSelected: 3 });
    expect(scenarioLines().some((line) => line.includes("order a tea"))).toBe(false);
  }, 120_000);

  it("runs them when test.skipTag is empty", async () => {
    scaffold(`{ skipTag: "" }`);

    const summary = await runFeatures({ cwd: dir });

    expect(summary).toMatchObject({ success: false, total: 5, passed: 2, failed: 3, skipped: 0 });
  }, 60_000);

  it("skips the project's own tag instead", async () => {
    scaffold(`{ skipTag: "@smoke or @skip" }`);

    const summary = await runFeatures({ cwd: dir });

    expect(summary).toMatchObject({ total: 5, passed: 1, skipped: 4 });
  }, 60_000);

  it("writes both as skipped test cases in the Messages stream, each with its reason", async () => {
    scaffold();

    await runFeatures({ cwd: dir, tags: "@smoke", formats: ["messages"] });

    const envelopes = readFileSync(join(dir, "reports", "run.ndjson"), "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { testCaseFinished?: unknown; attachment?: { mediaType: string; body: string } });
    expect(envelopes.filter((envelope) => envelope.testCaseFinished !== undefined)).toHaveLength(5);
    const reasons = envelopes
      .filter((envelope) => envelope.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json")
      .map((envelope) => (JSON.parse(envelope.attachment?.body ?? "{}") as { reason?: string }).reason)
      .filter((reason) => reason !== undefined)
      .sort();
    expect(reasons).toEqual(["skip-tag", "tag-filter", "tag-filter", "tag-filter"]);
  }, 60_000);
});
