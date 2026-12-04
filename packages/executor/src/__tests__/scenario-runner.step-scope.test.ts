import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScopeNode, ScenarioSummary, StepDefinition } from "@autometa/scopes";
import { describe, expect, it, vi } from "vitest";

import { runScenarioExecution } from "../scenario-runner";
import type { ScenarioRunContext } from "../scope-lifecycle";
import { tryGetStepScope } from "../step-scope";

function scopeNode(kind: ScopeNode<unknown>["kind"]): ScopeNode<unknown> {
  return {
    id: `${kind}-id`,
    kind,
    name: kind,
    mode: "default",
    tags: [],
    pending: false,
    steps: [],
    hooks: [],
    children: [],
  };
}

function stepDefinition(
  id: string,
  handler: (world: unknown) => unknown
): StepDefinition<unknown> {
  return { id, keyword: "Then", expression: "", handler, options: { tags: [], mode: "default" } };
}

function setup(steps: StepDefinition<unknown>[]) {
  const scenarioScope = scopeNode("scenario");
  const featureScope = scopeNode("feature");
  const featureNode = {
    type: "feature",
    name: "Feature",
    keyword: "Feature",
    feature: {} as never,
    scope: featureScope,
    scenarios: [],
    scenarioOutlines: [],
    rules: [],
    background: undefined,
    listExecutables: () => [],
  } as unknown as FeatureNode<unknown>;
  const summary: ScenarioSummary<unknown> = {
    id: "summary",
    scenario: scenarioScope,
    feature: featureScope,
    ancestors: [],
    steps: [],
  };
  const markPassed = vi.fn();
  const markFailed = vi.fn();
  const execution = {
    id: "scenario",
    type: "scenario",
    name: "Scenario",
    keyword: "Scenario",
    qualifiedName: "Feature Scenario",
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    scope: scenarioScope,
    summary,
    gherkin: {} as never,
    gherkinSteps: steps.map(() => ({ text: "", keyword: "" })) as never,
    steps,
    ancestors: [],
    result: { status: "pending" },
    markPassed,
    markFailed,
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
    rule: undefined,
    outline: undefined,
  } as unknown as ScenarioExecution<unknown>;
  const context: ScenarioRunContext<unknown> = {
    world: {},
    parameterRegistry: undefined,
    beforeStepHooks: [],
    afterStepHooks: [],
    invokeHooks: vi.fn(async () => undefined),
  };
  return { execution, context, markPassed, markFailed };
}

describe("runScenarioExecution step scope", () => {
  it("gives each step handler a step scope, and a fresh one per step", async () => {
    const seen: unknown[] = [];
    const { execution, context } = setup([
      stepDefinition("a", () => {
        seen.push(tryGetStepScope());
      }),
      stepDefinition("b", async () => {
        await Promise.resolve();
        seen.push(tryGetStepScope());
      }),
    ]);

    await runScenarioExecution(execution, context);

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBeDefined();
    expect(seen[1]).toBeDefined();
    expect(seen[0]).not.toBe(seen[1]);
    expect(tryGetStepScope()).toBeUndefined();
  });

  it("fails the step when a finalizer registered during it returns an error, and skips later steps", async () => {
    const reported = new Error("collected during the step");
    const later = vi.fn();
    const { execution, context, markPassed, markFailed } = setup([
      stepDefinition("collects", () => {
        tryGetStepScope()?.onStepEnd(() => reported);
      }),
      stepDefinition("later", later),
    ]);

    let thrown: unknown;
    await runScenarioExecution(execution, context).catch((error: unknown) => {
      thrown = error;
    });

    expect((thrown as { cause?: unknown }).cause).toBe(reported);
    expect(markFailed).toHaveBeenCalledTimes(1);
    expect(markPassed).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
  });

  it("hands the handler's own error to finalizers and still reports a failing step", async () => {
    const own = new Error("own failure");
    const finalizer = vi.fn();
    const { execution, context, markFailed } = setup([
      stepDefinition("throws", () => {
        tryGetStepScope()?.onStepEnd(finalizer);
        throw own;
      }),
    ]);

    let thrown: unknown;
    await runScenarioExecution(execution, context).catch((error: unknown) => {
      thrown = error;
    });

    expect(finalizer).toHaveBeenCalledWith({ threw: true, error: own });
    expect((thrown as { cause?: unknown }).cause).toBe(own);
    expect(markFailed).toHaveBeenCalledTimes(1);
  });

  it("leaves a passing step alone when its finalizers find nothing to report", async () => {
    const finalizer = vi.fn();
    const { execution, context, markPassed } = setup([
      stepDefinition("fine", () => {
        tryGetStepScope()?.onStepEnd(finalizer);
      }),
    ]);

    await runScenarioExecution(execution, context);

    expect(finalizer).toHaveBeenCalledWith({ threw: false });
    expect(markPassed).toHaveBeenCalledTimes(1);
  });

  it("runs step-end finalizers when a step times out, which stops its polls", async () => {
    const poll = new AbortController();
    const finalizer = vi.fn(() => {
      poll.abort();
    });
    const { execution, context, markFailed } = setup([
      {
        ...stepDefinition("hangs", () => {
          tryGetStepScope()?.onStepEnd(finalizer);
          return new Promise<void>(() => undefined);
        }),
        options: { tags: [], mode: "default", timeout: "20ms" },
      },
    ]);

    let thrown: unknown;
    await runScenarioExecution(execution, context).catch((error: unknown) => {
      thrown = error;
    });

    expect(finalizer).toHaveBeenCalledWith(
      expect.objectContaining({ threw: true, error: expect.objectContaining({ name: "ExecutionTimeoutError" }) })
    );
    expect(poll.signal.aborted).toBe(true);
    expect((thrown as Error).message).toMatch(/timed out after 20ms/);
    expect(markFailed).toHaveBeenCalledTimes(1);
  });
});
