import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { Pending } from "../pending";
import type { ExecutorRuntime } from "../types";

interface World {
  readonly value?: number;
}

type HostTest = {
  readonly title: string;
  readonly handler?: () => void | Promise<void>;
  readonly skipped: boolean;
  readonly only: boolean;
};

interface HostSuite {
  readonly title: string;
  readonly skipped: boolean;
  readonly only: boolean;
  readonly children: Array<HostSuite | HostTest>;
  readonly before: Array<() => void | Promise<void>>;
  readonly after: Array<() => void | Promise<void>>;
}

interface HostOptions {
  /** Vitest and Jest collect the body of a skipped suite; the standalone runtime does not. */
  readonly collectSkippedSuiteBodies: boolean;
  /** What `runtime.reportsSkippedFeatures()` answers; absent means the host does not say. */
  readonly reportsSkippedFeatures?: boolean;
  /**
   * Offer `runtime.onCollected`, as the standalone runtime does: callbacks run once, in
   * registration order, before anything else runs ({@link createHost}'s `settle` and `run` do it).
   */
  readonly collected: boolean;
  /**
   * Jest: a focused suite focuses the run only through a test that will run. Otherwise (Vitest,
   * Playwright, the standalone runtime) the suite itself focuses it, even when all its tests are skipped.
   */
  readonly focusRequiresRunnableTest: boolean;
}

/**
 * A host runner reduced to the rules that matter here: suites and tests are collected first
 * and run afterwards in registration order, and a suite's `beforeAll` / `afterAll` only run
 * when at least one test beneath it runs.
 */
