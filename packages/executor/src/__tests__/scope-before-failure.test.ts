import { beforeEach, describe, expect, it, vi } from "vitest";

import { resetEventBus } from "@autometa/events";
import { createExecutionAdapter, createScopes, type HookContext, type ScenarioSummary } from "@autometa/scopes";

import { ScopeLifecycle } from "../scope-lifecycle";
import type { ExecutorRuntime } from "../types";
import { createExecution } from "./lifecycle-fixtures";

const capture = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
};

/**
 * A feature whose BeforeFeature hook throws, with two scenarios. The runtime is the host's half: it runs the feature's
 * `beforeAll` before the first scenario and carries on when it throws, as the standalone run does.
 */
const setUp = () => {
  const calls: string[] = [];
  const scopes = createScopes<unknown>();
  scopes.beforeFeature(async (_ctx: HookContext<unknown>) => {
    calls.push("BeforeFeature");
    throw new Error("the feature was not set up");
  });
  scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
    calls.push("Before");
  });
  scopes.afterScenario(async (_ctx: HookContext<unknown>) => {
    calls.push("After");
  });
  scopes.afterFeature(async (_ctx: HookContext<unknown>) => {
    calls.push("AfterFeature");
  });
  scopes.feature("Feature", () => {
    scopes.scenario("one", () => undefined);
    scopes.scenario("two", () => undefined);
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const lifecycle = new ScopeLifecycle(adapter);
  const summaries = adapter.listScenarios();
  const beforeAll: Array<() => Promise<void>> = [];
  const afterAll: Array<() => Promise<void>> = [];
  const runtime = {
    beforeAll: (handler: () => Promise<void>) => void beforeAll.push(handler),
    afterAll: (handler: () => Promise<void>) => void afterAll.push(handler),
  } as unknown as ExecutorRuntime;
  lifecycle.configurePersistentScope(summaries[0]?.feature as ScenarioSummary<unknown>["feature"], runtime);
  const run = async (index: number) => {
    const execution = createExecution(summaries[index] as ScenarioSummary<unknown>);
    const ran = vi.fn(async () => undefined);
    const hooks = lifecycle.collectScenarioHooks(execution);
    const error = await capture(lifecycle.runScenario(execution, hooks, ran));
    return { execution, ran, error };
  };
  return { calls, beforeAll, afterAll, run };
};

describe("a scope whose Before hooks failed", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("fails each scenario beneath it with the hook's error, and runs neither their hooks nor their steps", async () => {
    const { calls, beforeAll, run } = setUp();
    expect(await capture(beforeAll[0]?.() ?? Promise.resolve())).toMatchObject({ message: "the feature was not set up" });

    const first = await run(0);
    const second = await run(1);

    expect((first.error as Error).message).toBe("the feature was not set up");
    expect((second.error as Error).message).toBe("the feature was not set up");
    expect(first.ran).not.toHaveBeenCalled();
    expect(second.ran).not.toHaveBeenCalled();
    // Reported as failed: the host and the Messages stream read the scenario's status from the execution.
    expect(first.execution.markFailed).toHaveBeenCalledWith(first.error);
    expect(second.execution.markFailed).toHaveBeenCalledWith(second.error);
    // The hook ran once, not once per scenario; the scenario's own Before hook never ran.
    expect(calls.filter((call) => call === "BeforeFeature")).toHaveLength(1);
    expect(calls).not.toContain("Before");
  });

  it("still runs each scenario's After hooks, as it does when the scenario's own Before hook fails", async () => {
    const { calls, beforeAll, run } = setUp();
    await capture(beforeAll[0]?.() ?? Promise.resolve());
    await run(0);
    await run(1);
    expect(calls.filter((call) => call === "After")).toHaveLength(2);
  });

  it("still ends the scope: its After hooks run once the scenarios are done", async () => {
    const { calls, beforeAll, afterAll, run } = setUp();
    await capture(beforeAll[0]?.() ?? Promise.resolve());
    await run(0);
    await afterAll[0]?.();
    expect(calls).toContain("AfterFeature");
  });

  it("fails a scenario with the hook's error when the hook only runs as the scenario asks for its world", async () => {
    // A host that does not run the feature's beforeAll first: the hook runs for the first scenario, and the second finds it failed.
    const { calls, run } = setUp();
    const first = await run(0);
    const second = await run(1);
    expect((first.error as Error).message).toBe("the feature was not set up");
    expect((second.error as Error).message).toBe("the feature was not set up");
    expect(first.ran).not.toHaveBeenCalled();
    expect(second.ran).not.toHaveBeenCalled();
    expect(calls.filter((call) => call === "BeforeFeature")).toHaveLength(1);
  });
});
