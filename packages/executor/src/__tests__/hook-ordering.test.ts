import { describe, expect, it, vi } from "vitest";

import { resetEventBus } from "@autometa/events";
import { createExecutionAdapter, createScopes, type HookContext, type ScenarioSummary } from "@autometa/scopes";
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
  };
}

function createExecution(summary: ScenarioSummary<unknown>): ScenarioExecution<unknown> {
  const featureNode = createFeatureNode(summary.feature);
  return {
    id: `scenario-${summary.scenario.id}`,
    type: "scenario",
    name: summary.scenario.name,
    keyword: "Scenario",
    qualifiedName: `${featureNode.name} ${summary.scenario.name}`,
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    rule: summary.rule ? ({ scope: summary.rule } as never) : undefined,
    outline: undefined,
    scope: summary.scenario,
    summary,
    gherkin: {} as never,
    gherkinSteps: [],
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

describe("hook ordering", () => {
  it("defaults hook order to 5 (so explicit lower order wins)", async () => {
    resetEventBus();

    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeScenario("default order", async (_ctx: HookContext<unknown>) => {
      calls.push("default");
    });

    scopes
      .beforeScenario("explicit order", async (_ctx: HookContext<unknown>) => {
        calls.push("ordered");
      })
      .order(1);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const adapter = createExecutionAdapter(scopes.plan(), {
      worldFactory: async () => ({}),
    });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const execution = createExecution(summary);
    const hooks = lifecycle.collectScenarioHooks(execution);

    await lifecycle.runScenario(execution, hooks, async () => undefined);

    expect(calls).toEqual(["ordered", "default"]);
  });

  it("runs before hooks from nested scopes first when order ties", async () => {
    resetEventBus();

    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      calls.push("root");
    });

    scopes.feature("Feature", () => {
      scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("feature");
      });

      scopes.scenario("Scenario", () => {
        scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
          calls.push("scenario");
        });
      });
    });

    const adapter = createExecutionAdapter(scopes.plan(), {
      worldFactory: async () => ({}),
    });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const execution = createExecution(summary);
    const hooks = lifecycle.collectScenarioHooks(execution);

    await lifecycle.runScenario(execution, hooks, async () => undefined);

    expect(calls).toEqual(["scenario", "feature", "root"]);
  });

  it("runs setup hooks in registration order and teardown hooks in the reverse, past nine hooks", async () => {
    resetEventBus();

    const before: number[] = [];
    const after: number[] = [];
    // Ids like the default "hook-<n>" ones, starting at 1 so the hooks cross
    // from one digit to two. Comparing them as strings would run "hook-10"
    // before "hook-9"; registration order must win instead.
    let nextId = 0;
    const scopes = createScopes<unknown>({
      idFactory: () => `hook-${(nextId += 1)}`,
    });

    for (let index = 0; index < 12; index += 1) {
      scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
        before.push(index);
      });
      scopes.afterScenario(async (_ctx: HookContext<unknown>) => {
        after.push(index);
      });
    }

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const adapter = createExecutionAdapter(scopes.plan(), {
      worldFactory: async () => ({}),
    });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const execution = createExecution(summary);
    const hooks = lifecycle.collectScenarioHooks(execution);

    await lifecycle.runScenario(execution, hooks, async () => undefined);

    const expected = Array.from({ length: 12 }, (_, index) => index);
    expect(before).toEqual(expected);
    // Teardown unwinds setup (D-63): the hook registered last runs first.
    expect(after).toEqual([...expected].reverse());
  });

  it("follows the plan's hook order on ties, not hook ids", async () => {
    resetEventBus();

    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    // Registered first, so this hook has the smaller id...
    scopes.beforeScenario("registered first", async (_ctx: HookContext<unknown>) => {
      calls.push("registered first");
    });
    // ...but a plan may list hooks in another order (a group environment lists
    // the hooks it inherits from its parent before its own).
    scopes.beforeScenario("listed first", async (_ctx: HookContext<unknown>) => {
      calls.push("listed first");
    });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const plan = scopes.plan();
    const reordered = { ...plan, root: { ...plan.root, hooks: [...plan.root.hooks].reverse() } };
    const adapter = createExecutionAdapter(reordered, {
      worldFactory: async () => ({}),
    });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const execution = createExecution(summary);
    const hooks = lifecycle.collectScenarioHooks(execution);

    await lifecycle.runScenario(execution, hooks, async () => undefined);

    expect(calls).toEqual(["listed first", "registered first"]);
  });

  it("unwinds the plan's hook list in teardown, and an explicit order still decides first", async () => {
    resetEventBus();

    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    // The plan lists hooks root, group, module (createFeatureScopePlan), so these stand for them.
    for (const name of ["root", "group", "module"]) {
      scopes.beforeScenario(name, async (_ctx: HookContext<unknown>) => {
        calls.push(`before:${name}`);
      });
      scopes.afterScenario(name, async (_ctx: HookContext<unknown>) => {
        calls.push(`after:${name}`);
      });
    }
    // A higher order runs first in teardown, as the documentation says, whatever its place in the list.
    scopes
      .afterScenario("explicit", async (_ctx: HookContext<unknown>) => {
        calls.push("after:explicit");
      })
      .order(9);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const adapter = createExecutionAdapter(scopes.plan(), {
      worldFactory: async () => ({}),
    });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const execution = createExecution(summary);
    const hooks = lifecycle.collectScenarioHooks(execution);

    await lifecycle.runScenario(execution, hooks, async () => undefined);

    expect(calls).toEqual([
      "before:root",
      "before:group",
      "before:module",
      "after:explicit",
      "after:module",
      "after:group",
      "after:root",
    ]);
  });
});