function createHost(options: Partial<HostOptions> = {}) {
  const settings: HostOptions = {
    collectSkippedSuiteBodies: true,
    collected: false,
    focusRequiresRunnableTest: false,
    ...options,
  };
  const collectedSources: unknown[] = [];
  const collectedCallbacks: Array<(info: { focused: boolean }) => void | Promise<void>> = [];
  const root: HostSuite = {
    title: "(file)",
    skipped: false,
    only: false,
    children: [],
    before: [],
    after: [],
  };
  let current = root;

  const makeSuite = (skipped: boolean, only = false) => {
    const suite = (title: string, handler: () => void) => {
      const node: HostSuite = {
        title,
        skipped: skipped || current.skipped,
        only,
        children: [],
        before: [],
        after: [],
      };
      current.children.push(node);
      if (skipped && !settings.collectSkippedSuiteBodies) {
        return;
      }
      const previous = current;
      current = node;
      try {
        handler();
      } finally {
        current = previous;
      }
    };
    return suite;
  };
  const suiteSkip = makeSuite(true);
  const suite = Object.assign(makeSuite(false), { skip: suiteSkip, only: makeSuite(false, true) });

  const makeTest =
    (skipped: boolean, only = false) =>
    (title: string, handler?: () => void | Promise<void>) => {
      current.children.push({ title, ...(handler ? { handler } : {}), skipped, only });
    };
  const testSkip = makeTest(true);
  const test = Object.assign(makeTest(false), {
    skip: testSkip,
    only: makeTest(false, true),
    todo: (title: string) => testSkip(title),
  });

  const runtime = {
    suite,
    test,
    beforeAll: (handler: () => void | Promise<void>) => current.before.push(handler),
    afterAll: (handler: () => void | Promise<void>) => current.after.push(handler),
    beforeEach: () => undefined,
    afterEach: () => undefined,
    currentTestName: () => undefined,
    ...(settings.collected
      ? {
          onCollected: (
            callback: (info: { focused: boolean }) => void | Promise<void>,
            source?: { feature: string; uri?: string }
          ) => {
            collectedCallbacks.push(callback);
            collectedSources.push(source);
          },
        }
      : {}),
    ...(settings.focusRequiresRunnableTest ? { focusRequiresRunnableTest: true } : {}),
    ...(settings.reportsSkippedFeatures !== undefined
      ? { reportsSkippedFeatures: () => settings.reportsSkippedFeatures as boolean }
      : {}),
  } as unknown as ExecutorRuntime;

  const errors: unknown[] = [];
  const ranTitles: string[] = [];

  // Like every host, once anything is focused only focused tests (or tests in a focused suite) run.
  const anyFocus = (suite: HostSuite, parentFocused = false): boolean => {
    const focused = parentFocused || suite.only;
    return (
      (!settings.focusRequiresRunnableTest && suite.only) ||
      suite.children.some((child) =>
        "children" in child
          ? anyFocus(child, focused)
          : settings.focusRequiresRunnableTest
            ? !child.skipped && child.handler !== undefined && (focused || child.only)
            : child.only
      )
    );
  };

  const willRun = (test: HostTest, skipped: boolean, focused: boolean, focusActive: boolean) =>
    !skipped && !test.skipped && test.handler !== undefined && (!focusActive || focused || test.only);

  const hasRunnableTest = (
    suite: HostSuite,
    skipped: boolean,
    focused: boolean,
    focusActive: boolean
  ): boolean =>
    suite.children.some((child) =>
      "children" in child
        ? hasRunnableTest(child, skipped || child.skipped, focused || child.only, focusActive)
        : willRun(child, skipped, focused, focusActive)
    );

  async function runSuite(
    suite: HostSuite,
    parentSkipped: boolean,
    parentFocused: boolean,
    focusActive: boolean
  ): Promise<void> {
    const skipped = parentSkipped || suite.skipped;
    const focused = parentFocused || suite.only;
    const active = hasRunnableTest(suite, skipped, focused, focusActive);
    if (active) {
      for (const hook of suite.before) await hook();
    }
    for (const child of suite.children) {
      if ("children" in child) {
        await runSuite(child, skipped, focused, focusActive);
      } else if (willRun(child, skipped, focused, focusActive)) {
        ranTitles.push(child.title);
        try {
          await child.handler?.();
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (active) {
      for (const hook of suite.after) await hook();
    }
  }

  let flushed = false;
  async function flushCollected(focused = anyFocus(root)): Promise<void> {
    if (flushed) {
      return;
    }
    flushed = true;
    for (const callback of collectedCallbacks) await callback({ focused });
  }

  return {
    runtime,
    errors,
    /** Titles of the tests the host ran, in order. */
    ran: () => [...ranTitles],
    /** The feature each `onCollected` callback said it reports. */
    collectedSources: () => [...collectedSources],
    /** What a runtime that waits for collection does before it runs anything. Only once. */
    collected: flushCollected,
    /** Run everything the host would run, in order. */
    run: async () => {
      await flushCollected();
      await runSuite(root, false, false, anyFocus(root));
    },
    /** Wait for the collection callbacks, then for the microtasks of un-awaited work. */
    settle: async () => {
      await flushCollected();
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
    tests: () => {
      const all: HostTest[] = [];
      const walk = (suite: HostSuite) =>
        suite.children.forEach((child) => ("children" in child ? walk(child) : all.push(child)));
      walk(root);
      return all;
    },
  };
}

type Modes = Partial<Record<string, "skip" | "only">>;

/** Declares scopes for every element of the parsed feature, with generic step definitions. */
function declareScopes(feature: SimpleFeature, modes: Modes = {}) {
  const scopes = createScopes<World>();
  const { given } = scopes;
  const steps = () => {
    given(/^a step$/, () => undefined);
    given(/^a failing step$/, () => {
      throw new Error("step failed");
    });
    given(/^an unfinished step$/, Pending("not written yet"));
  };
  const declareScenario = (element: SimpleScenario | SimpleScenarioOutline) => {
    const isOutline = element.keyword.startsWith("Scenario Outline");
    const builder = isOutline ? scopes.scenarioOutline : scopes.scenario;
    const variant = modes[element.name] === "skip" ? builder.skip : modes[element.name] === "only" ? builder.only : builder;
    variant(element.name, steps);
  };
  const declareFeature = () => {
    for (const element of feature.elements) {
      if (element.keyword.startsWith("Rule")) {
        const rule = element as SimpleRule;
        const ruleBuilder = modes[rule.name] === "skip" ? scopes.rule.skip : modes[rule.name] === "only" ? scopes.rule.only : scopes.rule;
        ruleBuilder(rule.name, () => {
          for (const child of rule.elements) {
            declareScenario(child as SimpleScenario | SimpleScenarioOutline);
          }
        });
      } else {
        declareScenario(element as SimpleScenario | SimpleScenarioOutline);
      }
    }
  };
  (modes[feature.name] === "skip" ? scopes.feature.skip : scopes.feature)(
    feature.name,
    declareFeature
  );
  return createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
}

interface Recorded {
  readonly type: TestEvent["type"];
  readonly name?: string;
  readonly metadata?: ScenarioEventMetadata;
}

function record(events: Recorded[]) {
  return registerTestListener({
    onEvent({ event }) {
      const named = event as {
        pickle?: { name: string };
        scenarioOutline?: { name: string };
        rule?: { name: string };
        feature?: { name: string };
      };
      const name =
        event.type.startsWith("feature.")
          ? named.feature?.name
          : event.type.startsWith("rule.")
            ? named.rule?.name
            : event.type.startsWith("scenarioOutline.")
              ? named.scenarioOutline?.name
              : named.pickle?.name;
      const metadata = (event as { metadata?: ScenarioEventMetadata }).metadata;
      events.push({
        type: event.type,
        ...(name !== undefined ? { name } : {}),
        ...(metadata !== undefined ? { metadata } : {}),
      });
    },
  });
}

/** `scenario.started`, `scenario.completed` and the feature events, as `type:name` strings. */
const lifecycle = (events: readonly Recorded[]) =>
  events
    .filter((event) =>
      /^(feature|scenario|example|scenarioOutline|rule)\./.test(event.type)
    )
    .map((event) => (event.name ? `${event.type}:${event.name}` : event.type));

const completions = (events: readonly Recorded[]) =>
  events
    .filter((event) => event.type === "scenario.completed")
    .map((event) => [event.name, event.metadata?.status, event.metadata?.reason] as const);

function configWith(tagFilter?: string, exclude?: string, skipTag?: string): ExecutorConfig {
  return {
    test: { ...(tagFilter ? { tagFilter } : {}), ...(exclude ? { exclude } : {}), ...(skipTag !== undefined ? { skipTag } : {}) },
  } as ExecutorConfig;
}

async function setup(
  source: string,
  options: {
    tagFilter?: string;
    exclude?: string;
    skipTag?: string;
    modes?: Modes;
    host?: Partial<HostOptions>;
    dryRun?: boolean;
  } = {}
) {
  const feature = parseGherkin(source);
  const adapter = declareScopes(feature, options.modes);
  const plan = buildTestPlan({ feature, adapter });
  const host = createHost(options.host);
  registerFeaturePlan({
    plan,
    adapter,
    runtime: host.runtime,
    config: configWith(options.tagFilter, options.exclude, options.skipTag),
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
  });
  return host;
}

describe("skipped scenarios emit events", () => {
  let events: Recorded[];
  let unsubscribe: () => void;

  beforeEach(() => {
    resetEventBus();
    events = [];
    unsubscribe = record(events);
  });

  afterEach(() => {
    unsubscribe();
    vi.restoreAllMocks();
  });

  describe("test.exclude", () => {
    const source = `
Feature: Checkout
  @smoke @wip
  Scenario: selected but work in progress
    Given a step

  @smoke
  Scenario: selected
    Given a step

  @wip
  Scenario: not selected, work in progress
    Given a step

  Scenario: not selected
    Given a step
`;

    const outcomes = async (options: { tagFilter?: string; exclude?: string }) => {
      const host = await setup(source, options);
      await host.run();
      await host.settle();
      return completions(events).map(([name, status, reason]) => `${name}: ${status}${reason ? ` (${reason})` : ""}`);
    };

    it("skips a scenario the selection keeps, as tag-filter, when it carries an excluded tag", async () => {
      expect(await outcomes({ tagFilter: "@smoke", exclude: "@wip" })).toEqual([
        "selected but work in progress: skipped (tag-filter)",
        "selected: passed",
        "not selected, work in progress: skipped (tag-filter)",
        "not selected: skipped (tag-filter)",
      ]);
    });

    it("excludes from every scenario when nothing selects", async () => {
      expect(await outcomes({ exclude: "@wip" })).toEqual([
        "selected but work in progress: skipped (tag-filter)",
        "selected: passed",
        "not selected, work in progress: skipped (tag-filter)",
        "not selected: passed",
      ]);
    });

    it("takes an expression, with brackets", async () => {
      expect(await outcomes({ exclude: "@wip or (@smoke and not @wip)" })).toEqual([
        "selected but work in progress: skipped (tag-filter)",
        "selected: skipped (tag-filter)",
        "not selected, work in progress: skipped (tag-filter)",
        "not selected: passed",
      ]);
    });
  });

  describe("tag filter", () => {
    const source = `
@checkout
Feature: Checkout
  @wip
  Scenario: first, filtered out
    Given a step

  Scenario: second, runs
    Given a step

  @wip
  Scenario: third, filtered out
    Given a step

  Scenario: fourth, runs
    Given a step

  @wip
  Scenario: fifth, filtered out
    Given a step
`;

    it("reports each excluded scenario with reason tag-filter, in the order the host runs them", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });
      await host.run();
      await host.settle();

      expect(lifecycle(events)).toEqual([
        "feature.started:Checkout",
        "scenario.started:first, filtered out",
        "scenario.completed:first, filtered out",
        "scenario.started:second, runs",
        "scenario.completed:second, runs",
        "scenario.started:third, filtered out",
        "scenario.completed:third, filtered out",
        "scenario.started:fourth, runs",
        "scenario.completed:fourth, runs",
        "scenario.started:fifth, filtered out",
        "scenario.completed:fifth, filtered out",
        "feature.completed:Checkout",
      ]);
      expect(completions(events)).toEqual([
        ["first, filtered out", "skipped", "tag-filter"],
        ["second, runs", "passed", undefined],
        ["third, filtered out", "skipped", "tag-filter"],
        ["fourth, runs", "passed", undefined],
        ["fifth, filtered out", "skipped", "tag-filter"],
      ]);
    });

    it("leaves the host runner's own reporting alone", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });

      const tests = host.tests();
      expect(tests.filter((test) => test.skipped)).toHaveLength(3);
      expect(tests.filter((test) => !test.skipped)).toHaveLength(2);
    });

    it("gives skipped scenarios a zero duration, a skipped result and status.changed", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });
      await host.run();

      const skipped = events.filter(
        (event) =>
          event.type === "scenario.completed" && event.metadata?.status === "skipped"
      );
      expect(skipped).toHaveLength(3);
      expect(skipped[0]?.metadata).toMatchObject({
        status: "skipped",
        reason: "tag-filter",
        durationMs: 0,
        result: { status: "skipped" },
      });
      expect("error" in (skipped[0]?.metadata ?? {})).toBe(false);
      // It made no attempt, and only the completed event says what the run concludes.
      expect(skipped[0]?.metadata?.outcome).toEqual({ status: "skipped", attempts: 0 });
      const statusChanges = events.filter(
        (event) => event.type === "status.changed" && event.metadata?.status === "skipped"
      );
      expect(statusChanges).toHaveLength(3);
      expect(statusChanges.some((event) => event.metadata?.outcome !== undefined)).toBe(false);
    });

    it("emits nothing for a scenario that runs beyond what it did before", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });
      await host.run();

      const second = events.filter((event) => event.name === "second, runs").map((e) => e.type);
      expect(second).toEqual([
        "scenario.started",
        "step.started",
        "step.completed",
        "status.changed",
        "scenario.completed",
      ]);
    });

    it("does not emit when no tag filter is configured", async () => {
      const host = await setup(source);
      await host.run();

      expect(completions(events).map(([, status]) => status)).toEqual([
        "passed",
        "passed",
        "passed",
        "passed",
        "passed",
      ]);
    });
  });

  describe("@skip tag", () => {
    const source = `
Feature: Tags
  @skip
  Scenario: marked skip
    Given a step

  @wip
  Scenario: marked wip
    Given a step

  @skip @wip
  Scenario: marked both
    Given a step

  @pending-review
  Scenario: marked for review
    Given a step

  Scenario: runs
    Given a step
`;

    const skipped = (name: string) => [name, "skipped", "skip-tag"];
    const ran = (name: string) => [name, "passed", undefined];

    it("skips a @skip scenario by default, with reason skip-tag, and does not run it", async () => {
      const host = await setup(source);
      await host.run();

      expect(completions(events)).toEqual([
        skipped("marked skip"),
        ran("marked wip"),
        skipped("marked both"),
        ran("marked for review"),
        ran("runs"),
      ]);
      expect(host.ran()).toEqual(["marked wip", "marked for review", "runs"]);
    });

    it("still skips it when the tag filter selects it", async () => {
      // Nothing runs here, so the feature is reported while it is collected: a host that waits for that shows the order.
      const host = await setup(source, { tagFilter: "@skip", host: { collected: true } });
      await host.run();

      expect(completions(events)).toEqual([
        skipped("marked skip"),
        ["marked wip", "skipped", "tag-filter"],
        skipped("marked both"),
        ["marked for review", "skipped", "tag-filter"],
        ["runs", "skipped", "tag-filter"],
      ]);
      expect(host.ran()).toEqual([]);
    });

    it("reports a @skip scenario the selection leaves out as tag-filter: it was not selected", async () => {
      const host = await setup(source, { tagFilter: "not @skip and not @wip" });
      await host.run();

      expect(completions(events).slice(0, 3)).toEqual([
        ["marked skip", "skipped", "tag-filter"],
        ["marked wip", "skipped", "tag-filter"],
        ["marked both", "skipped", "tag-filter"],
      ]);
    });

    it("takes any tag expression from test.skipTag, in place of @skip", async () => {
      const host = await setup(source, { skipTag: "@wip or @pending-review" });
      await host.run();

      expect(completions(events)).toEqual([
        ran("marked skip"),
        skipped("marked wip"),
        skipped("marked both"),
        skipped("marked for review"),
        ran("runs"),
      ]);
    });

    it("skips nothing when test.skipTag is empty", async () => {
      const host = await setup(source, { skipTag: "" });
      await host.run();

      expect(completions(events).map(([, status]) => status)).toEqual(Array.from({ length: 5 }, () => "passed"));
    });

    it("skips every scenario of a feature or a rule that carries the tag", async () => {
      const host = await setup(`
Feature: Rules
  Scenario: runs
    Given a step

  @skip
  Rule: later
    Scenario: in the rule
      Given a step
`);
      await host.run();

      expect(completions(events)).toEqual([ran("runs"), skipped("in the rule")]);
    });

    it("names the source of a test.skipTag that does not parse", async () => {
      await expect(setup(source, { skipTag: "@a and" })).rejects.toThrow(/test\.skipTag in the config/u);
    });
  });

  describe("skip mode", () => {
    const source = `
Feature: Modes
  Scenario: runs
    Given a step

  Scenario: skipped in code
    Given a step

  Scenario: also runs
    Given a step
`;

    it.each([
      ["collects the body of a skipped suite (Vitest, Jest)", true],
      ["does not collect the body of a skipped suite (standalone runtime)", false],
    ])("reports reason skip-mode for a skipped scenario; host %s", async (_label, collect) => {
      const host = await setup(source, {
        modes: { "skipped in code": "skip" },
        host: { collectSkippedSuiteBodies: collect },
      });
      await host.run();

      expect(completions(events)).toEqual([
        ["runs", "passed", undefined],
        ["skipped in code", "skipped", "skip-mode"],
        ["also runs", "passed", undefined],
      ]);
    });

    it("reports every scenario of a skipped rule, between the scenarios that run", async () => {
      const ruleSource = `
Feature: Rules
  Scenario: before the rule
    Given a step

  Rule: Parked
    Scenario: parked one
      Given a step

    Scenario: parked two
      Given a step

  Rule: Live
    Scenario: live one
      Given a step
`;
      const host = await setup(ruleSource, {
        modes: { Parked: "skip" },
        host: { collectSkippedSuiteBodies: false },
      });
      await host.run();

      expect(completions(events)).toEqual([
        ["before the rule", "passed", undefined],
        ["parked one", "skipped", "skip-mode"],
        ["parked two", "skipped", "skip-mode"],
        ["live one", "passed", undefined],
      ]);
      const parked = events.find((event) => event.name === "parked one");
      expect(parked?.type).toBe("scenario.started");
    });

    it("prefers the tag filter when a scenario is both excluded and in skip mode", async () => {
      const host = await setup(
        `
Feature: Both
  @wip
  Scenario: both
    Given a step
  Scenario: runs
    Given a step
`,
        { tagFilter: "not @wip", modes: { both: "skip" } }
      );
      await host.run();

      expect(completions(events)[0]).toEqual(["both", "skipped", "tag-filter"]);
    });
  });

  describe("scenario outlines", () => {
    const source = `
Feature: Outlines
  Scenario Outline: Brew <drink>
    Given a step

    Examples: Hot
      | drink      |
      | Flat White |
      | Mocha      |

    @wip
    Examples: Cold
      | drink   |
      | Cold Brew |
      | Frappe  |
`;

    it("reports skipped examples as example.* with the same metadata as the scenario", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });
      await host.run();

      const types = events
        .filter((event) => event.name?.includes("Cold Brew") || event.name?.includes("Frappe"))
        .map((event) => `${event.type}:${event.metadata?.status ?? ""}:${event.metadata?.reason ?? ""}`);
      expect(types).toEqual([
        "example.started::",
        "scenario.started::",
        "status.changed:skipped:tag-filter",
        "scenario.completed:skipped:tag-filter",
        "example.completed:skipped:tag-filter",
        "example.started::",
        "scenario.started::",
        "status.changed:skipped:tag-filter",
        "scenario.completed:skipped:tag-filter",
        "example.completed:skipped:tag-filter",
      ]);
    });

    it("keeps the skipped examples inside the outline's own events", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });
      await host.run();

      const sequence = lifecycle(events).filter(
        (entry) => entry.startsWith("scenarioOutline.") || entry.startsWith("example.started")
      );
      expect(sequence[0]).toBe("scenarioOutline.started:Brew <drink>");
      expect(sequence.at(-1)).toBe("scenarioOutline.completed:Brew <drink>");
      expect(sequence).toHaveLength(6);
    });

    it("emits no outline events for an outline none of whose examples run", async () => {
      const host = await setup(
        `
Feature: Outlines
  Scenario: runs
    Given a step

  @wip
  Scenario Outline: Parked <drink>
    Given a step
    Examples:
      | drink |
      | Mocha |
`,
        { tagFilter: "not @wip" }
      );
      await host.run();

      expect(lifecycle(events).filter((entry) => entry.startsWith("scenarioOutline."))).toEqual([]);
      expect(completions(events).map(([, status, reason]) => [status, reason])).toEqual([
        ["passed", undefined],
        ["skipped", "tag-filter"],
      ]);
    });
  });

  describe("a feature where every scenario is skipped", () => {
    const source = `
Feature: Parked
  @wip
  Scenario: one
    Given a step

  @wip
  Scenario: two
    Given a step
`;

    it("still reports feature.started and feature.completed, around the skipped scenarios", async () => {
      const host = await setup(source, { tagFilter: "not @wip", host: { collected: true } });
      await host.settle();

      expect(lifecycle(events)).toEqual([
        "feature.started:Parked",
        "scenario.started:one",
        "scenario.completed:one",
        "scenario.started:two",
        "scenario.completed:two",
        "feature.completed:Parked",
      ]);
      expect(completions(events)).toEqual([
        ["one", "skipped", "tag-filter"],
        ["two", "skipped", "tag-filter"],
      ]);
    });

    it("emits them while the feature is collected, not from hooks the host never runs", async () => {
      const host = await setup(source, { tagFilter: "not @wip" });
      await host.settle();
      const afterCollection = events.length;
      await host.run();
      await host.settle();

      expect(afterCollection).toBeGreaterThan(0);
      expect(events).toHaveLength(afterCollection);
    });

    it("hands the work to onCollected so the runtime can wait for it", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const slow = registerTestListener({
        async onFeatureCompleted() {
          await gate;
        },
      });
      const host = await setup(source, { tagFilter: "not @wip", host: { collected: true } });

      let settled = false;
      const waiting = host.settle().then(() => {
        settled = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(settled).toBe(false);
      release();
      await waiting;
      expect(settled).toBe(true);
      slow();
    });

    it("emits them once for a feature in skip mode, whether or not the host collects its body", async () => {
      for (const collect of [true, false]) {
        events.length = 0;
        const host = await setup(
          `
Feature: Shelved
  Scenario: one
    Given a step
  Scenario: two
    Given a step
`,
          { modes: { Shelved: "skip" }, host: { collectSkippedSuiteBodies: collect, collected: true } }
        );
        await host.run();
        await host.settle();

        expect(lifecycle(events)).toEqual([
          "feature.started:Shelved",
          "scenario.started:one",
          "scenario.completed:one",
          "scenario.started:two",
          "scenario.completed:two",
          "feature.completed:Shelved",
        ]);
        expect(completions(events).map(([, , reason]) => reason)).toEqual([
          "skip-mode",
          "skip-mode",
        ]);
      }
    });

    it("includes outline examples and rule scenarios", async () => {
      const host = await setup(
        `
Feature: Everything parked
  Rule: R
    @wip
    Scenario: in a rule
      Given a step

    @wip
    Scenario Outline: row <n>
      Given a step
      Examples:
        | n |
        | 1 |
`,
        { tagFilter: "not @wip", host: { collected: true } }
      );
      await host.settle();

      const types = events.map((event) => event.type);
      expect(types).toEqual([
        "feature.started",
        "scenario.started",
        "status.changed",
        "scenario.completed",
        "example.started",
        "scenario.started",
        "status.changed",
        "scenario.completed",
        "example.completed",
        "feature.completed",
      ]);
    });

    it("leaves the report to another process when the host says this one should not", async () => {
      const host = await setup(source, {
        tagFilter: "not @wip",
        host: { collected: true, reportsSkippedFeatures: false },
      });
      await host.settle();

      expect(events).toEqual([]);
    });

    it("still reports when the host says this process should", async () => {
      const host = await setup(source, {
        tagFilter: "not @wip",
        host: { collected: true, reportsSkippedFeatures: true },
      });
      await host.settle();

      expect(lifecycle(events)).toContain("feature.completed:Parked");
    });

    it("warns with a stable code when a strict listener throws, since no test can fail", async () => {
      const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
      registerTestListener(
        {
          onScenarioCompleted() {
            throw new Error("assertion listener failed");
          },
        },
        { strict: true }
      );
      const host = await setup(source, { tagFilter: "not @wip", host: { collected: true } });
      await host.settle();

      expect(warn).toHaveBeenCalledTimes(1);
      const [message, options] = warn.mock.calls[0] as [string, { code: string }];
      expect(options.code).toBe("AM3102");
      expect(message).toContain('feature "Parked"');
      expect(message).toContain("assertion listener failed");
    });

    it("does not treat a feature of only unfinished scenarios as skipped", async () => {
      const host = await setup(
        `
Feature: Pending only
  Scenario: unwritten
    Given an unfinished step
`,
        { host: { collected: true } }
      );
      await host.run();
      await host.settle();

      // The scenario runs and reports pending, so the feature is reported by its own hooks.
      expect(completions(events).map(([, status]) => status)).toEqual(["pending"]);
    });
  });

  describe("scenarios that do run", () => {
    it("still report pending for an unfinished step", async () => {
      const host = await setup(
        `
Feature: Pending
  Scenario: unfinished
    Given an unfinished step

  @wip
  Scenario: filtered
    Given a step
`,
        { tagFilter: "not @wip" }
      );
      await host.run();

      expect(completions(events)).toEqual([
        ["unfinished", "pending", undefined],
        ["filtered", "skipped", "tag-filter"],
      ]);
    });

    it("still report a failure, and the skipped scenario after it is reported anyway", async () => {
      const host = await setup(
        `
Feature: Failing
  Scenario: breaks
    Given a failing step

  @wip
  Scenario: filtered
    Given a step
`,
        { tagFilter: "not @wip" }
      );
      await host.run();

      expect(host.errors).toHaveLength(1);
      expect(completions(events)).toEqual([
        ["breaks", "failed", undefined],
        ["filtered", "skipped", "tag-filter"],
      ]);
      expect(lifecycle(events).at(-1)).toBe("feature.completed:Failing");
    });

    it("still reports the completion and the skipped scenario after it when a strict error listener rejects", async () => {
      registerTestListener(
        {
          onError() {
            throw new Error("error listener rejected");
          },
        },
        { strict: true }
      );
      const host = await setup(
        `
Feature: Failing
  Scenario: breaks
    Given a failing step

  @wip
  Scenario: filtered
    Given a step
`,
        { tagFilter: "not @wip" }
      );
      await host.run();

      // The listener's rejection is what the test fails with, as before, and nothing after the failure is lost.
      expect(host.errors).toHaveLength(1);
      expect((host.errors[0] as Error).message).toBe("error listener rejected");
      expect(completions(events)).toEqual([
        ["breaks", "failed", undefined],
        ["filtered", "skipped", "tag-filter"],
      ]);
    });

    it("does not report a skipped scenario twice when its reporter runs again (retry)", async () => {
      const host = await setup(
        `
Feature: Retry
  Scenario: runs
    Given a step

  @wip
  Scenario: filtered
    Given a step
`,
        { tagFilter: "not @wip" }
      );
      const [runner] = host.tests().filter((test) => !test.skipped);
      await runner?.handler?.();
      await runner?.handler?.();

      expect(
        completions(events).filter(([name]) => name === "filtered")
      ).toHaveLength(1);
    });

    it("propagates a strict listener's error from the skipped scenarios that follow", async () => {
      registerTestListener(
        {
          onScenarioCompleted({ event }) {
            if (event.metadata?.status === "skipped") {
              throw new Error("skipped scenario rejected");
            }
          },
        },
        { strict: true }
      );
      const host = await setup(
        `
Feature: Strict
  Scenario: runs
    Given a step

  @wip
  Scenario: filtered
    Given a step
`,
        { tagFilter: "not @wip" }
      );
      await host.run();

      expect(host.errors).toHaveLength(1);
      expect((host.errors[0] as Error).message).toBe("skipped scenario rejected");
    });
  });

  describe("a strict listener that throws while a skipped scenario is reported, and a retry", () => {
    const retried = async (source: string) => {
      let broken = true;
      registerTestListener(
        {
          onScenarioCompleted({ event }) {
            if (broken && event.metadata?.status === "skipped") {
              throw new Error("skipped scenario rejected");
            }
          },
        },
        { strict: true }
      );
      const host = await setup(source, { tagFilter: "not @wip" });
      const [runner] = host.tests().filter((test) => !test.skipped);
      return { runner, fix: () => void (broken = false) };
    };

    it("fails on every attempt when the skipped scenario follows the reporter", async () => {
      const { runner } = await retried(`
Feature: Retry
  Scenario: runs
    Given a step

  @wip
  Scenario: filtered
    Given a step
`);

      await expect(runner?.handler?.()).rejects.toThrow("skipped scenario rejected");
      await expect(runner?.handler?.()).rejects.toThrow("skipped scenario rejected");
      await expect(runner?.handler?.()).rejects.toThrow("skipped scenario rejected");
    });

    it("fails on every attempt when the skipped scenario precedes the reporter", async () => {
      const { runner } = await retried(`
Feature: Retry
  @wip
  Scenario: filtered
    Given a step

  Scenario: runs
    Given a step
`);

      await expect(runner?.handler?.()).rejects.toThrow("skipped scenario rejected");
      await expect(runner?.handler?.()).rejects.toThrow("skipped scenario rejected");
    });

    it("reports the scenario once it succeeds, and not again afterwards", async () => {
      const { runner, fix } = await retried(`
Feature: Retry
  Scenario: runs
    Given a step

  @wip
  Scenario: filtered
    Given a step
`);

      await expect(runner?.handler?.()).rejects.toThrow("skipped scenario rejected");
      fix();
      await runner?.handler?.();
      await runner?.handler?.();

      // The failed attempt reported it before the listener threw, the first success reported it
      // again, and nothing after that.
      expect(completions(events).filter(([name]) => name === "filtered")).toHaveLength(2);
    });
  });

  describe("focus (.only)", () => {
    it("reports a skipped scenario through the focused scenario, not through one focus skips", async () => {
      const host = await setup(
        `
Feature: Focus
  Scenario: A runs normally
    Given a step

  @wip
  Scenario: B is excluded
    Given a step

  Scenario: C is focused
    Given a step
`,
        { tagFilter: "not @wip", modes: { "C is focused": "only" } }
      );
      await host.run();

      expect(lifecycle(events)).toEqual([
        "feature.started:Focus",
        "scenario.started:B is excluded",
        "scenario.completed:B is excluded",
        "scenario.started:C is focused",
        "scenario.completed:C is focused",
        "feature.completed:Focus",
      ]);
      expect(completions(events)).toEqual([
        ["B is excluded", "skipped", "tag-filter"],
        ["C is focused", "passed", undefined],
      ]);
    });

    it("reports scenarios skipped after the focused one through it as well", async () => {
      const host = await setup(
        `
Feature: Focus
  Scenario: A is focused
    Given a step

  @wip
  Scenario: B is excluded
    Given a step

  Scenario: C runs normally
    Given a step
`,
        { tagFilter: "not @wip", modes: { "A is focused": "only" } }
      );
      await host.run();

      expect(completions(events)).toEqual([
        ["A is focused", "passed", undefined],
        ["B is excluded", "skipped", "tag-filter"],
      ]);
    });

    it("reports through the scenarios of a focused suite", async () => {
      const host = await setup(
        `
Feature: Focus
  Scenario: A is outside the rule
    Given a step

  @wip
  Scenario: B is excluded outside the rule
    Given a step

  Rule: Focused
    Scenario: C is in the focused rule
      Given a step

    @wip
    Scenario: D is excluded in the focused rule
      Given a step
`,
        { tagFilter: "not @wip", modes: { Focused: "only" } }
      );
      await host.run();

      expect(completions(events)).toEqual([
        ["B is excluded outside the rule", "skipped", "tag-filter"],
        ["C is in the focused rule", "passed", undefined],
        ["D is excluded in the focused rule", "skipped", "tag-filter"],
      ]);
      expect(lifecycle(events)[0]).toBe("feature.started:Focus");
      expect(lifecycle(events).at(-1)).toBe("feature.completed:Focus");
    });

    it("reports every skipped scenario when the focused scenario is the only one that runs", async () => {
      const host = await setup(
        `
Feature: Focus
  @wip
  Scenario: B is excluded
    Given a step

  Scenario: C is focused
    Given a step

  Scenario: D is unfocused
    Given a step

  @wip
  Scenario: E is excluded
    Given a step
`,
        { tagFilter: "not @wip", modes: { "C is focused": "only" } }
      );
      await host.run();

      expect(completions(events).map(([name]) => name)).toEqual([
        "B is excluded",
        "C is focused",
        "E is excluded",
      ]);
    });

    describe("a focused suite whose scenarios are all excluded", () => {
      const source = `
Feature: Focus
  Scenario: A runs normally
    Given a step

  Rule: Focused
    @wip
    Scenario: D is excluded
      Given a step

    @wip
    Scenario: E is excluded
      Given a step
`;
      const modes: Modes = { Focused: "only" };

      it("is reported as a feature where nothing runs when the host focuses on the suite", async () => {
        // Vitest, Playwright and the standalone runtime: the `.only` rule makes the host skip A,
        // and the rule runs no test, so no hook runs and nothing inside can report.
        const host = await setup(source, { tagFilter: "not @wip", modes, host: { collected: true } });
        await host.run();
        await host.settle();

        expect(host.ran()).toEqual([]);
        expect(lifecycle(events)).toEqual([
          "feature.started:Focus",
          "scenario.started:D is excluded",
          "scenario.completed:D is excluded",
          "scenario.started:E is excluded",
          "scenario.completed:E is excluded",
          "feature.completed:Focus",
        ]);
        expect(completions(events)).toEqual([
          ["D is excluded", "skipped", "tag-filter"],
          ["E is excluded", "skipped", "tag-filter"],
        ]);
      });

      it("is reported through the scenario that runs when the host needs a runnable test to focus", async () => {
        // Jest: a `describe.only` of skipped tests focuses nothing, so A still runs.
        const host = await setup(source, {
          tagFilter: "not @wip",
          modes,
          host: { focusRequiresRunnableTest: true },
        });
        await host.run();

        expect(host.ran()).toEqual(["A runs normally"]);
        expect(completions(events)).toEqual([
          ["A runs normally", "passed", undefined],
          ["D is excluded", "skipped", "tag-filter"],
          ["E is excluded", "skipped", "tag-filter"],
        ]);
        expect(lifecycle(events)[0]).toBe("feature.started:Focus");
        expect(lifecycle(events).at(-1)).toBe("feature.completed:Focus");
      });

      it("is reported when the focused suite is a scenario outline", async () => {
        const host = await setup(
          `
Feature: Focus
  Scenario: A runs normally
    Given a step

  @wip
  Scenario Outline: Focused outline
    Given a step

    Examples:
      | n |
      | 1 |
      | 2 |
`,
          { tagFilter: "not @wip", modes: { "Focused outline": "only" }, host: { collected: true } }
        );
        await host.run();
        await host.settle();

        expect(host.ran()).toEqual([]);
        expect(completions(events).map(([, status, reason]) => `${status}:${reason}`)).toEqual([
          "skipped:tag-filter",
          "skipped:tag-filter",
        ]);
        expect(lifecycle(events)[0]).toBe("feature.started:Focus");
        expect(lifecycle(events).at(-1)).toBe("feature.completed:Focus");
      });

      it("leaves a focused suite that has a scenario to run alone", async () => {
        const host = await setup(
          `
Feature: Focus
  Scenario: A runs normally
    Given a step

  Rule: Focused
    Scenario: C runs in the focused rule
      Given a step

    @wip
    Scenario: D is excluded
      Given a step
`,
          { tagFilter: "not @wip", modes }
        );
        await host.run();

        expect(host.ran()).toEqual(["C runs in the focused rule"]);
        expect(completions(events)).toEqual([
          ["C runs in the focused rule", "passed", undefined],
          ["D is excluded", "skipped", "tag-filter"],
        ]);
      });
    });

    it("reports a feature as skipped when the runtime says another feature is focused", async () => {
      const host = await setup(
        `
Feature: Plain
  Scenario: A runs normally
    Given a step

  @wip
  Scenario: B is excluded
    Given a step
`,
        { tagFilter: "not @wip", host: { collected: true } }
      );

      await host.collected(true);

      expect(lifecycle(events)).toEqual([
        "feature.started:Plain",
        "scenario.started:B is excluded",
        "scenario.completed:B is excluded",
        "feature.completed:Plain",
      ]);
    });

    it("names the feature in the callbacks it registers, for a runtime to report a failure with", async () => {
      const waiting = await setup(
        `
Feature: Plain
  Scenario: A runs normally
    Given a step

  @wip
  Scenario: B is excluded
    Given a step
`,
        { tagFilter: "not @wip", host: { collected: true } }
      );
      const nothingRuns = await setup(
        `
Feature: Parked
  @wip
  Scenario: one
    Given a step
`,
        { tagFilter: "not @wip", host: { collected: true } }
      );

      expect(waiting.collectedSources()).toEqual([{ feature: "Plain" }]);
      expect(nothingRuns.collectedSources()).toEqual([{ feature: "Parked" }]);
    });

    it("waits for nothing when no feature is focused", async () => {
      const host = await setup(
        `
Feature: Plain
  Scenario: A runs normally
    Given a step

  @wip
  Scenario: B is excluded
    Given a step
`,
        { tagFilter: "not @wip", host: { collected: true } }
      );

      await host.collected(false);
      expect(events).toEqual([]);
      await host.run();
      expect(completions(events).map(([name]) => name)).toEqual(["A runs normally", "B is excluded"]);
    });

    it("does not change anything when nothing is focused", async () => {
      const host = await setup(
        `
Feature: Focus
  Scenario: A
    Given a step

  @wip
  Scenario: B
    Given a step
`,
        { tagFilter: "not @wip" }
      );
      await host.run();

      expect(completions(events).map(([name]) => name)).toEqual(["A", "B"]);
    });
  });

  describe("dry run", () => {
    it("emits no events, skipped or otherwise", async () => {
      const host = await setup(
        `
Feature: Dry
  @wip
  Scenario: filtered
    Given a step
`,
        { tagFilter: "not @wip", dryRun: true, host: { collected: true } }
      );
      await host.run();
      await host.settle();

      expect(events).toEqual([]);
    });
  });
});
