import type { ExecutorConfig } from "@autometa/config";
import type {
  FeatureNode,
  ScenarioExecution,
  ScenarioNode,
  StepResolutionIssue,
  TestPlan,
} from "@autometa/test-builder";
import type {
  ScopeExecutionAdapter,
  ScopeNode,
  ScenarioSummary,
  ScopePlan,
} from "@autometa/scopes";
import { afterEach, describe, expect, it, vi } from "vitest";

import { registerFeaturePlan } from "../execute-plan";
import {
  DRY_RUN_ENV_VAR,
  DryRunStepResolutionError,
  formatStepResolutionIssues,
  isDryRunEnabled,
} from "../dry-run";
import type { ExecutorRuntime } from "../types";

function scope(kind: ScopeNode<unknown>["kind"], name = kind): ScopeNode<unknown> {
  return {
    id: `${kind}-${name}`,
    kind,
    name,
    mode: "default",
    tags: [],
    pending: false,
    steps: [],
    hooks: [],
    children: [],
  } as unknown as ScopeNode<unknown>;
}

interface Harness {
  readonly plan: TestPlan<unknown>;
  readonly adapter: ScopeExecutionAdapter<unknown>;
  readonly runtime: ExecutorRuntime;
  readonly createWorld: ReturnType<typeof vi.fn>;
  readonly stepHandler: ReturnType<typeof vi.fn>;
  readonly tests: Map<string, () => Promise<void> | void>;
  readonly beforeAll: ReturnType<typeof vi.fn>;
  readonly analyzeSteps: ReturnType<typeof vi.fn>;
}

function createHarness(issues: readonly StepResolutionIssue[], tags: string[] = []): Harness {
  const featureScope = scope("feature", "Dry feature");
  const scenarioScope = scope("scenario", "Dry scenario");
  const root = scope("root");
  const summary = {
    id: "summary-1",
    scenario: scenarioScope,
    feature: featureScope,
    ancestors: [],
    steps: [],
  } as unknown as ScenarioSummary<unknown>;

  const featureNode = {
    type: "feature",
    name: "Dry feature",
    keyword: "Feature",
    feature: { uri: "features/dry.feature", tags: [], language: "en" },
    scope: featureScope,
    scenarios: [],
    scenarioOutlines: [],
    rules: [],
    listExecutables: () => [],
  } as unknown as FeatureNode<unknown>;

  const stepHandler = vi.fn();
  const analyzeSteps = vi.fn(() => issues);
  const execution = {
    id: "scenario-1",
    type: "scenario",
    name: "Dry scenario",
    keyword: "Scenario",
    qualifiedName: "Dry feature Dry scenario",
    tags,
    mode: "default",
    pending: false,
    feature: featureNode,
    scope: scenarioScope,
    summary,
    gherkin: { id: "g1" },
    // A scenario with no steps is skipped before it is dry-run (D-117), so this one has a step.
    gherkinSteps: [{ id: "s1", keyword: "Given ", text: "x", location: { line: 3, column: 5 } }] as never,
    steps: [{ id: "step-1", keyword: "Given", expression: "x", handler: stepHandler, options: {} }],
    ancestors: [],
    result: { status: "pending" },
    analyzeSteps,
    markPassed: vi.fn(),
    markFailed: vi.fn(),
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
  } as unknown as ScenarioExecution<unknown>;
  (featureNode as { scenarios: unknown[] }).scenarios = [execution as unknown as ScenarioNode<unknown>];

  const plan: TestPlan<unknown> = {
    feature: featureNode,
    listExecutables: () => [execution],
    listFailed: () => [],
    findById: () => execution,
    findByQualifiedName: () => execution,
  };

  const scopePlan: ScopePlan<unknown> = {
    root,
    stepsById: new Map(),
    hooksById: new Map(),
    scopesById: new Map([[featureScope.id, featureScope]]),
  };
  const createWorld = vi.fn(async () => ({}));
  const adapter = {
    plan: scopePlan,
    features: [featureScope],
    createWorld,
    getScope: vi.fn(() => undefined),
    getSteps: vi.fn(() => []),
    getHooks: vi.fn(() => []),
    getAncestors: vi.fn(() => []),
    listScenarios: () => [],
    getParameterRegistry: () => undefined,
  } as unknown as ScopeExecutionAdapter<unknown>;

  const tests = new Map<string, () => Promise<void> | void>();
  const beforeAll = vi.fn();
  const testFn = Object.assign(
    vi.fn((title: string, fn: () => Promise<void> | void) => {
      tests.set(title, fn);
    }),
    { skip: vi.fn(), only: vi.fn() }
  );
  const runtime = {
    suite: Object.assign((_title: string, handler: () => void) => handler(), {
      skip: vi.fn(),
      only: vi.fn(),
    }),
    test: testFn,
    beforeAll,
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: vi.fn(),
  } as unknown as ExecutorRuntime;

  return { plan, adapter, runtime, createWorld, stepHandler, tests, beforeAll, analyzeSteps };
}

const undefinedIssue: StepResolutionIssue = {
  kind: "undefined",
  index: 0,
  keyword: "Given",
  text: "user cliks login",
  line: 7,
  column: 5,
  message: "No step definition matched",
  suggestions: { sameType: ["Given user clicks login"], differentType: ["When user clicks logout"] },
  candidates: [],
};

