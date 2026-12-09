import { parseGherkin } from "@autometa/gherkin";
import type { ExecutorRuntime } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, getRegistry, readNode, resetRegistry, slot } from "../index";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";

/* eslint-disable @typescript-eslint/no-explicit-any */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

interface Suite {
  readonly title: string;
  readonly before: (() => unknown)[];
  readonly after: (() => unknown)[];
  readonly each: { before: (() => unknown)[]; after: (() => unknown)[] };
  readonly children: (Suite | { readonly title: string; readonly run: () => unknown })[];
}

/** A runtime that collects the suites and tests a feature registers and runs them in order, the way a host does. */
const fakeRuntime = (): { runtime: ExecutorRuntime; run: () => Promise<string[]> } => {
  const top: Suite = { title: "", before: [], after: [], each: { before: [], after: [] }, children: [] };
  const stack: Suite[] = [top];
  const current = (): Suite => stack[stack.length - 1] as Suite;
  const suite = ((title: string, handler: () => void): void => {
    const next: Suite = { title, before: [], after: [], each: { before: [], after: [] }, children: [] };
    current().children.push(next);
    stack.push(next);
    handler();
    stack.pop();
  }) as unknown as ExecutorRuntime["suite"];
  const test = ((title: string, run: () => unknown): void => {
    current().children.push({ title, run });
  }) as unknown as ExecutorRuntime["test"];
  for (const target of [suite, test] as any[]) {
    target.skip = target;
    target.only = target;
  }
  const runtime = {
    suite,
    test,
    beforeAll: (handler: () => unknown) => void current().before.push(handler),
    afterAll: (handler: () => unknown) => void current().after.push(handler),
    beforeEach: (handler: () => unknown) => void current().each.before.push(handler),
    afterEach: (handler: () => unknown) => void current().each.after.push(handler),
    currentTestName: () => undefined,
  } as unknown as ExecutorRuntime;
  const failures: string[] = [];
  const attempt = async (what: string, fn: () => unknown): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch (error) {
      // The executor reports several failures of one scope as one error whose `cause` lists them.
      const cause = (error as { cause?: unknown }).cause;
      const causes = Array.isArray(cause) ? (cause as Error[]).map((each) => `\n  - ${each.message}`).join("") : "";
      failures.push(`${what}: ${(error as Error).message}${causes}`);
      return false;
    }
  };
  const walk = async (node: Suite, inherited: Suite[]): Promise<void> => {
    const ready = await attempt(`before all of ${node.title}`, async () => {
      for (const hook of node.before) {
        await hook();
      }
    });
    if (ready) {
      for (const child of node.children) {
        if ("children" in child) {
          await walk(child, [...inherited, node]);
          continue;
        }
        for (const parent of [...inherited, node]) {
          for (const hook of parent.each.before) {
            await attempt(`before each of ${child.title}`, hook);
          }
        }
        await attempt(child.title, child.run);
        for (const parent of [node, ...[...inherited].reverse()]) {
          for (const hook of parent.each.after) {
            await attempt(`after each of ${child.title}`, hook);
          }
        }
      }
    }
    for (const hook of node.after) {
      await attempt(`after all of ${node.title}`, hook);
    }
  };
  return { runtime, run: async () => (await walk(top, []), failures) };
};

const depthOf = (meta: NodeMeta): number => (meta.parent ? depthOf(meta.parent) + 1 : 0);
const rankedByDepth = (hooks: HookRegistration[]): HookRegistration[] => hooks.map((hook, at) => ({ hook, at })).sort((a, b) => depthOf(a.hook.owner) - depthOf(b.hook.owner) || a.at - b.at).map(({ hook }) => hook);

/** The plan the project hands the executor: the environment's own plan with the feature, its rules and scenarios as scopes. */
const withScopes = (plan: any, feature: any): any => {
  const scopesById = new Map<string, any>(plan.scopesById);
  const scope = (kind: string, element: any, children: any[] = []): any => {
    const made = { id: element.id ?? element.name, kind, name: element.name, mode: "default", tags: element.tags ?? [], steps: plan.root.steps, hooks: [], children, pending: false };
    scopesById.set(made.id, made);
    return made;
  };
  const children = (feature.elements ?? []).map((element: any) =>
    "elements" in element
      ? scope("rule", element, element.elements.map((inner: any) => scope(inner.examples !== undefined ? "scenarioOutline" : "scenario", inner)))
      : scope(element.examples !== undefined ? "scenarioOutline" : "scenario", element)
  );
  const featureScope = scope("feature", { ...feature, id: feature.uri ?? feature.name }, children);
  const root = { ...plan.root, children: [...plan.root.children, featureScope] };
  scopesById.set(root.id, root);
  return { ...plan, root, scopesById };
};

