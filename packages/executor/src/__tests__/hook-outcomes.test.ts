import { describe, expect, it, vi } from "vitest";

import { resetEventBus } from "@autometa/events";
import { createExecutionAdapter, createScopes, type HookContext } from "@autometa/scopes";
import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScopeNode, ScenarioSummary, StepDefinition } from "@autometa/scopes";

import { markScenarioPending } from "../pending";
import { runScenarioExecution } from "../scenario-runner";
import { reportThrown } from "../thrown-relay";
import { ScopeLifecycle, type HookLifecycleMetadata, type ScenarioRunContext } from "../scope-lifecycle";
import { createExecution } from "./lifecycle-fixtures";

/**
 * What the hooks are told about how things went: a step's status and error in `AfterStep`, a scenario's in `After`,
 * and the step's line and the Examples row. These are the hook context's `metadata`, which a host's world reads.
 */

const scopeNode = (kind: ScopeNode<unknown>["kind"]): ScopeNode<unknown> => ({
  id: `${kind}-id`,
  kind,
  name: kind,
  mode: "default",
  tags: [],
  pending: false,
  steps: [],
  hooks: [],
  children: [],
});

const handlerOf = (id: string, handler: (world: unknown) => unknown): StepDefinition<unknown> => ({
  id,
  keyword: "Then",
  expression: "",
  handler,
  options: { tags: [], mode: "default" },
});

interface AfterStepCall {
  readonly status?: string;
  readonly error?: unknown;
  readonly hasError: boolean;
  readonly line?: number;
}

/** Runs the steps of one scenario and records what each after-step invocation was given. */
const runSteps = async (
  steps: StepDefinition<unknown>[],
  gherkin: readonly { keyword: string; text: string; location?: { line: number; column: number } }[] = steps.map(() => ({ keyword: "Then ", text: "" }))
): Promise<{ calls: AfterStepCall[]; outcome: Promise<unknown>; error: unknown }> => {
  const calls: AfterStepCall[] = [];
  const scenarioScope = scopeNode("scenario");
  const featureScope = scopeNode("feature");
  const featureNode = { type: "feature", name: "Feature", keyword: "Feature", feature: {} as never, scope: featureScope, scenarios: [], scenarioOutlines: [], rules: [], background: undefined, listExecutables: () => [] } as unknown as FeatureNode<unknown>;
  const summary: ScenarioSummary<unknown> = { id: "summary", scenario: scenarioScope, feature: featureScope, ancestors: [], steps: [] };
  const execution = {
    id: "scenario", type: "scenario", name: "Scenario", keyword: "Scenario", qualifiedName: "Feature Scenario", tags: [], mode: "default",
    pending: false, pendingReason: undefined, feature: featureNode, scope: scenarioScope, summary, gherkin: {} as never,
    gherkinSteps: gherkin, steps, ancestors: [], result: { status: "pending" },
    markPassed: vi.fn(), markFailed: vi.fn(), markSkipped: vi.fn(), markPending: vi.fn(), reset: vi.fn(), rule: undefined, outline: undefined,
  } as unknown as ScenarioExecution<unknown>;
  const context: ScenarioRunContext<unknown> = {
    world: {},
    parameterRegistry: undefined,
    beforeStepHooks: [],
    afterStepHooks: [{} as never],
    invokeHooks: async (hooks, options) => {
      if (hooks.length > 0 && options.direction === "desc") {
        calls.push({
          ...(options.step?.status !== undefined ? { status: options.step.status } : {}),
          ...("error" in (options.step ?? {}) ? { error: options.step?.error } : {}),
          hasError: "error" in (options.step ?? {}),
          ...(options.step?.gherkin?.location ? { line: options.step.gherkin.location.line } : {}),
        });
      }
    },
  };
  let error: unknown;
  await runScenarioExecution(execution, context).catch((caught: unknown) => {
    error = caught;
  });
  return { calls, outcome: Promise.resolve(), error };
};

