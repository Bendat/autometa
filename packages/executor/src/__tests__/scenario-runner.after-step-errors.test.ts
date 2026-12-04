import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScopeNode, ScenarioSummary, StepDefinition } from "@autometa/scopes";
import { describe, expect, it, vi } from "vitest";

import { runScenarioExecution } from "../scenario-runner";
import type { ScenarioRunContext } from "../scope-lifecycle";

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

function setup(
  steps: StepDefinition<unknown>[],
  invokeHooks: ScenarioRunContext<unknown>["invokeHooks"] = vi.fn(async () => undefined)
) {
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
    invokeHooks,
  };
  return { execution, context, markPassed, markFailed };
}


const failingAfterStepHook = () =>
  vi.fn(async (hooks: readonly unknown[]) => {
    if (hooks.length > 0) {
      throw new Error("after-step hook exploded");
    }
  });

describe("runScenarioExecution after-step hook errors", () => {
  it("reports both the handler's and the hook's error, handler first", async () => {
    const { execution, context } = setup(
      [
        stepDefinition("a", () => {
          throw new Error("handler failed");
        }),
      ],
      failingAfterStepHook() as never
    );
    (context as { afterStepHooks: unknown[] }).afterStepHooks.push({});

    const error = await runScenarioExecution(execution, context).then(
      () => undefined,
      (caught: Error) => caught
    );
    expect(error).toBeInstanceOf(Error);
    const message = error?.message ?? "";
    expect(message).toContain("handler failed");
    expect(message).toContain("after-step hook exploded");
    expect(message.indexOf("handler failed")).toBeLessThan(message.indexOf("after-step hook exploded"));
    // A reporter that prints `error.stack` (the CLI's) still shows both failures, over the handler's frames.
    const stack = ((error as Error & { cause?: Error }).cause as Error).stack ?? "";
    expect(stack.split("\n")[0]).toContain("handler failed");
    expect(stack).toContain("after-step hook exploded");
    expect(stack).toMatch(/\n\s+at /u);
    // The primary failure is the handler's: it is first in the combined cause.
    const combined = (error as Error & { cause?: Error }).cause as Error & { cause?: Error[] };
    expect(combined.cause?.map((entry) => entry.message)).toEqual([
      "handler failed",
      "after-step hook exploded",
    ]);
  });

  it("still reports the hook's error alone when the handler passed", async () => {
    const { execution, context } = setup(
      [stepDefinition("a", () => undefined)],
      failingAfterStepHook() as never
    );
    (context as { afterStepHooks: unknown[] }).afterStepHooks.push({});

    await expect(runScenarioExecution(execution, context)).rejects.toThrow("after-step hook exploded");
  });

  it("reports the handler's error unchanged when the hook passes", async () => {
    const { execution, context } = setup([
      stepDefinition("a", () => {
        throw new Error("handler failed");
      }),
    ]);
    await expect(runScenarioExecution(execution, context)).rejects.toThrow(/^handler failed$/);
  });
});
