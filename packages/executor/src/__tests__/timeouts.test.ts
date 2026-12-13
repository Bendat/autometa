import { beforeEach, describe, expect, it } from "vitest";

import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { resetEventBus } from "@autometa/events";
import { createExecutionAdapter, createScopes, type HookContext } from "@autometa/scopes";

import { runScenarioExecution } from "../scenario-runner";
import { ScopeLifecycle } from "../scope-lifecycle";
import * as executor from "../index";
import { ExecutionTimeoutError, resolveTimeout, timeoutToMilliseconds, withTimeout } from "../timeouts";
import { createExecution, runFirstScenario } from "./lifecycle-fixtures";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Blocks the event loop for `ms`, without awaiting anything. */
const spin = (ms: number): void => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // busy-wait
  }
};

const capture = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("timeoutToMilliseconds", () => {
  it("converts specs and ignores empty ones", () => {
    expect(timeoutToMilliseconds(undefined)).toBeUndefined();
    expect(timeoutToMilliseconds(0)).toBeUndefined();
    expect(timeoutToMilliseconds(250)).toBe(250);
    expect(timeoutToMilliseconds([2, "s"])).toBe(2000);
    expect(timeoutToMilliseconds({ value: 1, unit: "m" } as never)).toBe(60_000);
  });

  it("accepts duration strings", () => {
    expect(timeoutToMilliseconds("500ms")).toBe(500);
    expect(timeoutToMilliseconds("30s")).toBe(30_000);
    expect(timeoutToMilliseconds("2m")).toBe(120_000);
    expect(timeoutToMilliseconds("1h")).toBe(3_600_000);
    expect(timeoutToMilliseconds("1.5s")).toBe(1500);
    expect(timeoutToMilliseconds(" 10 s ")).toBe(10_000);
    expect(timeoutToMilliseconds("0s")).toBeUndefined();
  });

  it("rejects invalid duration strings with a clear error", () => {
    for (const bad of ["30sec", "abc", "", "-5s", "5", "s"]) {
      expect(() => timeoutToMilliseconds(bad as never)).toThrow(/is not a duration.*'500ms', '30s'/);
    }
  });

  it("gives the invalid-duration error the code AM1007 and names the owner", () => {
    let error: unknown;
    try {
      timeoutToMilliseconds("30sec" as never, 'Step "Given a thing"');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(executor.InvalidDurationError);
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(isDiagnosticError(error)).toBe(true);
    // D-115: no longer a TypeError.
    expect(error).not.toBeInstanceOf(TypeError);
    const diagnostic = error as executor.InvalidDurationError;
    expect(diagnostic.code).toBe("AM1007");
    expect(diagnostic.name).toBe("InvalidDurationError");
    expect(diagnostic.detail).toContain('Timeout "30sec" of Step "Given a thing" is not a duration');
    expect(diagnostic.message).toBe(`AM1007: ${diagnostic.detail}`);
    expect(diagnostic.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am1007");
    // It fails the step that has the timeout; it does not stop a command.
    expect("exitCode" in diagnostic).toBe(false);
  });

  it("resolves duration strings from explicit and config timeouts", () => {
    expect(resolveTimeout("2s", {} as never).milliseconds).toBe(2000);
    expect(resolveTimeout(undefined, { test: { timeout: "1m" } } as never)).toEqual({
      milliseconds: 60_000,
      source: "config",
    });
  });
});

describe("withTimeout", () => {
  it("resolves with the handler result when it settles in time", async () => {
    await expect(withTimeout("hook", "x", 100, async () => 42)).resolves.toBe(42);
  });

  it("awaits the handler without a timeout", async () => {
    await expect(
      withTimeout("hook", "x", undefined, async () => {
        await sleep(5);
        return "ok";
      })
    ).resolves.toBe("ok");
  });

  it("propagates handler errors", async () => {
    await expect(
      withTimeout("step", "x", 100, () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
  });

  it("rejects with a descriptive ExecutionTimeoutError", async () => {
    const error = await capture(withTimeout("step", '"Given slow"', 10, () => sleep(200)));
    expect(error).toBeInstanceOf(ExecutionTimeoutError);
    expect((error as Error).message).toBe('Step "Given slow" timed out after 10ms');
  });
});

describe("hook timeouts", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("fails a hook that exceeds its timeout and names it", async () => {
    const scopes = createScopes<unknown>();

    scopes.beforeScenario("seed database", async (_ctx: HookContext<unknown>) => {
      await sleep(200);
    }, { timeout: 20 });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(runFirstScenario(scopes));

    expect(error).toBeInstanceOf(ExecutionTimeoutError);
    expect((error as Error).message).toMatch(/Hook beforeScenario "seed database".* timed out after 20ms/);
  });

  it("fails a hook that never awaits and finishes over its limit", async () => {
    const scopes = createScopes<unknown>();

    scopes.beforeScenario("busy wait", (_ctx: HookContext<unknown>) => {
      spin(150);
    }, { timeout: 20 });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(runFirstScenario(scopes));

    expect(error).toBeInstanceOf(ExecutionTimeoutError);
    expect((error as Error).message).toMatch(/Hook beforeScenario "busy wait".* timed out after 20ms/);
  });

  it("passes a hook that never awaits and finishes inside its limit", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeScenario("quick spin", (_ctx: HookContext<unknown>) => {
      spin(5);
      calls.push("quick");
    }, { timeout: 500 });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    await runFirstScenario(scopes);
    expect(calls).toEqual(["quick"]);
  });

  it("does not time out hooks that finish in time or have no timeout", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      calls.push("fast");
    }, { timeout: [1, "s"] });
    scopes.beforeScenario(async (_ctx: HookContext<unknown>) => {
      await sleep(30);
      calls.push("untimed");
    });

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    await runFirstScenario(scopes);
    expect([...calls].sort()).toEqual(["fast", "untimed"]);
  });

  it("still runs the remaining After hooks when one times out", async () => {
    const calls: string[] = [];
    const scopes = createScopes<unknown>();

    scopes
      .afterScenario("slow cleanup", async (_ctx: HookContext<unknown>) => {
        await sleep(200);
      }, { timeout: 20 })
      .order(2);
    scopes
      .afterScenario(async (_ctx: HookContext<unknown>) => {
        calls.push("second cleanup");
      })
      .order(1);

    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => undefined);
    });

    const error = await capture(runFirstScenario(scopes));

    expect(calls).toEqual(["second cleanup"]);
    expect(error).toBeInstanceOf(ExecutionTimeoutError);
  });
});

