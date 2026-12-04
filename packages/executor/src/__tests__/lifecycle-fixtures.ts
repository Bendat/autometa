import { vi } from "vitest";

import { createExecutionAdapter, type ScopesDsl, type ScenarioSummary } from "@autometa/scopes";
import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";

import { ScopeLifecycle } from "../scope-lifecycle";

function createFeatureNode(feature: ScenarioSummary<unknown>["feature"]): FeatureNode<unknown> {
  return {
    type: "feature",
    name: feature.name,
    keyword: "Feature",
    feature: { language: "en" } as never,
    scope: feature,
    scenarios: [],
    scenarioOutlines: [],
    rules: [],
    background: undefined,
    listExecutables: () => [],
  } as unknown as FeatureNode<unknown>;
}

export function createExecution(
  summary: ScenarioSummary<unknown>,
  tags: readonly string[] = [],
  gherkinSteps: readonly unknown[] = []
): ScenarioExecution<unknown> {
  const featureNode = createFeatureNode(summary.feature);
  return {
    id: `scenario-${summary.scenario.id}`,
    type: "scenario",
    name: summary.scenario.name,
    keyword: "Scenario",
    qualifiedName: `${featureNode.name} ${summary.scenario.name}`,
    tags,
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    rule: summary.rule ? ({ scope: summary.rule } as never) : undefined,
    outline: undefined,
    scope: summary.scenario,
    summary,
    gherkin: {} as never,
    gherkinSteps,
    steps: summary.steps,
    ancestors: summary.ancestors,
    result: { status: "pending" },
    markPassed: vi.fn(),
    markFailed: vi.fn(),
    markSkipped: vi.fn(),
    markPending: vi.fn(),
    reset: vi.fn(),
  } as unknown as ScenarioExecution<unknown>;
}

/**
 * Builds a lifecycle for the first scenario registered on `scopes` and runs it
 * with the given effective tags. Rejects with whatever `runScenario` throws.
 */
export async function runFirstScenario(
  scopes: ScopesDsl<unknown>,
  tags: readonly string[] = [],
  runner: Parameters<ScopeLifecycle<unknown>["runScenario"]>[2] = async () => undefined
): Promise<void> {
  const adapter = createExecutionAdapter(scopes.plan(), {
    worldFactory: async () => ({}),
  });
  const lifecycle = new ScopeLifecycle(adapter);
  const summary = adapter.listScenarios()[0];
  if (!summary) {
    throw new Error("Expected at least one scenario");
  }
  const execution = createExecution(summary, tags);
  const hooks = lifecycle.collectScenarioHooks(execution);
  await lifecycle.runScenario(execution, hooks, runner);
}
