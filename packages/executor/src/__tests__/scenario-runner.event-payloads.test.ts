import { afterEach, describe, expect, it, vi } from "vitest";

import type { FeatureNode, ScenarioExecution } from "@autometa/test-builder";
import type { ScenarioSummary, ScopeNode, StepDefinition } from "@autometa/scopes";
import type {
  SimplePickle,
  SimplePickleFeatureRef,
  SimplePickleScenarioRef,
  SimplePickleStep,
} from "@autometa/gherkin";
import {
  registerTestListener,
  resetEventBus,
  type AttachmentEvent,
  type StepEventMetadata,
} from "@autometa/events";

import { attach } from "../attachments";
import { runScenarioExecution } from "../scenario-runner";
import type { ScenarioRunContext } from "../scope-lifecycle";
import { ScenarioPendingError } from "../pending";

function scope(kind: ScopeNode<unknown>["kind"]): ScopeNode<unknown> {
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

interface StepSpec {
  readonly text: string;
  readonly expression: string;
  readonly handler: (world: unknown, ...args: unknown[]) => unknown;
}

function build(specs: readonly StepSpec[]) {
  const featureScope = scope("feature");
  const scenarioScope = scope("scenario");
  const featureRef: SimplePickleFeatureRef = {
    id: "f",
    name: "Feature",
    location: { line: 1, column: 1 },
    tags: [],
    comments: [],
  };
  const scenarioRef: SimplePickleScenarioRef = {
    id: "s",
    name: "Scenario",
    location: { line: 2, column: 1 },
    tags: [],
    comments: [],
    type: "scenario",
  };
  const pickleSteps: SimplePickleStep[] = specs.map((spec, i) => ({
    id: `gs-${i}`,
    text: spec.text,
    keyword: "Given ",
    keywordType: "given",
    type: "context",
    location: { line: 3 + i, column: 1 },
    comments: [],
    astNodeIds: [`gs-${i}`],
    scenario: scenarioRef,
    feature: featureRef,
    tags: [],
    language: "en",
    uri: "feature.feature",
  }));
  const pickle: SimplePickle = {
    id: "p",
    name: "Scenario",
    language: "en",
    steps: pickleSteps,
    tags: [],
    uri: "feature.feature",
    feature: featureRef,
    scenario: scenarioRef,
  };
  const featureNode = {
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
  } as FeatureNode<unknown>;
  const summary: ScenarioSummary<unknown> = {
    id: "sum",
    scenario: scenarioScope,
    feature: featureScope,
    ancestors: [],
    steps: [],
  };
  const steps = specs.map((spec, i) => ({
    id: `def-${i}`,
    keyword: "Given",
    expression: spec.expression,
    handler: spec.handler,
    options: { tags: [], mode: "default" },
  })) as unknown as StepDefinition<unknown>[];
  const execution = {
    id: "e",
    type: "scenario",
    name: "Scenario",
    keyword: "Scenario",
    qualifiedName: "Feature Scenario",
    tags: [],
    mode: "default",
    pending: false,
    pendingReason: undefined,
    feature: featureNode,
    scope: scenarioScope,
    summary,
    gherkin: {} as never,
    gherkinSteps: specs.map((spec, i) => ({
      id: `gs-${i}`,
      text: spec.text,
      keyword: "Given ",
    })) as never,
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
  const context: ScenarioRunContext<unknown> = {
    world: {},
    parameterRegistry: undefined,
    beforeStepHooks: [],
    afterStepHooks: [],
    events: { pickle },
    invokeHooks: vi.fn(async () => undefined),
  };
  return { execution, context };
}

interface Seen {
  type: string;
  text: string;
  metadata: StepEventMetadata | undefined;
}

function collect() {
  const seen: Seen[] = [];
  const unsubscribe = registerTestListener({
    onStepStarted: ({ event }) => {
      seen.push({ type: event.type, text: event.step.text, metadata: event.metadata });
    },
    onStepCompleted: ({ event }) => {
      seen.push({ type: event.type, text: event.step.text, metadata: event.metadata });
    },
  });
  return { seen, unsubscribe };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("step event payloads", () => {
  it("includes resolved args and a duration on passing steps", async () => {
    resetEventBus();
    const { execution, context } = build([
      {
        text: "I have 3 apples",
        expression: "I have {int} apples",
        handler: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
        },
      },
    ]);
    const { seen, unsubscribe } = collect();
    await runScenarioExecution(execution, context);
    unsubscribe();

    expect(seen.map((entry) => entry.type)).toEqual([
      "step.started",
      "step.completed",
    ]);
    expect(seen[0]?.metadata).toEqual({ index: 0, args: [3], definitionId: "def-0" });
    const completed = seen[1]?.metadata;
    expect(completed).toMatchObject({ index: 0, status: "passed", args: [3] });
    expect(completed?.durationMs).toBeGreaterThanOrEqual(0);
    expect("error" in (completed ?? {})).toBe(false);
  });

  it("reports the error on failed steps and emits skipped steps after the failure", async () => {
    resetEventBus();
    const boom = new Error("boom");
    const later = vi.fn();
    const { execution, context } = build([
      { text: "first", expression: "first", handler: () => undefined },
      {
        text: "second fails",
        expression: "second fails",
        handler: () => {
          throw boom;
        },
      },
      { text: "third", expression: "third", handler: later },
      { text: "fourth", expression: "fourth", handler: later },
    ]);
    const { seen, unsubscribe } = collect();
    await expect(runScenarioExecution(execution, context)).rejects.toThrow("boom");
    unsubscribe();

    expect(later).not.toHaveBeenCalled();
    expect(seen.map((entry) => `${entry.type}:${entry.text}`)).toEqual([
      "step.started:first",
      "step.completed:first",
      "step.started:second fails",
      "step.completed:second fails",
      "step.started:third",
      "step.completed:third",
      "step.started:fourth",
      "step.completed:fourth",
    ]);
    expect(seen[3]?.metadata).toMatchObject({
      index: 1,
      status: "failed",
      error: boom,
    });
    expect(seen[5]?.metadata).toEqual({
      index: 2,
      status: "skipped",
      durationMs: 0,
      args: [],
      definitionId: "def-2",
    });
    expect(seen[7]?.metadata).toMatchObject({ index: 3, status: "skipped" });
  });

  it("still emits started/completed when argument resolution fails", async () => {
    resetEventBus();
    const { execution, context } = build([
      {
        text: "does not match",
        expression: "something else",
        handler: () => undefined,
      },
    ]);
    const { seen, unsubscribe } = collect();
    await expect(runScenarioExecution(execution, context)).rejects.toThrow(
      /did not match/
    );
    unsubscribe();

    expect(seen.map((entry) => entry.type)).toEqual([
      "step.started",
      "step.completed",
    ]);
    expect(seen[1]?.metadata?.status).toBe("failed");
    expect(seen[1]?.metadata?.error).toBeInstanceOf(Error);
  });

  it("marks remaining steps skipped when a step goes pending", async () => {
    resetEventBus();
    const { execution, context } = build([
      {
        text: "pending one",
        expression: "pending one",
        handler: () => {
          throw new ScenarioPendingError("later");
        },
      },
      { text: "next", expression: "next", handler: () => undefined },
    ]);
    const { seen, unsubscribe } = collect();
    await runScenarioExecution(execution, context);
    unsubscribe();

    const completed = seen.filter((entry) => entry.type === "step.completed");
    expect(completed.map((entry) => entry.metadata?.status)).toEqual([
      "skipped",
      "skipped",
    ]);
  });
});

describe("groupStepLogging", () => {
  it("wraps each step in console.group when enabled", async () => {
    resetEventBus();
    const calls: string[] = [];
    vi.spyOn(console, "group").mockImplementation((label?: unknown) => {
      calls.push(`group:${String(label)}`);
    });
    vi.spyOn(console, "groupEnd").mockImplementation(() => {
      calls.push("groupEnd");
    });
    const { execution, context } = build([
      {
        text: "I log",
        expression: "I log",
        handler: () => {
          calls.push("handler:1");
        },
      },
      {
        text: "I fail",
        expression: "I fail",
        handler: () => {
          calls.push("handler:2");
          throw new Error("nope");
        },
      },
    ]);
    await expect(
      runScenarioExecution(execution, { ...context, groupStepLogging: true })
    ).rejects.toThrow("nope");

    expect(calls).toEqual([
      "group:Given I log",
      "handler:1",
      "groupEnd",
      "group:Given I fail",
      "handler:2",
      "groupEnd",
    ]);
  });

  it("does not group by default", async () => {
    resetEventBus();
    const group = vi.spyOn(console, "group").mockImplementation(() => undefined);
    const { execution, context } = build([
      { text: "I log", expression: "I log", handler: () => undefined },
    ]);
    await runScenarioExecution(execution, context);
    expect(group).not.toHaveBeenCalled();
  });
});

describe("attachments made in a step", () => {
  it("are emitted as attachment events that belong to the running step", async () => {
    resetEventBus();
    const attachments: AttachmentEvent[] = [];
    const order: string[] = [];
    const unsubscribe = registerTestListener({
      onStepStarted: ({ event }) => void order.push(`started:${event.step.text}`),
      onAttachment: ({ event, currentScope }) => {
        attachments.push(event);
        order.push(`attachment:${event.name ?? event.mediaType}:${currentScope}`);
      },
      onStepCompleted: ({ event }) => void order.push(`completed:${event.step.text}`),
    });
    const { execution, context } = build([
      {
        text: "the order is placed",
        expression: "the order is placed",
        handler: async () => {
          await attach('{"id":42}', "application/json", { name: "order" });
          await attach(new Uint8Array([104, 105]), "text/plain", { fileName: "hi.txt" });
        },
      },
      { text: "nothing is attached", expression: "nothing is attached", handler: () => undefined },
    ]);
    await runScenarioExecution(execution, context);
    unsubscribe();

    expect(order).toEqual([
      "started:the order is placed",
      "attachment:order:step",
      "attachment:text/plain:step",
      "completed:the order is placed",
      "started:nothing is attached",
      "completed:nothing is attached",
    ]);
    expect(attachments[0]).toMatchObject({
      body: '{"id":42}',
      encoding: "identity",
      mediaType: "application/json",
      name: "order",
      step: { text: "the order is placed" },
      pickle: { id: "p" },
    });
    expect(attachments[1]).toMatchObject({
      body: "aGk=",
      encoding: "base64",
      fileName: "hi.txt",
    });
  });
});