const ambiguousIssue: StepResolutionIssue = {
  kind: "ambiguous",
  index: 1,
  keyword: "When",
  text: "I add 2 items",
  line: 8,
  message: "Ambiguous",
  suggestions: { sameType: [], differentType: [] },
  candidates: ["When I add {int} items (steps/a.ts:3)", "When I add {float} items (steps/b.ts:9)"],
};

describe("dry run", () => {
  const config = { test: {} } as ExecutorConfig;

  afterEach(() => {
    delete process.env[DRY_RUN_ENV_VAR];
  });

  it("does not invoke hooks, worlds, events or step handlers when steps resolve", async () => {
    const harness = createHarness([]);
    registerFeaturePlan({ plan: harness.plan, adapter: harness.adapter, runtime: harness.runtime, config, dryRun: true });

    const body = harness.tests.get("Dry scenario");
    expect(body).toBeTypeOf("function");
    await expect(body?.()).resolves.toBeUndefined();

    expect(harness.analyzeSteps).toHaveBeenCalledTimes(1);
    expect(harness.stepHandler).not.toHaveBeenCalled();
    expect(harness.createWorld).not.toHaveBeenCalled();
    // No feature level lifecycle hooks (events/persistent scopes) are registered either.
    expect(harness.beforeAll).not.toHaveBeenCalled();
  });

  it("fails the scenario with file:line diagnostics and suggestions for undefined and ambiguous steps", async () => {
    const harness = createHarness([undefinedIssue, ambiguousIssue]);
    registerFeaturePlan({ plan: harness.plan, adapter: harness.adapter, runtime: harness.runtime, config, dryRun: true });

    const body = harness.tests.get("Dry scenario");
    const error = await Promise.resolve(body?.()).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(DryRunStepResolutionError);
    const message = (error as Error).message;
    expect(message).toContain("Undefined step at features/dry.feature:7:5");
    expect(message).toContain("Given user cliks login");
    expect(message).toContain("Did you mean:");
    expect(message).toContain("- Given user clicks login");
    expect(message).toContain("Close matches with a different step type:");
    expect(message).toContain("Ambiguous step at features/dry.feature:8");
    expect(message).toContain("- When I add {float} items (steps/b.ts:9)");
    expect(harness.stepHandler).not.toHaveBeenCalled();
    expect(harness.createWorld).not.toHaveBeenCalled();
  });

  it("is enabled by the AUTOMETA_DRY_RUN environment variable", async () => {
    process.env[DRY_RUN_ENV_VAR] = "1";
    const harness = createHarness([undefinedIssue]);
    registerFeaturePlan({ plan: harness.plan, adapter: harness.adapter, runtime: harness.runtime, config });

    const body = harness.tests.get("Dry scenario");
    await expect(Promise.resolve(body?.())).rejects.toBeInstanceOf(DryRunStepResolutionError);
  });

  it("respects the tag filter and never analyzes filtered scenarios", () => {
    const harness = createHarness([undefinedIssue], ["@slow"]);
    registerFeaturePlan({
      plan: harness.plan,
      adapter: harness.adapter,
      runtime: harness.runtime,
      config: { test: { tagFilter: "not @slow" } } as ExecutorConfig,
      dryRun: true,
    });

    expect(harness.tests.size).toBe(0);
    expect(harness.runtime.test.skip).toHaveBeenCalledTimes(1);
    expect(harness.analyzeSteps).not.toHaveBeenCalled();
  });

  it("isDryRunEnabled understands falsy values", () => {
    expect(isDryRunEnabled({})).toBe(false);
    expect(isDryRunEnabled({ [DRY_RUN_ENV_VAR]: "0" })).toBe(false);
    expect(isDryRunEnabled({ [DRY_RUN_ENV_VAR]: "false" })).toBe(false);
    expect(isDryRunEnabled({ [DRY_RUN_ENV_VAR]: "" })).toBe(false);
    expect(isDryRunEnabled({ [DRY_RUN_ENV_VAR]: "1" })).toBe(true);
    expect(isDryRunEnabled({ [DRY_RUN_ENV_VAR]: "true" })).toBe(true);
  });

  it("formatStepResolutionIssues falls back when the feature uri is unknown", () => {
    const text = formatStepResolutionIssues(undefined, [{ ...undefinedIssue, line: undefined, column: undefined }]);
    expect(text).toContain("Undefined step at <unknown feature>");
  });
});

describe("formatStepResolutionIssues weak matches", () => {
  it("labels a below-threshold suggestion as a weak match", () => {
    const text = formatStepResolutionIssues("features/dry.feature", [
      {
        kind: "undefined",
        index: 0,
        keyword: "Given",
        text: "the warehouse has run out of stock",
        line: 4,
        column: 5,
        message: "",
        suggestions: {
          sameType: ["Given the inventory of {string} is {int}"],
          differentType: [],
          weakMatch: true,
        },
        candidates: [],
      },
    ]);

    expect(text).toBe(
      [
        "Undefined step at features/dry.feature:4:5",
        "  Given the warehouse has run out of stock",
        "  Closest step (weak match):",
        "    - Given the inventory of {string} is {int}",
      ].join("\n")
    );
  });
});