describe("step timeouts", () => {
  beforeEach(() => {
    resetEventBus();
  });

  const runStep = async (
    options: { timeout?: number },
    handler: () => Promise<void>
  ): Promise<unknown> => {
    const scopes = createScopes<unknown>();
    scopes.feature("Feature", () => {
      scopes.scenario("Scenario", () => {
        scopes.given("a slow step", handler, options);
      });
    });

    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const lifecycle = new ScopeLifecycle(adapter);
    const summary = adapter.listScenarios()[0];
    if (!summary) {
      throw new Error("Expected at least one scenario");
    }
    const execution = createExecution(summary, [], [{ keyword: "Given ", text: "a slow step" }]);
    const hooks = lifecycle.collectScenarioHooks(execution);
    return capture(
      lifecycle.runScenario(execution, hooks, (_world, context) =>
        runScenarioExecution(execution, context)
      )
    );
  };

  it("fails a step that exceeds its timeout and names the step", async () => {
    const error = await runStep({ timeout: 20 }, () => sleep(200));

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Step "Given a slow step" timed out after 20ms');
    expect(((error as Error).cause as Error | undefined) ?? error).toBeInstanceOf(ExecutionTimeoutError);
  });

  it("lets a step finish when it is within its timeout", async () => {
    expect(await runStep({ timeout: 500 }, () => sleep(5))).toBeUndefined();
  });

  it("does not time out steps without a timeout", async () => {
    expect(await runStep({}, () => sleep(30))).toBeUndefined();
  });

  it("fails a step that never awaits and finishes over its limit", async () => {
    const error = await runStep({ timeout: 20 }, () => {
      spin(150);
      return Promise.resolve();
    });

    expect((error as Error).message).toBe('Step "Given a slow step" timed out after 20ms');
    expect(((error as Error).cause as Error | undefined) ?? error).toBeInstanceOf(ExecutionTimeoutError);
  });

  it("passes a synchronous step that finishes inside its limit", async () => {
    expect(
      await runStep({ timeout: 500 }, () => {
        spin(5);
        return Promise.resolve();
      })
    ).toBeUndefined();
  });
});

describe("ExecutionTimeoutError with a phrase", () => {
  it("words the failure with the phrase, for a hook the suite tree runs and names in the author's words", () => {
    const error = new ExecutionTimeoutError("hook", "beforeScenario", 100, 'Before hook "warm cache" (src/timeouts.steps.ts:36)');
    expect(error.message).toBe('Before hook "warm cache" (src/timeouts.steps.ts:36) timed out after 100ms');
    expect(error.subject).toBe("hook");
    expect(error.timeoutMs).toBe(100);
  });

  it("keeps the executor's own wording without one", () => {
    expect(new ExecutionTimeoutError("hook", 'beforeScenario "x"', 100).message).toBe('Hook beforeScenario "x" timed out after 100ms');
    expect(new ExecutionTimeoutError("step", '"Given a"', 100).message).toBe('Step "Given a" timed out after 100ms');
  });
});

describe("the duration grammar the executor exports", () => {
  it("is the one parser: parseDurationString reads what a step's and a hook's timeout may be", () => {
    expect(executor.parseDurationString("500ms")).toBe(500);
    expect(executor.parseDurationString("30s")).toBe(30_000);
    expect(executor.parseDurationString("2m")).toBe(120_000);
    expect(executor.parseDurationString("1h")).toBe(3_600_000);
    expect(() => executor.parseDurationString("30sec")).toThrow(executor.InvalidDurationError);
  });
});
