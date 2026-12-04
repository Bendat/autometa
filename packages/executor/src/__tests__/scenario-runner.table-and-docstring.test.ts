import { parseGherkin, type SimpleScenario } from "@autometa/gherkin";
import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScopeNode, StepDefinition } from "@autometa/scopes";
import { describe, expect, it, vi } from "vitest";

import { runScenarioExecution } from "../scenario-runner";
import type { ScenarioRunContext } from "../scope-lifecycle";
import { createStepRuntime } from "../runtime/step-data";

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

function executionFor(
  source: string,
  handlers: ((world: unknown) => void)[]
): ScenarioExecution<unknown> {
  const feature = parseGherkin(source);
  const scenario = feature.elements[0] as SimpleScenario;
  const steps: StepDefinition<unknown>[] = handlers.map((handler, index) => ({
    id: `step-${index}`,
    keyword: "Given",
    expression: scenario.steps[index]?.text ?? "",
    handler,
    options: { tags: [], mode: "default" },
  }));
  const scenarioScope = scopeNode("scenario");
  const featureScope = scopeNode("feature");
  const featureNode: FeatureNode<unknown> = {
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
  };
  return {
    id: "scenario-1",
    type: "scenario",
    name: scenario.name,
    keyword: "Scenario",
    qualifiedName: scenario.name,
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    scope: scenarioScope,
    summary: {
      id: "summary-1",
      scenario: scenarioScope,
      feature: featureScope,
      ancestors: [],
      steps: [],
    },
    gherkin: {} as never,
    gherkinSteps: scenario.steps as never,
    steps,
    ancestors: [],
    result: { status: "pending" },
    markPassed: vi.fn(),
    markFailed: vi.fn(),
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
    rule: undefined,
    outline: undefined,
  } as unknown as ScenarioExecution<unknown>;
}

function contextFor(world: unknown): ScenarioRunContext<unknown> {
  return {
    world,
    parameterRegistry: undefined,
    beforeStepHooks: [],
    afterStepHooks: [],
    invokeHooks: vi.fn(async () => undefined),
  };
}

describe("a step with both a data table and a doc string", () => {
  const source = `
Feature: Both arguments
  Scenario: Table and doc string
    Given an order with a note
      | drink      | size |
      | Flat White | M    |
      """json
      { "note": "no sugar" }
      """
    And a step without arguments
`;

  it("exposes both through the runtime of the same step", async () => {
    const world: Record<string, unknown> = {};
    const seen: Record<string, unknown> = {};

    const execution = executionFor(source, [
      (current) => {
        const runtime = createStepRuntime(current);
        seen["table"] = runtime.requireDataTable().raw();
        seen["hashes"] = runtime.requireDataTable().hashes();
        seen["docstring"] = runtime.getDocstring();
        seen["mediaType"] = runtime.getDocstringMediaType();
      },
      (current) => {
        const runtime = createStepRuntime(current);
        seen["nextTable"] = runtime.getDataTable();
        seen["nextDocstring"] = runtime.getDocstring();
      },
    ]);

    await runScenarioExecution(execution, contextFor(world));

    expect(seen["table"]).toEqual([
      ["drink", "size"],
      ["Flat White", "M"],
    ]);
    expect(seen["hashes"]).toEqual([{ drink: "Flat White", size: "M" }]);
    expect(seen["docstring"]).toBe('{ "note": "no sugar" }');
    expect(seen["mediaType"]).toBe("json");
    // Neither argument leaks into the next step.
    expect(seen["nextTable"]).toBeUndefined();
    expect(seen["nextDocstring"]).toBeUndefined();
  });

  it("keeps the table readable after the doc string is consumed, and the reverse", async () => {
    const seen: Record<string, unknown> = {};

    const execution = executionFor(source, [
      (current) => {
        const runtime = createStepRuntime(current);
        seen["consumed"] = runtime.consumeDocstring();
        seen["tableAfterDocstring"] = runtime.getDataTable()?.raw();
        runtime.consumeTable("horizontal");
        seen["docstringAfterTable"] = runtime.getDocstring();
      },
      () => undefined,
    ]);

    await runScenarioExecution(execution, contextFor({}));

    expect(seen["consumed"]).toBe('{ "note": "no sugar" }');
    expect(seen["tableAfterDocstring"]).toEqual([
      ["drink", "size"],
      ["Flat White", "M"],
    ]);
    // consumeDocstring() already cleared the doc string, so only the table was left to consume.
    expect(seen["docstringAfterTable"]).toBeUndefined();
  });
});
