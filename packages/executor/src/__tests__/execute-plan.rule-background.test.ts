import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { registerTestListener, resetEventBus, type TestEvent } from "@autometa/events";
import { parseGherkin } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { attach } from "../attachments";
import { registerFeaturePlan } from "../execute-plan";
import { getStepMetadata } from "../runtime/step-data";
import type { ExecutorRuntime } from "../types";

const SOURCE = `
Feature: Till
  Background:
    Given a shop

  Rule: card payments
    Background:
      And a card reader

    Scenario: paying
      And a basket
      When the customer taps
`;

const STEPS = ["a shop", "a card reader", "a basket", "the customer taps"];

/** A host that runs each test as it is collected, once the whole feature has been declared. */
function createHost() {
  const handlers: Array<() => void | Promise<void>> = [];
  const suite = (_title: string, handler: () => void) => handler();
  const test = (_title: string, handler: () => void | Promise<void>) => void handlers.push(handler);
  const runtime = {
    suite: Object.assign(suite, { skip: suite, only: suite }),
    test: Object.assign(test, { skip: () => undefined, only: test, todo: () => undefined }),
    beforeAll: () => undefined,
    afterAll: () => undefined,
    beforeEach: () => undefined,
    afterEach: () => undefined,
    currentTestName: () => undefined,
  } as unknown as ExecutorRuntime;
  return {
    runtime,
    run: async () => {
      for (const handler of handlers) await handler();
    },
  };
}

describe("a Rule's Background step", () => {
  let events: TestEvent[];
  let unsubscribe: () => void;
  let seen: Array<string | undefined>;

  beforeEach(async () => {
    resetEventBus();
    events = [];
    seen = [];
    unsubscribe = registerTestListener({ onEvent: ({ event }: { event: TestEvent }) => void events.push(event) });

    const feature = parseGherkin(SOURCE);
    const scopes = createScopes<object>();
    const step = (define: typeof scopes.given, text: string) =>
      define(text, async (world) => {
        // What `world.step.type` reads in a suite.
        seen.push(getStepMetadata(world)?.step?.type);
        await attach(text, "text/plain");
      });
    scopes.feature("Till", () => {
      scopes.rule("card payments", () => {
        scopes.scenario("paying", () => {
          STEPS.forEach((text) => step(text === "the customer taps" ? scopes.when : scopes.given, text));
        });
      });
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const host = createHost();
    registerFeaturePlan({
      plan: buildTestPlan({ feature, adapter }),
      adapter,
      runtime: host.runtime,
      config: { test: {} } as ExecutorConfig,
    });
    await host.run();
  });

  afterEach(() => {
    unsubscribe();
  });

  const textsOf = (type: TestEvent["type"]) =>
    events.flatMap((event) => (event.type === type && "step" in event && event.step ? [event.step.text] : []));

  it("is started and completed like any other step", () => {
    expect(textsOf("step.started")).toEqual(STEPS);
    expect(textsOf("step.completed")).toEqual(STEPS);
  });

  it("owns what it attaches", () => {
    const attached = events.flatMap((event) => (event.type === "attachment" ? [[event.body, event.step?.text]] : []));
    expect(attached).toEqual(STEPS.map((text) => [text, text]));
  });

  it("has the same type in the pickle as on the world, as does a leading And after it", () => {
    const pickled = events.flatMap((event) => (event.type === "step.started" ? [event.step.type] : []));
    expect(seen).toEqual(["context", "context", "context", "action"]);
    expect(pickled).toEqual(seen);
  });
});