/**
 * Runs `text` against the tree the way a host does: the executor builds the environment of the feature, the runner's
 * coordinator registers its suites and tests, and a runtime runs them in order. The feature's scenarios run their steps.
 */
const runFeature = async (root: unknown, text: string, node: unknown = root): Promise<string[]> => {
  const meta = readNode(node) as NodeMeta;
  const feature = parseGherkin(text);
  const registrations = getRegistry().registrations;
  const built = createTreeEnvironment({
    feature: { name: feature.name, tags: [...feature.tags], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    // The hooks of the nodes in the chain, outer nodes first as the project orders them (equal depth keeps registration order).
    hooks: rankedByDepth(registrations.filter((entry) => entry.kind === "hook" && chainOf(meta).includes(entry.owner)) as HookRegistration[]),
  });
  const { runtime, run } = fakeRuntime();
  const environment = built.environment as any;
  environment.coordinateFeature({ feature, plan: withScopes(environment.getPlan(), feature), config: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } }, runtime }).register(runtime);
  return run();
};

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

/** Two rules and a scenario outside any rule: `one` has two scenarios and the tag @r1, `two` has one. */
const FEATURE = `@top
Feature: Cafe
  Scenario: loose
    Given a step

  @r1
  Rule: one
    Scenario: a
      Given a step
    Scenario: b
      Given a step

  Rule: two
    Scenario: c
      Given a step
`;

/** `file:line` of the registration at `position`, as a failure names it. */
const placeOf = (position: number): string => {
  const source = getRegistry().registrations[position]?.source;
  return `${(source?.file ?? "").replace(/\\/g, "/")}:${source?.line}`;
};

