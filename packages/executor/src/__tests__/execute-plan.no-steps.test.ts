import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import {
  registerTestListener,
  resetEventBus,
  type ScenarioEventMetadata,
  type TestEvent,
} from "@autometa/events";
import {
  parseGherkin,
  type SimpleFeature,
  type SimpleRule,
  type SimpleScenario,
  type SimpleScenarioOutline,
} from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import type { ExecutorRuntime } from "../types";

/**
 * A scenario with no steps of its own is skipped before it starts, with the reason `no-steps` (D-117).
 * The host is reduced to what matters here: which tests and suites it is told about, and which tests it runs.
 */

interface World {
  readonly value?: number;
}

interface HostTest {
  readonly title: string;
  readonly skipped: boolean;
  readonly only: boolean;
  readonly handler?: () => void | Promise<void>;
}

interface HostSuite {
  readonly title: string;
  readonly children: Array<HostSuite | HostTest>;
  readonly before: Array<() => void | Promise<void>>;
  readonly after: Array<() => void | Promise<void>>;
}

function createHost() {
  const root: HostSuite = { title: "(file)", children: [], before: [], after: [] };
  let current = root;

  const suite = (title: string, handler: () => void) => {
    const node: HostSuite = { title, children: [], before: [], after: [] };
    current.children.push(node);
    const previous = current;
    current = node;
    try {
      handler();
    } finally {
      current = previous;
    }
  };
  const makeTest =
    (skipped: boolean, only = false) =>
    (title: string, handler?: () => void | Promise<void>) => {
      current.children.push({ title, skipped, only, ...(handler ? { handler } : {}) });
    };
  const test = Object.assign(makeTest(false), {
    skip: makeTest(true),
    only: makeTest(false, true),
    todo: (title: string) => makeTest(true)(title),
  });

  const runtime = {
    suite: Object.assign(suite, { skip: suite, only: suite }),
    test,
    beforeAll: (handler: () => void | Promise<void>) => current.before.push(handler),
    afterAll: (handler: () => void | Promise<void>) => current.after.push(handler),
    beforeEach: () => undefined,
    afterEach: () => undefined,
    currentTestName: () => undefined,
  } as unknown as ExecutorRuntime;

  const tests = (): HostTest[] => {
    const all: HostTest[] = [];
    const walk = (node: HostSuite) =>
      node.children.forEach((child) => ("children" in child ? walk(child) : all.push(child)));
    walk(root);
    return all;
  };
  const suites = (): string[] => {
    const all: string[] = [];
    const walk = (node: HostSuite) =>
      node.children.forEach((child) => {
        if ("children" in child) {
          all.push(child.title);
          walk(child);
        }
      });
    walk(root);
    return all;
  };

  const ran: string[] = [];
  const hasRunnable = (node: HostSuite, focus: boolean): boolean =>
    node.children.some((child) =>
      "children" in child
        ? hasRunnable(child, focus)
        : !child.skipped && child.handler !== undefined && (!focus || child.only)
    );
  const run = async (): Promise<void> => {
    const focus = tests().some((candidate) => candidate.only);
    const walk = async (node: HostSuite): Promise<void> => {
      const active = hasRunnable(node, focus);
      if (active) for (const hook of node.before) await hook();
      for (const child of node.children) {
        if ("children" in child) {
          await walk(child);
        } else if (!child.skipped && child.handler && (!focus || child.only)) {
          ran.push(child.title);
          await child.handler();
        }
      }
      if (active) for (const hook of node.after) await hook();
    };
    await walk(root);
    // A feature where nothing runs is reported while it is collected, without being awaited.
    await new Promise((resolve) => setTimeout(resolve, 5));
  };

  return { runtime, tests, suites, run, ran };
}

type Modes = Partial<Record<string, "skip" | "only">>;

