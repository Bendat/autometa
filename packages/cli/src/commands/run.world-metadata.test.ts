import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

/* eslint-disable @typescript-eslint/no-explicit-any */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-world-metadata");

const SEEN_KEY = "__autometaWorldMetadataSeen";

/**
 * What a suite-tree project's hooks and steps are told about where they are and how things went, on a real run:
 * `feature`, `scenario.example`, a step's `keyword` and `line`, the status and error of a step in `AfterStep` and of a
 * scenario in `After`. The project is written to a scratch folder and run in this process; its hooks record what
 * they read into a list this test then reads.
 */
describe("the world's metadata and outcomes on a suite-tree project", () => {
  let dir = "";
  let counter = 0;
  let seen: Record<string, any>[] = [];
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });
  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env["AUTOMETA_CACHE_DIR"] = join(dir, ".cache");
    seen = [];
    (globalThis as Record<string, unknown>)[SEEN_KEY] = seen;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>)[SEEN_KEY];
    if (savedCache === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = savedCache;
    }
  });

  const scaffold = (files: Record<string, string>): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

const seen = (globalThis as Record<string, any>)["${SEEN_KEY}"] as Record<string, unknown>[];
const message = (error: unknown): unknown => (error instanceof Error ? error.message : error);

export const root = defineSuite({});

root.BeforeFeature(({ feature }) => {
  seen.push({ hook: "BeforeFeature", feature: { ...feature } });
});
root.Before(({ feature, scenario }) => {
  seen.push({ hook: "Before", feature: feature.uri, scenario: { ...scenario } });
  if (scenario.name === "the warm-up fails") {
    throw new Error("warm-up failed");
  }
});
root.BeforeStep(({ step }) => {
  seen.push({ hook: "BeforeStep", step: { ...step } });
});
root.AfterStep(({ scenario, step }) => {
  seen.push({ hook: "AfterStep", scenario: scenario.name, step: { ...step, error: message((step as { error?: unknown }).error) } });
});
// After hooks run from the highest order down. The first one to run, for "an After hook throws", fails: the one after it must see the same outcome.
root.After({ order: 2 }, ({ scenario }) => {
  seen.push({ hook: "After", which: "first", scenario: { ...scenario, error: message((scenario as { error?: unknown }).error) } });
  if (scenario.name === "an After hook throws") {
    throw new Error("clean-up failed");
  }
});
root.After({ order: 1 }, ({ scenario }) => {
  seen.push({ hook: "After", which: "second", scenario: { ...scenario, error: message((scenario as { error?: unknown }).error) } });
});

