import type { ExecutorConfig } from "@autometa/config";
import { sharedState } from "@autometa/errors";
import type { ScopeExecutionAdapter, ScopeNode, ScopePlan } from "@autometa/scopes";
import type { FeatureNode, TestPlan } from "@autometa/test-builder";
import { afterEach, describe, expect, it, vi } from "vitest";

import { registerFeaturePlan } from "../execute-plan";
import { hasHostEnd, onHostEnd, runHostEnd } from "../host-end";
import type { ExecutorRuntime } from "../types";

afterEach(() => {
  sharedState("@autometa/executor/host-end", 1, "@autometa/executor").clear();
});

describe("work that waits for the end of the host", () => {
  it("is empty until something asks", () => {
    expect(hasHostEnd()).toBe(false);
    onHostEnd(() => undefined);
    expect(hasHostEnd()).toBe(true);
  });

  it("runs every handler in the order they were added, and keeps them for the next file of the worker", async () => {
    const log: string[] = [];
    onHostEnd(() => log.push("first"));
    onHostEnd(async () => {
      await Promise.resolve();
      log.push("second");
    });
    await runHostEnd();
    await runHostEnd();
    expect(log).toEqual(["first", "second", "first", "second"]);
  });

  it("asking twice with the same handler runs it once", async () => {
    let calls = 0;
    const handler = (): void => {
      calls += 1;
    };
    onHostEnd(handler);
    onHostEnd(handler);
    await runHostEnd();
    expect(calls).toBe(1);
  });

  it("runs the rest after a handler fails, and reports what failed", async () => {
    const log: string[] = [];
    onHostEnd(() => {
      throw new Error("pool stuck");
    });
    onHostEnd(() => log.push("still ran"));
    await expect(runHostEnd()).rejects.toThrow("pool stuck");
    expect(log).toEqual(["still ran"]);
    onHostEnd(() => {
      throw new Error("lock stuck");
    });
    await expect(runHostEnd()).rejects.toThrow(/2 things failed at the end of the run[\s\S]*pool stuck[\s\S]*lock stuck/);
  });

  it("keeps each failure as the cause of the combined error, so a host can report them one by one", async () => {
    const first = new Error("pool stuck");
    const second = new Error("lock stuck");
    onHostEnd(() => {
      throw first;
    });
    onHostEnd(() => {
      throw second;
    });
    const error = (await runHostEnd().catch((caught: unknown) => caught)) as Error;
    expect((error as { cause?: unknown }).cause).toEqual([first, second]);
  });
});

/** A feature with no scenarios: enough to register, and to see where the executor asks for the end of the worker. */
const emptyFeature = () => {
  const scope = {
    id: "feature-1",
    kind: "feature",
    name: "Feature",
    mode: "default",
    tags: [],
    pending: false,
    steps: [],
    hooks: [],
    children: [],
  } as unknown as ScopeNode<unknown>;
  const feature = {
    type: "feature",
    name: "Feature",
    keyword: "Feature",
    feature: { uri: "features/one.feature", tags: [], language: "en" },
    scope,
    scenarios: [],
    scenarioOutlines: [],
    rules: [],
    listExecutables: () => [],
  } as unknown as FeatureNode<unknown>;
  const plan: TestPlan<unknown> = {
    feature,
    listExecutables: () => [],
    listFailed: () => [],
    findById: () => undefined,
    findByQualifiedName: () => undefined,
  };
  const scopePlan: ScopePlan<unknown> = {
    root: { ...scope, id: "root", kind: "root" } as ScopeNode<unknown>,
    stepsById: new Map(),
    hooksById: new Map(),
    scopesById: new Map([[scope.id, scope]]),
  };
  const adapter = {
    plan: scopePlan,
    features: [scope],
    createWorld: vi.fn(async () => ({})),
    getScope: vi.fn(() => undefined),
    getSteps: vi.fn(() => []),
    getHooks: vi.fn(() => []),
    getAncestors: vi.fn(() => []),
    listScenarios: () => [],
    getParameterRegistry: () => undefined,
  } as unknown as ScopeExecutionAdapter<unknown>;
  return { plan, adapter };
};

const runtimeOf = (extra: Partial<ExecutorRuntime> = {}) => {
  const afterAll = vi.fn();
  const runtime = {
    suite: Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() }),
    test: Object.assign(vi.fn(), { skip: vi.fn(), only: vi.fn() }),
    beforeAll: vi.fn(),
    afterAll,
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: vi.fn(),
    ...extra,
  } as unknown as ExecutorRuntime;
  return { runtime, afterAll };
};

const register = (runtime: ExecutorRuntime, dryRun = false) => {
  const { plan, adapter } = emptyFeature();
  registerFeaturePlan({ plan, adapter, runtime, config: { test: {} } as ExecutorConfig, dryRun });
};

describe("where the executor asks for the end of the worker (D-111)", () => {
  /** The root-level `afterAll`s of the registration, apart from the ones of the feature's own events. */
  const hostEndRegistrations = (afterAll: ReturnType<typeof vi.fn>) =>
    afterAll.mock.calls.filter(([handler]) => handler === runHostEnd);

  it("hands the host end to a runtime's afterWorker, and not to its afterAll", () => {
    onHostEnd(() => undefined);
    const afterWorker = vi.fn();
    const { runtime, afterAll } = runtimeOf({ afterWorker });
    register(runtime);
    expect(afterWorker).toHaveBeenCalledWith(runHostEnd, 60_000);
    expect(hostEndRegistrations(afterAll)).toHaveLength(0);
  });

  it("asks a runtime without afterWorker for a root-level afterAll, as before", () => {
    onHostEnd(() => undefined);
    const { runtime, afterAll } = runtimeOf();
    register(runtime);
    expect(afterAll).toHaveBeenCalledWith(runHostEnd, 60_000);
  });

  it("registers nothing when nothing outlives a feature", () => {
    const afterWorker = vi.fn();
    const { runtime, afterAll } = runtimeOf({ afterWorker });
    register(runtime);
    expect(afterWorker).not.toHaveBeenCalled();
    expect(hostEndRegistrations(afterAll)).toHaveLength(0);
  });

  it("registers neither on a dry run", () => {
    onHostEnd(() => undefined);
    const afterWorker = vi.fn();
    const { runtime, afterAll } = runtimeOf({ afterWorker });
    register(runtime, true);
    expect(afterWorker).not.toHaveBeenCalled();
    expect(hostEndRegistrations(afterAll)).toHaveLength(0);
  });
});