/** Declares scopes for every element of the parsed feature, with a generic step and hooks that count. */
function declareScopes(feature: SimpleFeature, calls: string[], modes: Modes) {
  const scopes = createScopes<World>();
  scopes.beforeScenario(() => void calls.push("Before"));
  scopes.afterScenario(() => void calls.push("After"));
  scopes.beforeRule(() => void calls.push("BeforeRule"));
  scopes.afterRule(() => void calls.push("AfterRule"));
  const steps = () => {
    scopes.given(/^a step$/, () => void calls.push("step"));
  };
  const declareScenario = (element: SimpleScenario | SimpleScenarioOutline) => {
    const builder = element.keyword.startsWith("Scenario Outline") ? scopes.scenarioOutline : scopes.scenario;
    const variant = modes[element.name] === "only" ? builder.only : modes[element.name] === "skip" ? builder.skip : builder;
    variant(element.name, steps);
  };
  scopes.feature(feature.name, () => {
    for (const element of feature.elements) {
      if (element.keyword.startsWith("Rule")) {
        const rule = element as SimpleRule;
        scopes.rule(rule.name, () => {
          for (const child of rule.elements) declareScenario(child as SimpleScenario | SimpleScenarioOutline);
        });
      } else {
        declareScenario(element as SimpleScenario | SimpleScenarioOutline);
      }
    }
  });
  return createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
}

async function setup(source: string, options: { tagFilter?: string; modes?: Modes; dryRun?: boolean } = {}) {
  const feature = parseGherkin(source);
  const calls: string[] = [];
  const adapter = declareScopes(feature, calls, options.modes ?? {});
  const plan = buildTestPlan({ feature, adapter });
  const host = createHost();
  registerFeaturePlan({
    plan,
    adapter,
    runtime: host.runtime,
    config: { test: options.tagFilter ? { tagFilter: options.tagFilter } : {} } as ExecutorConfig,
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
  });
  return { ...host, calls, plan };
}

interface Completion {
  readonly name?: string;
  readonly metadata?: ScenarioEventMetadata;
}