describe("the after-step hooks", () => {
  it("run after a step that failed, and are told it failed and what it threw", async () => {
    const boom = new Error("the cup broke");
    const { calls } = await runSteps([
      handlerOf("a", () => undefined),
      handlerOf("b", () => {
        throw boom;
      }),
      handlerOf("c", () => undefined),
    ]);
    // The third step never started, so no hook ran for it.
    expect(calls.map((call) => call.status)).toEqual(["passed", "failed"]);
    expect(calls[1]?.error).toBe(boom);
    expect(calls[0]?.hasError).toBe(false);
  });

  it("are told a step that called skip was skipped", async () => {
    const { calls } = await runSteps([
      handlerOf("a", () => {
        markScenarioPending("not today");
      }),
    ]);
    expect(calls).toMatchObject([{ status: "skipped", hasError: false }]);
  });

  it("are told the line of the step in the feature file", async () => {
    const { calls } = await runSteps(
      [handlerOf("a", () => undefined)],
      [{ keyword: "Given ", text: "a cup", location: { line: 7, column: 5 } }]
    );
    expect(calls[0]?.line).toBe(7);
  });
});

/** A lifecycle over one scenario whose After hooks record the metadata they were given. */
const lifecycleOf = (
  build: (scopes: ReturnType<typeof createScopes<unknown>>, seen: (HookLifecycleMetadata | undefined)[]) => void,
  runner: (execution: ScenarioExecution<unknown>, context: ScenarioRunContext<unknown>) => Promise<void>,
  customise: (execution: ScenarioExecution<unknown>) => void = () => undefined
): Promise<{ seen: (HookLifecycleMetadata | undefined)[]; thrown: unknown }> => {
  resetEventBus();
  const scopes = createScopes<unknown>();
  const seen: (HookLifecycleMetadata | undefined)[] = [];
  build(scopes, seen);
  scopes.feature("Feature", () => {
    scopes.scenario("Scenario", () => undefined);
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const lifecycle = new ScopeLifecycle(adapter);
  const summary = adapter.listScenarios()[0];
  if (!summary) {
    throw new Error("Expected a scenario");
  }
  const execution = createExecution(summary);
  // The result a real execution keeps: the runner marks it, and the hooks read it.
  const mutable = execution as unknown as { result: unknown; markPassed(): void; markFailed(error: unknown): void; markPending(reason?: string): void; reset(): void };
  mutable.reset = () => { mutable.result = { status: "pending" }; };
  mutable.markPassed = () => { mutable.result = { status: "passed" }; };
  mutable.markFailed = (error) => { mutable.result = { status: "failed", error }; };
  mutable.markPending = (reason) => { mutable.result = { status: "pending", reason }; };
  customise(execution);
  const hooks = lifecycle.collectScenarioHooks(execution);
  return lifecycle.runScenario(execution, hooks, (_world, context) => runner(execution, context)).then(
    () => ({ seen, thrown: undefined }),
    (thrown: unknown) => ({ seen, thrown })
  );
};

const passing = async (execution: ScenarioExecution<unknown>): Promise<void> => {
  execution.markPassed();
};

const recordAfter = (scopes: ReturnType<typeof createScopes<unknown>>, seen: (HookLifecycleMetadata | undefined)[]): void => {
  scopes.afterScenario("record", async (context: HookContext<unknown>) => {
    seen.push(context.metadata as HookLifecycleMetadata | undefined);
  });
};

describe("the after hooks of a scenario", () => {
  it("see a passed scenario as passed", async () => {
    const { seen } = await lifecycleOf(recordAfter, passing);
    expect(seen[0]?.scenario).toMatchObject({ status: "passed" });
    expect(seen[0]?.scenario).not.toHaveProperty("error");
  });

  it("see a failed step as failed, with the error the step threw and not the report's wrapper", async () => {
    const boom = new Error("the cup broke");
    const { seen, thrown } = await lifecycleOf(
      recordAfter,
      (execution, context) => runScenarioExecution(execution, context),
      (execution) => {
        Object.assign(execution, {
          steps: [handlerOf("a", () => { throw boom; })],
          gherkinSteps: [{ id: "s1", keyword: "Given ", text: "", location: { line: 3, column: 5 } }],
        });
      }
    );
    // The scenario's own failure is the report's wrapper, with the step's error as its cause.
    expect(thrown).not.toBe(boom);
    expect(seen[0]?.scenario).toMatchObject({ status: "failed" });
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(boom);
  });

  it.each([
    ["a string", "the cup broke"],
    ["a plain object", { code: "E_CUP", detail: { where: "shelf" } }],
    ["null", null],
    ["undefined", undefined],
  ])("see %s a step threw as exactly that value, as the after-step hooks did", async (_label, thrownValue) => {
    const afterStep: unknown[] = [];
    const { seen, thrown } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.afterStep("record step", async (context: HookContext<unknown>) => {
          const step = (context.metadata as HookLifecycleMetadata | undefined)?.step as { error?: unknown } | undefined;
          afterStep.push(step !== undefined && "error" in step ? step.error : "no error key");
        });
        recordAfter(scopes, recorded);
      },
      (execution, context) => runScenarioExecution(execution, context),
      (execution) => {
        Object.assign(execution, {
          steps: [handlerOf("a", () => { throw thrownValue; })],
          gherkinSteps: [{ id: "s1", keyword: "Given ", text: "", location: { line: 3, column: 5 } }],
        });
      }
    );
    // The report still gets an Error to show; only the hooks are given the value as thrown.
    expect(thrown).toBeInstanceOf(Error);
    const scenario = seen[0]?.scenario as { status?: string; error?: unknown };
    expect(scenario.status).toBe("failed");
    expect(scenario).toHaveProperty("error");
    expect(scenario.error).toBe(thrownValue);
    expect(afterStep).toHaveLength(1);
    expect(afterStep[0]).toBe(thrownValue);
  });

  it.each([
    ["a string", "warm-up failed"],
    ["a plain object", { code: "E_WARM" }],
    ["null", null],
    ["undefined", undefined],
  ])("see %s a Before hook threw as exactly that value", async (_label, thrownValue) => {
    const { seen } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.beforeScenario("explode", async () => {
          throw thrownValue;
        });
        recordAfter(scopes, recorded);
      },
      async () => undefined
    );
    const scenario = seen[0]?.scenario as { status?: string; error?: unknown };
    expect(scenario.status).toBe("failed");
    expect(scenario).toHaveProperty("error");
    expect(scenario.error).toBe(thrownValue);
  });

  it("see a failed Before hook as failed, though no step ran", async () => {
    const boom = new Error("warm-up failed");
    let stepsRan = false;
    const { seen } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.beforeScenario("explode", async () => {
          throw boom;
        });
        recordAfter(scopes, recorded);
      },
      async () => {
        stepsRan = true;
      }
    );
    expect(stepsRan).toBe(false);
    expect(seen[0]?.scenario).toMatchObject({ status: "failed" });
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(boom);
  });

  it.each([
    ["an Error", new Error("the cup broke for a secret"), new Error("the cup broke for ‹TOKEN›")],
    ["a string", "the cup broke for a secret", "the cup broke for ‹TOKEN›"],
  ])("see what a step threw, not the %s a host made of it for the report", async (_label, raw, masked) => {
    const afterStep: unknown[] = [];
    const { seen, thrown } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.afterStep("record step", async (context: HookContext<unknown>) => {
          afterStep.push(((context.metadata as HookLifecycleMetadata | undefined)?.step as { error?: unknown }).error);
        });
        recordAfter(scopes, recorded);
      },
      (execution, context) => runScenarioExecution(execution, context),
      (execution) => {
        Object.assign(execution, {
          steps: [
            handlerOf("a", () => {
              // What a host does at the door of a step: it masks, and tells the executor what was thrown.
              reportThrown(raw, masked);
              throw masked;
            }),
          ],
          gherkinSteps: [{ id: "s1", keyword: "Given ", text: "", location: { line: 3, column: 5 } }],
        });
      }
    );
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(raw);
    expect(afterStep).toEqual([raw]);
    // The report is made of the masked error.
    expect((thrown as Error).message).toBe("the cup broke for ‹TOKEN›");
    expect((thrown as Error).message).not.toContain("secret");
  });

  it("see the step's own value when an after-step hook failed too, and the report names both", async () => {
    const stepError = { code: "E_CUP", detail: "the cup broke" };
    const hookError = new Error("the after-step hook broke");
    const afterStep: unknown[] = [];
    const { seen, thrown } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.afterStep("fail", async (context: HookContext<unknown>) => {
          afterStep.push(((context.metadata as HookLifecycleMetadata | undefined)?.step as { error?: unknown }).error);
          throw hookError;
        });
        recordAfter(scopes, recorded);
      },
      (execution, context) => runScenarioExecution(execution, context),
      (execution) => {
        Object.assign(execution, {
          steps: [handlerOf("a", () => { throw stepError; })],
          gherkinSteps: [{ id: "s1", keyword: "Given ", text: "", location: { line: 3, column: 5 } }],
        });
      }
    );
    expect(afterStep).toHaveLength(1);
    expect(afterStep[0]).toBe(stepError);
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(stepError);
    const report = thrown as Error & { cause?: unknown };
    expect(String(report.message)).toContain("[object Object]");
    expect(JSON.stringify(report, Object.getOwnPropertyNames(report)) + String(report.stack)).toContain("the after-step hook broke");
  });

  it("see what a BeforeStep hook threw, not the error a host made of it for the report", async () => {
    const raw = "warm-up failed for a secret";
    const masked = "warm-up failed for ‹TOKEN›";
    const { seen, thrown } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.beforeStep("explode", async () => {
          reportThrown(raw, masked);
          throw masked;
        });
        recordAfter(scopes, recorded);
      },
      (execution, context) => runScenarioExecution(execution, context),
      (execution) => {
        Object.assign(execution, {
          steps: [handlerOf("a", () => undefined)],
          gherkinSteps: [{ id: "s1", keyword: "Given ", text: "", location: { line: 3, column: 5 } }],
        });
      }
    );
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(raw);
    expect(thrown).toBeInstanceOf(Error);
  });

  it("see what an AfterStep hook threw after a step that passed", async () => {
    const raw = new Error("clean-up failed for a secret");
    const masked = new Error("clean-up failed for ‹TOKEN›");
    const { seen } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.afterStep("explode", async () => {
          reportThrown(raw, masked);
          throw masked;
        });
        recordAfter(scopes, recorded);
      },
      (execution, context) => runScenarioExecution(execution, context),
      (execution) => {
        Object.assign(execution, {
          steps: [handlerOf("a", () => undefined)],
          gherkinSteps: [{ id: "s1", keyword: "Given ", text: "", location: { line: 3, column: 5 } }],
        });
      }
    );
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(raw);
  });

  it("see what a Before hook threw, not the error a host made of it for the report", async () => {
    const raw = new Error("warm-up failed for a secret");
    const masked = new Error("warm-up failed for ‹TOKEN›");
    const { seen, thrown } = await lifecycleOf(
      (scopes, recorded) => {
        scopes.beforeScenario("explode", async () => {
          reportThrown(raw, masked);
          throw masked;
        });
        recordAfter(scopes, recorded);
      },
      async () => undefined
    );
    expect((seen[0]?.scenario as { error?: unknown }).error).toBe(raw);
    expect(thrown).toBe(masked);
  });

  it("see a scenario that skipped itself as pending", async () => {
    const { seen } = await lifecycleOf(recordAfter, async (execution) => { execution.markPending("not today"); });
    expect(seen[0]?.scenario).toMatchObject({ status: "pending" });
  });

  it("all see the same outcome, though an earlier After hook threw", async () => {
    const { seen } = await lifecycleOf(
      (scopes, recorded) => {
        scopes
          .afterScenario("first", async (context: HookContext<unknown>) => {
            recorded.push(context.metadata as HookLifecycleMetadata | undefined);
            throw new Error("clean-up failed");
          })
          .order(1);
        scopes
          .afterScenario("second", async (context: HookContext<unknown>) => {
            recorded.push(context.metadata as HookLifecycleMetadata | undefined);
          })
          .order(2);
      },
      passing
    );
    expect(seen).toHaveLength(2);
    expect(seen.map((metadata) => (metadata?.scenario as { status?: string }).status)).toEqual(["passed", "passed"]);
  });

  it("are given the Examples row of an outline scenario, and no row for a plain scenario", async () => {
    const plain = await lifecycleOf(recordAfter, passing);
    expect(plain.seen[0]?.scenario).not.toHaveProperty("example");

    const outlined = await lifecycleOf(recordAfter, passing, (execution) => {
      Object.assign(execution, {
        type: "example",
        exampleIndex: 1,
        exampleGroup: { tableHeader: ["size", "shots"], tableBody: [["small", "1"], ["large", "3"]] },
      });
    });
    expect(outlined.seen[0]?.scenario).toMatchObject({ example: { index: 1, values: { size: "large", shots: "3" } } });
  });
});