// Each is a Given, a When and a Then, so a feature can use the word it likes.
for (const keyword of [root.Given, root.When, root.Then]) {
  keyword("a step that passes", () => undefined);
  keyword("a step that fails", () => {
    throw new Error("the apples ran out");
  });
  keyword("a step that skips itself", ({ skip }) => {
    skip("not today");
  });
  keyword("a step with {int} shots", (_shots, { step }) => {
    seen.push({ hook: "step", step: { ...step } });
  });
  keyword("a step that reads its place", ({ feature, scenario, step }) => {
    seen.push({ hook: "step", feature: { ...feature }, scenario: { ...scenario }, step: { ...step } });
  });
}
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const hook = (name: string, scenario?: string): Record<string, any>[] =>
    seen.filter((entry) => entry["hook"] === name && (scenario === undefined || entry["scenario"] === scenario || entry["scenario"]?.name === scenario));

  it("tells a hook or a step the feature: its name, its own tags and its uri from the project root", async () => {
    scaffold({
      "src/features/shop/orders.feature": `@shop @slow
Feature: Orders
  @first
  Scenario: reads its place
    Given a step that reads its place
`,
    });
    await runFeatures({ cwd: dir, mode: "standalone" });
    const expected = { name: "Orders", tags: ["@shop", "@slow"], uri: "src/features/shop/orders.feature" };
    expect(hook("BeforeFeature")[0]?.["feature"]).toEqual(expected);
    expect(hook("step")[0]?.["feature"]).toEqual(expected);
    expect(hook("Before")[0]?.["feature"]).toBe("src/features/shop/orders.feature");
  }, 60_000);

  it("tells an outline's scenarios their row: index from 0 and the cells by header; a plain scenario has none", async () => {
    scaffold({
      "src/features/sizes.feature": `Feature: Sizes
  Scenario: plain
    Given a step with 9 shots

  Scenario Outline: sizes
    Given a step with <shots> shots

    Examples:
      | size  | shots |
      | small | 1     |
      | large | 3     |

    Examples: more
      | size | shots |
      | huge | 5     |
`,
    });
    await runFeatures({ cwd: dir, mode: "standalone" });
    const rows = hook("Before").map((entry) => [entry["scenario"].name, entry["scenario"].example]);
    expect(rows).toEqual([
      ["plain", undefined],
      ["sizes", { index: 0, values: { size: "small", shots: "1" } }],
      ["sizes", { index: 1, values: { size: "large", shots: "3" } }],
      // The index counts from 0 in each Examples table.
      ["sizes", { index: 0, values: { size: "huge", shots: "5" } }],
    ]);
    const steps = hook("step").map((entry) => entry["step"].text);
    expect(steps).toEqual(["a step with 9 shots", "a step with 1 shots", "a step with 3 shots", "a step with 5 shots"]);
  }, 60_000);

  it("tells a step its keyword as written and its line, for a plain scenario, a background and an outline row", async () => {
    scaffold({
      "src/features/words.feature": `Feature: Words
  Background:
    Given a step that passes

  Scenario: plain
    Given a step that passes
    And a step that passes
    But a step that passes
    * a step that passes

  Scenario Outline: outlined
    Given a step with <n> shots
    And a step that passes

    Examples:
      | n |
      | 1 |
`,
    });
    await runFeatures({ cwd: dir, mode: "standalone" });
    const plain = hook("AfterStep", "plain").map((entry) => [entry["step"].keyword, entry["step"].line]);
    expect(plain).toEqual([["Given", 3], ["Given", 6], ["And", 7], ["But", 8], ["*", 9]]);
    const outlined = hook("AfterStep", "outlined").map((entry) => [entry["step"].keyword, entry["step"].line, entry["step"].text]);
    // The line of an outline row's step is the step's line in the outline.
    expect(outlined).toEqual([["Given", 3, "a step that passes"], ["Given", 12, "a step with 1 shots"], ["And", 13, "a step that passes"]]);
    // BeforeStep is told the same, and the step itself.
    expect(hook("BeforeStep").slice(0, 3).map((entry) => [entry["step"].keyword, entry["step"].line])).toEqual([["Given", 3], ["Given", 6], ["And", 7]]);
  }, 60_000);

  it("runs AfterStep after a failed step, with its status and what it threw; a step that never starts has no hook", async () => {
    scaffold({
      "src/features/failing.feature": `Feature: Failing
  Scenario: fails in the middle
    Given a step that passes
    When a step that fails
    Then a step that passes
`,
    });
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.failed).toBe(1);
    const steps = hook("AfterStep", "fails in the middle").map((entry) => entry["step"]);
    expect(steps.map((step) => [step.keyword, step.status])).toEqual([["Given", "passed"], ["When", "failed"]]);
    expect(steps[0]?.error).toBeUndefined();
    expect(steps[1]?.error).toBe("the apples ran out");
  }, 60_000);

  it("tells AfterStep a step that called skip is pending", async () => {
    scaffold({
      "src/features/skipping.feature": `Feature: Skipping
  Scenario: skips itself
    Given a step that skips itself
`,
    });
    await runFeatures({ cwd: dir, mode: "standalone" });
    expect(hook("AfterStep").map((entry) => entry["step"].status)).toEqual(["pending"]);
    expect(hook("After", "skips itself").map((entry) => entry["scenario"].status)).toEqual(["pending", "pending"]);
  }, 60_000);

  it("tells After how the scenario went: passed, failed by a step, failed by a Before hook, or pending", async () => {
    scaffold({
      "src/features/outcomes.feature": `Feature: Outcomes
  Scenario: passes
    Given a step that passes

  Scenario: a step fails
    Given a step that fails

  Scenario: the warm-up fails
    Given a step that passes
`,
    });
    await runFeatures({ cwd: dir, mode: "standalone" });
    const first = (name: string) => hook("After", name).find((entry) => entry["which"] === "first")?.["scenario"];
    expect(first("passes")).toMatchObject({ status: "passed" });
    expect(first("passes").error).toBeUndefined();
    expect(first("a step fails")).toMatchObject({ status: "failed", error: "the apples ran out" });
    expect(first("the warm-up fails")).toMatchObject({ status: "failed", error: "warm-up failed" });
    // The warm-up failed before any step started.
    expect(hook("AfterStep", "the warm-up fails")).toEqual([]);
  }, 60_000);

  it("gives every After hook the same outcome, though an earlier one threw", async () => {
    scaffold({
      "src/features/throwing.feature": `Feature: Throwing
  Scenario: an After hook throws
    Given a step that passes
`,
    });
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    // The scenario fails with the hook's error, but the second After hook saw the scenario as it was.
    expect(summary.failed).toBe(1);
    const afters = hook("After", "an After hook throws");
    expect(afters.map((entry) => [entry["which"], entry["scenario"].status])).toEqual([["first", "passed"], ["second", "passed"]]);
  }, 60_000);

  it("does not tell Before, BeforeStep or a step how things went", async () => {
    scaffold({
      "src/features/early.feature": `Feature: Early
  Scenario: reads its place
    Given a step that reads its place
`,
    });
    await runFeatures({ cwd: dir, mode: "standalone" });
    for (const entry of [...hook("Before"), ...hook("BeforeStep"), ...hook("step")]) {
      const info = entry["scenario"] ?? entry["step"];
      expect(info, entry["hook"]).not.toHaveProperty("status");
    }
    expect(hook("step")[0]?.["step"]).not.toHaveProperty("status");
    expect(hook("step")[0]?.["scenario"]).not.toHaveProperty("status");
  }, 60_000);
});