describe("BeforeRule and AfterRule", () => {
  it("run once for each rule, around its scenarios, and never for a scenario outside a rule", async () => {
    const log: string[] = [];
    const root = defineSuite({});
    root.BeforeFeature(() => { log.push("before feature"); });
    root.BeforeRule(({ rule }: any) => { log.push(`before ${rule.name}`); });
    root.Given("a step", () => { log.push("step"); });
    root.AfterRule(({ rule }: any) => { log.push(`after ${rule.name}`); });
    root.AfterFeature(() => { log.push("after feature"); });
    expect(await runFeature(root, FEATURE)).toEqual([]);
    expect(log).toEqual([
      "before feature", "step",
      "before one", "step", "step", "after one",
      "before two", "step", "after two",
      "after feature",
    ]);
  });

  it("do not run for a feature with no rule", async () => {
    const log: string[] = [];
    const root = defineSuite({});
    root.BeforeRule(() => { log.push("before rule"); });
    root.AfterRule(() => { log.push("after rule"); });
    root.Given("a step", () => { log.push("step"); });
    expect(await runFeature(root, "Feature: Plain\n  Scenario: a\n    Given a step\n")).toEqual([]);
    expect(log).toEqual(["step"]);
  });

  it("take the rule's name, and its tags with its feature's, on the world with the feature", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.BeforeRule((world: any) => { seen.push({ rule: world.rule, feature: world.feature, frozen: Object.isFrozen(world.rule.tags) }); });
    root.Given("a step", () => undefined);
    await runFeature(root, FEATURE);
    expect(seen).toEqual([
      { rule: { name: "one", tags: ["@top", "@r1"] }, feature: { name: "Cafe", tags: ["@top"], uri: "features/test.feature" }, frozen: true },
      { rule: { name: "two", tags: ["@top"] }, feature: { name: "Cafe", tags: ["@top"], uri: "features/test.feature" }, frozen: true },
    ]);
  });

  it("are the only worlds with a `rule`: a scenario's step and Before hook have none", async () => {
    const has: Record<string, boolean> = {};
    const root = defineSuite({});
    root.BeforeFeature((world: any) => { has["BeforeFeature"] = "rule" in world; });
    root.BeforeRule((world: any) => { has["BeforeRule"] = "rule" in world; });
    root.Before((world: any) => { has["Before"] = "rule" in world; });
    root.Given("a step", function (this: object) { has["step"] = "rule" in this; });
    await runFeature(root, FEATURE);
    expect(has).toEqual({ BeforeFeature: false, BeforeRule: true, Before: false, step: false });
  });

  describe("in order", () => {
    it("run Before hooks by `order`, then outer nodes first, and After hooks in the reverse", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      const cafe = root.group("cafe", {});
      // Written inner first, so that the nodes decide the order and not the writing.
      cafe.BeforeRule(() => { log.push("before cafe"); });
      cafe.AfterRule(() => { log.push("after cafe"); });
      root.BeforeRule(() => { log.push("before root"); });
      root.AfterRule(() => { log.push("after root"); });
      root.BeforeRule({ order: 1 }, () => { log.push("before root, order 1"); });
      cafe.AfterRule({ order: 1 }, () => { log.push("after cafe, order 1"); });
      cafe.Given("a step", () => undefined);
      expect(await runFeature(root, "Feature: F\n  Rule: r\n    Scenario: a\n      Given a step\n", cafe)).toEqual([]);
      // `order` wins over the node: the lowest runs first before, and last after.
      expect(log).toEqual(["before root, order 1", "before root", "before cafe", "after cafe", "after root", "after cafe, order 1"]);
    });

    it("run after BeforeFeature and before AfterFeature", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      root.AfterFeature({ order: 1 }, () => { log.push("after feature"); });
      root.AfterRule({ order: 99 }, () => { log.push("after rule"); });
      root.BeforeRule({ order: 1 }, () => { log.push("before rule"); });
      root.BeforeFeature({ order: 99 }, () => { log.push("before feature"); });
      root.Given("a step", () => undefined);
      await runFeature(root, FEATURE);
      expect(log.slice(0, 2)).toEqual(["before feature", "before rule"]);
      expect(log.slice(-2)).toEqual(["after rule", "after feature"]);
    });
  });

  describe("with tags", () => {
    it("are matched against the rule's tags and the feature's", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      root.BeforeRule({ tags: "@r1" }, ({ rule }: any) => { log.push(`rule tag: ${rule.name}`); });
      root.BeforeRule({ tags: "@top" }, ({ rule }: any) => { log.push(`feature tag: ${rule.name}`); });
      root.BeforeRule({ tags: "@top and not @r1" }, ({ rule }: any) => { log.push(`excluded: ${rule.name}`); });
      root.AfterRule({ tags: "@other" }, ({ rule }: any) => { log.push(`never: ${rule.name}`); });
      root.Given("a step", () => undefined);
      await runFeature(root, FEATURE);
      expect(log).toEqual(["rule tag: one", "feature tag: one", "feature tag: two", "excluded: two"]);
    });
  });

  describe("and cleanup.add", () => {
    it("run when the rule ends, after its AfterRule hooks, last in first out, and before the next rule starts", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      root.BeforeRule(({ cleanup, rule }: any) => {
        cleanup.add("first", () => { log.push(`cleanup first ${rule.name}`); });
        cleanup.add("second", () => { log.push(`cleanup second ${rule.name}`); });
      });
      root.AfterRule(({ cleanup, rule }: any) => {
        log.push(`after rule ${rule.name}`);
        cleanup.add("late", () => { log.push(`cleanup late ${rule.name}`); });
      });
      root.AfterFeature(() => { log.push("after feature"); });
      root.BeforeRule(({ rule }: any) => { log.push(`before rule ${rule.name}`); });
      root.Given("a step", () => undefined);
      await runFeature(root, FEATURE);
      expect(log).toEqual([
        "before rule one", "after rule one", "cleanup late one", "cleanup second one", "cleanup first one",
        "before rule two", "after rule two", "cleanup late two", "cleanup second two", "cleanup first two",
        "after feature",
      ]);
    });

    it("run even when the AfterRule hook threw, and the failure is reported with the cleanups'", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      root.BeforeRule(({ cleanup }: any) => { cleanup.add("close the till", () => { log.push("till closed"); throw new Error("stuck"); }); });
      root.AfterRule(() => { throw new Error("count wrong"); });
      root.Given("a step", () => undefined);
      const failures = await runFeature(root, "Feature: F\n  Rule: r\n    Scenario: a\n      Given a step\n");
      expect(log).toEqual(["till closed"]);
      // The AfterRule failure is the rule's failure; the cleanup ran, and its own failure is reported too.
      expect(failures.join("\n")).toContain("count wrong");
      expect(failures.join("\n")).toContain('cleanup "close the till" failed: stuck');
    });

    it("are only run by the executor for a feature that has a rule hook", () => {
      const root = defineSuite({});
      root.BeforeFeature(() => undefined);
      root.Given("a step", () => undefined);
      const meta = readNode(root) as NodeMeta;
      const registrations = getRegistry().registrations;
      const plain = createTreeEnvironment({ feature: { name: "F", tags: [], uri: "f.feature" }, node: meta.path, chain: chainOf(meta), steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[], hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[] });
      const types = (built: typeof plain): string[] => [...(built.environment as any).getPlan().hooksById.values()].map((hook: any) => hook.type);
      expect(types(plain)).not.toContain("afterRule");
      root.BeforeRule(() => undefined);
      const withRule = createTreeEnvironment({ feature: { name: "F", tags: [], uri: "f.feature" }, node: meta.path, chain: chainOf(meta), steps: [], hooks: getRegistry().registrations.filter((entry) => entry.kind === "hook") as HookRegistration[] });
      expect(types(withRule).filter((type) => type === "afterRule")).toHaveLength(1);
    });
  });

  describe("and fixtures", () => {
    it("read feature-scoped fixtures, built once for the feature and shared with its rules", async () => {
      const log: string[] = [];
      let built = 0;
      const root = defineSuite({
        fixtures: ({ fixture }: any) => ({
          menu: fixture(({ cleanup }: any) => { built += 1; cleanup.add("menu", () => { log.push("menu down"); }); return `menu ${built}`; }, { scope: "feature" }),
        }),
      } as never);
      root.BeforeFeature(({ app }: any) => { log.push(`feature ${app.menu}`); });
      root.BeforeRule(({ app, rule }: any) => { log.push(`${rule.name} ${app.menu}`); });
      root.AfterFeature(() => { log.push("after feature"); });
      root.Given("a step", () => undefined);
      expect(await runFeature(root, FEATURE)).toEqual([]);
      expect(log).toEqual(["feature menu 1", "one menu 1", "two menu 1", "after feature", "menu down"]);
    });

    it("read worker and run fixtures too", async () => {
      const seen: string[] = [];
      const root = defineSuite({
        fixtures: ({ fixture }: any) => ({ db: fixture(() => "db", { scope: "worker" }), licence: fixture(() => "licence", { scope: "run" }) }),
      } as never);
      root.BeforeRule(({ app }: any) => { seen.push(`${app.db} ${app.licence}`); });
      root.Given("a step", () => undefined);
      expect(await runFeature(root, FEATURE)).toEqual([]);
      expect(seen).toEqual(["db licence", "db licence"]);
    });

    it("cannot read a scenario fixture: AM2513, and the rule's scenarios do not run", async () => {
      const ran: string[] = [];
      const root = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
      root.BeforeRule(({ app }: any) => void app.till);
      root.AfterRule(() => { ran.push("after rule"); });
      root.Given("a step", () => { ran.push("step"); });
      const failures = await runFeature(root, "Feature: F\n  Rule: r\n    Scenario: a\n      Given a step\n");
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain("AM2513");
      expect(failures[0]).toContain("till");
      expect(ran).toEqual(["after rule"]);
    });
  });

  describe("and state", () => {
    it("is not there: reading it throws AM2510, naming the rule hooks", async () => {
      const root = defineSuite({ state: { order: slot<number>() } });
      root.BeforeRule(({ state }: any) => state.order);
      root.Given("a step", () => undefined);
      const failures = await runFeature(root, "Feature: F\n  Rule: r\n    Scenario: a\n      Given a step\n");
      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain("AM2510");
      expect(failures[0]).toContain('state was read in a BeforeFeature, AfterFeature, BeforeRule or AfterRule hook of "root"');
    });
  });

  describe("that fail", () => {
    const SINGLE = "Feature: F\n  Rule: r\n    Scenario: a\n      Given a step\n  Rule: s\n    Scenario: b\n      Given a step\n";

    it("fail the rule's scenarios, still run every AfterRule hook and the AfterFeature hooks, and leave the next rule alone", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      root.BeforeRule({ name: "open the till" }, ({ rule }: any) => {
        log.push(`before ${rule.name}`);
        if (rule.name === "r") {
          throw new Error("till stuck");
        }
      });
      root.BeforeRule({ name: "never" }, ({ rule }: any) => { log.push(`second before ${rule.name}`); });
      root.AfterRule({ name: "first" }, ({ rule }: any) => { log.push(`after ${rule.name}`); throw new Error("count wrong"); });
      root.AfterRule({ name: "second" }, ({ rule }: any) => { log.push(`second after ${rule.name}`); });
      root.AfterFeature(() => { log.push("after feature"); });
      root.Given("a step", () => { log.push("step"); });
      const failures = await runFeature(root, SINGLE);
      expect(log).toEqual([
        "before r", "second after r", "after r",
        "before s", "second before s", "step", "second after s", "after s",
        "after feature",
      ]);
      expect(failures.filter((failure) => failure.includes("till stuck"))).toHaveLength(1);
      expect(failures.filter((failure) => failure.includes("count wrong"))).toHaveLength(2);
    });

    it("fail as a hook that overran: the kind, the name and the author's line", async () => {
      const root = defineSuite({});
      root.BeforeRule({ name: "x", timeout: 20 }, () => new Promise((resolve) => setTimeout(resolve, 300)));
      root.AfterRule({ timeout: "20ms" }, () => new Promise((resolve) => setTimeout(resolve, 300)));
      root.Given("a step", () => undefined);
      const failures = await runFeature(root, "Feature: F\n  Rule: r\n    Scenario: a\n      Given a step\n");
      expect(failures.map((failure) => failure.replace(/^.*?: /, ""))).toEqual([
        `BeforeRule hook "x" (${placeOf(0)}) timed out after 20ms`,
        `AfterRule hook (${placeOf(1)}) timed out after 20ms`,
      ]);
    });
  });
});
