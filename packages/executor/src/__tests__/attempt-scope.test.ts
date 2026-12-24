import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { registerTestListener, resetEventBus } from "@autometa/events";
import type { SimpleFeature } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { tryGetAttachmentContext } from "../attachments";
import { registerFeaturePlan } from "../execute-plan";
import { builtInHook } from "../internal";
import type { ExecutorRuntime } from "../types";

const location = { line: 1, column: 1 };

const featureOfOneStep: SimpleFeature = {
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "Attempts",
  uri: "features/attempts.feature",
  description: "",
  tags: [],
  elements: [
    {
      id: "scenario-1",
      keyword: "Scenario",
      name: "attempted",
      description: "",
      tags: [],
      steps: [{ id: "s1", keyword: "Given", text: "a step", location }],
      location,
    },
  ],
  comments: [],
  location,
};

/** Runs the one scenario, failing its step the first `failures` times, and returns what each event and step saw. */
async function run(failures: number, ownCleanup = false) {
  const scopes = createScopes<object>();
  const inStep: unknown[] = [];
  const inHook: unknown[] = [];
  let left = failures;
  scopes.feature("Attempts", () => {
    if (ownCleanup) {
      scopes.afterScenario(builtInHook(() => undefined));
    }
    scopes.beforeScenario(() => {
      inHook.push(tryGetAttachmentContext()?.attempt);
    });
    scopes.scenario("attempted", () => {
      scopes.given("a step", () => {
        inStep.push(tryGetAttachmentContext()?.attempt);
        if (left-- > 0) {
          throw new Error("again");
        }
      });
    });
  });
  const seen: { readonly type: string; readonly scope: unknown; readonly builtIn?: unknown }[] = [];
  registerTestListener({
    onEvent: ({ event }) => {
      if (/^(scenario|step|hook)\./.test(event.type)) {
        const { attemptScope, metadata } = event as { attemptScope?: object; metadata?: { builtIn?: unknown } };
        seen.push({ type: event.type, scope: attemptScope, builtIn: metadata?.builtIn });
      }
    },
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({ feature: featureOfOneStep, adapter });
  const tests: (() => Promise<void>)[] = [];
  const register = Object.assign((_title: string, handler: () => Promise<void>) => void tests.push(handler), {
    skip: vi.fn(),
    only: vi.fn(),
  });
  const runtime = {
    suite: Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() }),
    test: register,
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: vi.fn(),
  } as unknown as ExecutorRuntime;
  registerFeaturePlan({ plan, adapter, runtime, config: { test: { retries: failures, timeout: 5000 } } as ExecutorConfig });
  for (const test of tests) {
    await test();
  }
  return { seen, inStep, inHook };
}

describe("the attempt's scope on events", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("is the attachment context's attempt, on the scenario, step and hook events alike", async () => {
    const { seen, inStep, inHook } = await run(0);

    expect(seen.map((event) => event.type)).toEqual([
      "scenario.started",
      "hook.started",
      "hook.completed",
      "step.started",
      "step.completed",
      "scenario.completed",
    ]);
    expect(inStep[0]).toBeTypeOf("object");
    expect(inHook[0]).toBe(inStep[0]);
    for (const event of seen) {
      expect(event.scope, event.type).toBe(inStep[0]);
    }
  });

  it("comes with a flag on the events of a hook of Autometa's own, and no other", async () => {
    const { seen } = await run(0, true);

    expect(seen.filter((event) => event.type.startsWith("hook.")).map((event) => [event.type, event.builtIn])).toEqual([
      ["hook.started", undefined],
      ["hook.completed", undefined],
      ["hook.started", true],
      ["hook.completed", true],
    ]);
  });

  it("is a new object for each retry", async () => {
    const { seen, inStep } = await run(1);

    expect(inStep).toHaveLength(2);
    expect(inStep[0]).not.toBe(inStep[1]);
    const started = seen.filter((event) => event.type === "scenario.started");
    expect(started[0]?.scope).toBe(inStep[0]);
    expect(started[1]?.scope).toBe(inStep[1]);
  });
});