describe("a scenario with no steps", () => {
  let completed: Completion[];
  let started: string[];
  let unsubscribe: () => void;

  beforeEach(() => {
    resetEventBus();
    completed = [];
    started = [];
    unsubscribe = registerTestListener({
      onEvent({ event }: { event: TestEvent }) {
        const named = event as { pickle?: { name: string }; metadata?: ScenarioEventMetadata };
        if (event.type === "scenario.completed") {
          completed.push({
            ...(named.pickle ? { name: named.pickle.name } : {}),
            ...(named.metadata ? { metadata: named.metadata } : {}),
          });
        }
        if (event.type === "scenario.started" && named.pickle) {
          started.push(named.pickle.name);
        }
      },
    });
  });

  afterEach(() => {
    unsubscribe();
  });

  const outcomes = () => completed.map((entry) => [entry.name, entry.metadata?.status, entry.metadata?.reason] as const);

  const MIXED = `
Feature: Drafts
  Scenario: written
    Given a step

  Scenario: drafted
`;

  it("is declared skipped, and is reported skipped with the reason no-steps", async () => {
    const host = await setup(MIXED);
    expect(host.tests().map((entry) => [entry.title, entry.skipped])).toEqual([
      ["written", false],
      ["drafted", true],
    ]);
    await host.run();

    expect(host.ran).toEqual(["written"]);
    expect(outcomes()).toEqual([
      ["written", "passed", undefined],
      ["drafted", "skipped", "no-steps"],
    ]);
  });

  it("starts nothing for it: none of its hooks run, and no step does", async () => {
    const host = await setup(`
Feature: Drafts
  Scenario: drafted
`);
    await host.run();

    expect(host.calls).toEqual([]);
    expect(started).toEqual(["drafted"]);
    expect(outcomes()).toEqual([["drafted", "skipped", "no-steps"]]);
  });

  it("runs the hooks of the scenario beside it, and only those", async () => {
    const host = await setup(MIXED);
    await host.run();

    expect(host.calls).toEqual(["Before", "step", "After"]);
  });

  it("is not given the Background's steps, so nothing of the Background runs", async () => {
    const host = await setup(`
Feature: Drafts
  Background:
    Given a step

  Scenario: drafted
`);
    const [drafted] = host.plan.feature.scenarios;
    expect(drafted?.gherkinSteps).toEqual([]);
    await host.run();

    expect(host.calls).toEqual([]);
    expect(outcomes()).toEqual([["drafted", "skipped", "no-steps"]]);
  });

  it("keeps the Background's steps for a scenario that has steps of its own", async () => {
    const host = await setup(`
Feature: Written
  Background:
    Given a step

  Scenario: written
    Given a step
`);
    await host.run();

    expect(host.calls).toEqual(["Before", "step", "step", "After"]);
  });

  it("is skipped for an outline example with no steps, one per row", async () => {
    const host = await setup(`
Feature: Outlines
  Scenario Outline: drafted rows
    Examples:
      | n |
      | 1 |
      | 2 |
`);
    expect(host.tests().map((entry) => entry.skipped)).toEqual([true, true]);
    await host.run();

    expect(host.calls).toEqual([]);
    expect(outcomes().map(([, status, reason]) => [status, reason])).toEqual([
      ["skipped", "no-steps"],
      ["skipped", "no-steps"],
    ]);
  });

  it("is reported with the reason of the tag filter first when the filter excludes it", async () => {
    const host = await setup(
      `
Feature: Drafts
  Scenario: written
    Given a step

  @wip
  Scenario: drafted
`,
      { tagFilter: "not @wip" }
    );
    await host.run();

    expect(outcomes()).toEqual([
      ["written", "passed", undefined],
      ["drafted", "skipped", "tag-filter"],
    ]);
  });

  it("is reported no-steps, not skip-mode, when it is also in skip mode", async () => {
    const host = await setup(MIXED, { modes: { drafted: "skip" } });
    await host.run();

    expect(outcomes()).toEqual([
      ["written", "passed", undefined],
      ["drafted", "skipped", "no-steps"],
    ]);
  });

  it("is never focused: .only on it focuses nothing, so the others still run", async () => {
    const host = await setup(MIXED, { modes: { drafted: "only" } });
    expect(host.tests().find((entry) => entry.title === "drafted")).toMatchObject({ skipped: true, only: false });
    await host.run();

    expect(host.ran).toEqual(["written"]);
    expect(outcomes()).toEqual([
      ["written", "passed", undefined],
      ["drafted", "skipped", "no-steps"],
    ]);
  });

  it("is declared skipped in a dry run, and nothing runs", async () => {
    const host = await setup(MIXED, { dryRun: true });
    expect(host.tests().map((entry) => [entry.title, entry.skipped])).toEqual([
      ["written", false],
      ["drafted", true],
    ]);
    await host.run();

    expect(host.calls).toEqual([]);
    expect(completed).toEqual([]);
  });

  it("is reported by the feature as a whole when nothing else in it runs", async () => {
    const host = await setup(`
Feature: Only drafts
  Scenario: first
  Scenario: second
`);
    await host.run();

    expect(outcomes()).toEqual([
      ["first", "skipped", "no-steps"],
      ["second", "skipped", "no-steps"],
    ]);
  });
});

describe("blocks that hold nothing to run", () => {
  beforeEach(() => {
    resetEventBus();
  });

  it("declares no suite for a Rule without a scenario, so its hooks are not registered", async () => {
    const host = await setup(`
Feature: Empty rule
  Scenario: written
    Given a step

  Rule: nothing in it
`);
    expect(host.suites()).toEqual(["Empty rule"]);
    await host.run();

    expect(host.calls).toEqual(["Before", "step", "After"]);
  });

  it("declares no suite for a Scenario Outline without example rows", async () => {
    const host = await setup(`
Feature: Empty outline
  Scenario: written
    Given a step

  Scenario Outline: no rows
    Given a step
`);
    expect(host.suites()).toEqual(["Empty outline"]);
    expect(host.tests().map((entry) => entry.title)).toEqual(["written"]);
  });

  it("still declares a Rule that holds a scenario with no steps", async () => {
    const host = await setup(`
Feature: Drafts in a rule
  Rule: drafted
    Scenario: nothing yet
`);
    expect(host.suites()).toContain("drafted");
    expect(host.tests().map((entry) => [entry.title, entry.skipped])).toEqual([["nothing yet", true]]);
  });
});
