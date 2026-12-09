import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-messages");

interface Reference {
  readonly uri?: string;
  readonly location?: { readonly line: number };
}
interface Envelope {
  readonly stepDefinition?: { readonly id: string; readonly pattern: { readonly source: string }; readonly sourceReference: Reference };
  readonly hook?: { readonly id: string; readonly type: string; readonly sourceReference: Reference };
  readonly testCase?: {
    readonly testSteps: readonly { readonly pickleStepId?: string; readonly hookId?: string; readonly stepDefinitionIds?: readonly string[] }[];
  };
  readonly testRunHookStarted?: { readonly hookId: string };
}

/**
 * The Cucumber Messages `--format messages` writes for a suite-tree project. A tree registers no builder
 * environments, so the stream's definitions come from the plan the project builds for each feature: every
 * step and hook is listed once, under the id the executor reports, and points at the line it is written on.
 */
describe("--format messages on a suite-tree project", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    saved["AUTOMETA_CACHE_DIR"] = process.env["AUTOMETA_CACHE_DIR"];
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env["AUTOMETA_CACHE_DIR"] = join(dir, ".cache");
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation(() => undefined);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (saved["AUTOMETA_CACHE_DIR"] === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = saved["AUTOMETA_CACHE_DIR"];
    }
  });

  const scaffold = (files: Record<string, string>): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: { stepScoping: "scoped", hoistedFeatures: { scope: "tag", strict: true }, groups: { shop: { root: "src/groups/shop", modules: [] } } },
  },
});
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const run = async (): Promise<Envelope[]> => {
    const file = join(dir, "reports", "run.ndjson");
    await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${file}`] });
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);
  };

  // Line numbers matter: the tests check each reference points at the line the definition is written on.
  const SUITE = `import { defineSuite } from "@autometa/core";

export const root = defineSuite({});
root.Given("the till is open", () => undefined);
root.Before(() => undefined);
root.After(() => undefined);
root.BeforeRun(() => undefined);
root.Given("the till holds {int} coins", () => undefined);
`;
  const GROUP = `import { root } from "../../suite";

export const shop = root.group("shop", {});
shop.Given("the shop sells tea", () => undefined);
shop.Before(() => undefined);
`;
  const features = {
    "src/features/till.feature": `Feature: Till
  Scenario: open
    Given the till is open

  Scenario: coins
    Given the till is open
    And the till holds 3 coins
`,
    "src/groups/shop/tea.feature": `Feature: Tea
  Scenario: sells
    Given the shop sells tea
`,
  };

  it("points each step definition and hook at the line of the user's file, relative to the project, with no absolute path", async () => {
    scaffold({ "src/suite.ts": SUITE, "src/groups/shop/node.ts": GROUP, ...features });

    const envelopes = await run();

    const steps = envelopes.flatMap((e) => (e.stepDefinition ? [e.stepDefinition] : []));
    const where = (patternSource: string) => steps.find((s) => s.pattern.source === patternSource)?.sourceReference;
    expect(where("the till is open")).toEqual({ uri: "src/suite.ts", location: { line: 4 } });
    expect(where("the till holds {int} coins")).toEqual({ uri: "src/suite.ts", location: { line: 8 } });
    expect(where("the shop sells tea")).toEqual({ uri: "src/groups/shop/node.ts", location: { line: 4 } });

    const hooks = envelopes.flatMap((e) => (e.hook ? [e.hook] : []));
    const hookAt = (uri: string, line: number) => hooks.filter((h) => h.sourceReference.uri === uri && h.sourceReference.location?.line === line);
    expect(hookAt("src/suite.ts", 5).map((h) => h.type)).toEqual(["BEFORE_TEST_CASE"]);
    expect(hookAt("src/suite.ts", 6).map((h) => h.type)).toEqual(["AFTER_TEST_CASE"]);
    expect(hookAt("src/suite.ts", 7).map((h) => h.type)).toEqual(["BEFORE_TEST_RUN"]);
    expect(hookAt("src/groups/shop/node.ts", 5).map((h) => h.type)).toEqual(["BEFORE_TEST_CASE"]);

    for (const { sourceReference } of [...steps, ...hooks]) {
      expect(sourceReference.uri).toMatch(/^src\/[\w./-]+\.ts$/u);
    }
    expect(JSON.stringify(envelopes)).not.toContain(workRoot);
  }, 60_000);

  it("lists each definition and hook once, though every feature builds its own environment", async () => {
    scaffold({ "src/suite.ts": SUITE, "src/groups/shop/node.ts": GROUP, ...features });

    const envelopes = await run();

    const steps = envelopes.flatMap((e) => (e.stepDefinition ? [e.stepDefinition] : []));
    expect(steps.map((s) => s.pattern.source).sort()).toEqual(["the shop sells tea", "the till holds {int} coins", "the till is open"]);
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    const hooks = envelopes.flatMap((e) => (e.hook ? [e.hook] : []));
    expect(hooks).toHaveLength(4);
    expect(new Set(hooks.map((h) => h.id)).size).toBe(hooks.length);
    // Hooks the executor registers for itself (it ends a scenario's cleanups) are the project's none: no empty reference is written.
    expect(hooks.filter((h) => h.sourceReference.uri === undefined)).toEqual([]);
  }, 60_000);

  it("names every step and hook a test case runs by an id the catalogue lists", async () => {
    scaffold({ "src/suite.ts": SUITE, "src/groups/shop/node.ts": GROUP, ...features });

    const envelopes = await run();

    const stepIds = new Set(envelopes.flatMap((e) => (e.stepDefinition ? [e.stepDefinition.id] : [])));
    const hookIds = new Set(envelopes.flatMap((e) => (e.hook ? [e.hook.id] : [])));
    const testSteps = envelopes.flatMap((e) => e.testCase?.testSteps ?? []);
    const stepsRun = testSteps.filter((step) => step.pickleStepId !== undefined);
    const hooksRun = testSteps.filter((step) => step.hookId !== undefined);
    expect(stepsRun).toHaveLength(4);
    for (const step of stepsRun) {
      expect(step.stepDefinitionIds, "a step that ran names its definition").toHaveLength(1);
      expect(step.stepDefinitionIds?.every((id) => stepIds.has(id))).toBe(true);
    }
    expect(hooksRun.length).toBeGreaterThan(0);
    for (const step of hooksRun) {
      expect(hookIds.has(step.hookId as string), `hook ${step.hookId}`).toBe(true);
    }
    for (const e of envelopes) {
      if (e.testRunHookStarted) {
        expect(hookIds.has(e.testRunHookStarted.hookId), `run hook ${e.testRunHookStarted.hookId}`).toBe(true);
      }
    }
  }, 60_000);
});
