import { beforeEach, describe, expect, it } from "vitest";

import { registerTestListener, resetEventBus } from "@autometa/events";
import { createExecutionAdapter, createScopes, type HookContext, type HookHandler, type ScopesDsl } from "@autometa/scopes";

import { ensure } from "../../../assertions/src/index";
import { ScopeLifecycle } from "../scope-lifecycle";
import { tryGetStepScope } from "../step-scope";
import type { ExecutorRuntime } from "../types";
import { createExecution } from "./lifecycle-fixtures";

/**
 * An async assertion a hook does not await fails that hook, as it does a step (AM5001). Every hook the lifecycle runs has
 * a scope of its own for that; `ensure.soft` stays as hard in a hook as it is outside a step.
 */

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const forgetful: HookHandler<unknown> = () => {
  void ensure(Promise.resolve(1)).resolves.toBe(2);
};

const capture = async (promise: Promise<unknown> | undefined): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
};

type ScenarioHookName = "beforeScenario" | "afterScenario" | "beforeStep" | "afterStep";
type ScopeHookName =
  | "beforeFeature"
  | "afterFeature"
  | "beforeRule"
  | "afterRule"
  | "beforeScenarioOutline"
  | "afterScenarioOutline";

/** Runs one scenario; its "steps" are only the step hooks, invoked as the runner invokes them around a step. */
const runScenario = async (register: (scopes: ScopesDsl<unknown>) => void, ran: string[] = []): Promise<unknown> => {
  const scopes = createScopes<unknown>();
  register(scopes);
  scopes.feature("Feature", () => {
    scopes.scenario("one", () => undefined);
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const lifecycle = new ScopeLifecycle(adapter);
  const summary = adapter.listScenarios()[0];
  if (!summary) {
    throw new Error("Expected a scenario");
  }
  const execution = createExecution(summary);
  return capture(
    lifecycle.runScenario(execution, lifecycle.collectScenarioHooks(execution), async (_world, context) => {
      await context.invokeHooks(context.beforeStepHooks, { direction: "asc", step: { index: 0 } });
      ran.push("step");
      await context.invokeHooks(context.afterStepHooks, { direction: "desc", step: { index: 0, status: "passed" } });
    })
  );
};

/** Runs the hooks of a feature, a rule or an outline as a host does, and returns what each half threw. */
const runScope = async (hook: ScopeHookName, handler: HookHandler<unknown>) => {
  const scopes = createScopes<unknown>();
  const register = () => scopes[hook](handler);
  scopes.feature("Feature", () => {
    if (hook.endsWith("Feature")) {
      register();
      scopes.scenario("one", () => undefined);
    } else if (hook.endsWith("Rule")) {
      scopes.rule("Rule", () => {
        register();
        scopes.scenario("one", () => undefined);
      });
    } else {
      scopes.scenarioOutline("Outline", () => {
        register();
      });
    }
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const lifecycle = new ScopeLifecycle(adapter);
  const feature = adapter.plan.root.children[0];
  const target = hook.endsWith("Feature") ? feature : feature?.children[0];
  if (!target) {
    throw new Error("Expected the scope");
  }
  const beforeAll: Array<() => Promise<void>> = [];
  const afterAll: Array<() => Promise<void>> = [];
  lifecycle.configurePersistentScope(target, {
    beforeAll: (run: () => Promise<void>) => void beforeAll.push(run),
    afterAll: (run: () => Promise<void>) => void afterAll.push(run),
  } as unknown as ExecutorRuntime);
  const before = await capture(beforeAll[0]?.());
  const after = await capture(afterAll[0]?.());
  return { before, after };
};

describe("an un-awaited assertion in a hook", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it.each<ScenarioHookName>(["beforeScenario", "afterScenario", "beforeStep", "afterStep"])(
    "fails the scenario from a %s hook",
    async (hook) => {
      const error = await runScenario((scopes) => scopes[hook](forgetful));

      expect(error).toMatchObject({ name: "UnawaitedAssertionError", code: "AM5001" });
      expect((error as Error).message).toContain("un-awaited assertion 'resolves.toBe' at ");
      expect((error as Error).message).toContain("hook-unawaited.test.ts:");
      expect((error as Error).message).toContain("add `await` before it (or return it from the hook)");
    }
  );

  it.each<ScopeHookName>(["beforeFeature", "beforeRule", "beforeScenarioOutline"])(
    "fails a %s hook",
    async (hook) => {
      const { before, after } = await runScope(hook, forgetful);

      expect(before).toMatchObject({ code: "AM5001" });
      expect(after).toBeUndefined();
    }
  );

  it.each<ScopeHookName>(["afterFeature", "afterRule", "afterScenarioOutline"])("fails an %s hook", async (hook) => {
    const { before, after } = await runScope(hook, forgetful);

    expect(before).toBeUndefined();
    expect(after).toMatchObject({ code: "AM5001" });
  });

  it("stops a Before hook's scenario as any Before hook failure does, and runs the After hooks", async () => {
    const ran: string[] = [];
    const error = await runScenario((scopes) => {
      scopes.beforeScenario(forgetful);
      scopes.afterScenario(() => void ran.push("After"));
    }, ran);

    expect(error).toMatchObject({ code: "AM5001" });
    expect(ran).toEqual(["After"]);
  });

  it("is reported against the hook", async () => {
    const reported: unknown[] = [];
    const completed: unknown[] = [];
    registerTestListener({
      onError: ({ event }) => void reported.push({ phase: event.phase, hook: event.metadata?.["hook"], error: event.error }),
      onHookCompleted: ({ event }) => void completed.push(event.metadata?.["status"]),
    });

    await runScenario((scopes) => scopes.beforeScenario("seed the till", forgetful));

    expect(reported).toEqual([
      {
        phase: "hook",
        hook: expect.objectContaining({ kind: "beforeScenario", name: "seed the till" }),
        error: expect.objectContaining({ code: "AM5001" }),
      },
    ]);
    expect(completed).toEqual(["failed"]);
  });

  it("does not leave a rejection to surface later, and stops a poll with its hook", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => void unhandled.push(reason);
    process.on("unhandledRejection", listener);
    let checks = 0;
    try {
      const error = await runScenario((scopes) => {
        scopes.beforeScenario(async () => {
          void ensure(sleep(20).then(() => 1)).resolves.toBe(2);
          void ensure.eventually(() => ++checks, { timeout: "5s", interval: 5 }).toBe(-1);
        });
      });
      const checksAtEnd = checks;
      await sleep(60);

      expect(error).toMatchObject({ code: "AM5001" });
      expect((error as Error).message).toContain("2 un-awaited assertions");
      expect((error as Error).message).toContain("it had not finished when the hook ended");
      expect(checks).toBe(checksAtEnd);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });

  it("is reported as the cause when the hook overran its own timeout", async () => {
    let checks = 0;
    const error = await runScenario((scopes) => {
      scopes.beforeScenario(
        async () => {
          void ensure(Promise.resolve(1)).resolves.toBe(2);
          await ensure.eventually(() => ++checks, { timeout: "5s", interval: 5 }).toBe(-1);
        },
        { timeout: 30 }
      );
    });
    const checksAtEnd = checks;
    await sleep(60);

    expect(error).toMatchObject({ name: "ExecutionTimeoutError", cause: { code: "AM5001" } });
    expect(checks).toBe(checksAtEnd);
  });

  it("names the hook's own error when the hook also threw", async () => {
    const error = await runScenario((scopes) => {
      scopes.beforeScenario(() => {
        void ensure(Promise.resolve(1)).resolves.toBe(1);
        throw new Error("the till would not open");
      });
    });

    expect(error).toMatchObject({ code: "AM5001", cause: { message: "the till would not open" } });
    expect((error as Error).message).toContain("The hook also failed with Error: the till would not open");
  });

  it("passes a hook that awaits or returns its assertion", async () => {
    const error = await runScenario((scopes) => {
      scopes.beforeScenario(async () => {
        await ensure(Promise.resolve(1)).resolves.toBe(1);
      });
      scopes.afterScenario(() => ensure(Promise.resolve(1)).resolves.toBe(1) as unknown as Promise<void>);
    });

    expect(error).toBeUndefined();
  });
});

describe("the scope of a hook", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("says it is a hook's", async () => {
    let kind: string | undefined;
    await runScenario((scopes) => {
      scopes.beforeScenario((_context: HookContext<unknown>) => {
        kind = tryGetStepScope()?.kind;
      });
    });

    expect(kind).toBe("hook");
  });

  it("leaves ensure.soft hard: the hook ends at its first failure", async () => {
    const ran: string[] = [];
    const error = await runScenario((scopes) => {
      scopes.beforeScenario(() => {
        ensure.soft(1).toBe(2);
        ran.push("after the soft check");
      });
    }, ran);

    expect(error).toMatchObject({ name: "EnsureError" });
    expect(ran).toEqual([]);
  });
});
