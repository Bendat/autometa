import { parseGherkin } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { createFeatureScopePlan, orderHooksByRank, withStableIds, type RunHook, type RunPlan, type RunScope, type RunStep } from "../run";

const step = (id: string): RunStep => ({ id, keyword: "Given", expression: id });

const basePlan = (extra: Partial<RunPlan> = {}): RunPlan => ({
  root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
  stepsById: new Map([step("a"), step("b"), step("c")].map((entry) => [entry.id, entry])),
  hooksById: new Map(),
  scopesById: new Map(),
  ...extra,
});

const feature = parseGherkin(`@top
Feature: Plans
  Scenario: Plain
    Given a

  Scenario Outline: Outlined
    Given <x>
    Examples:
      | x |
      | a |

  Rule: A rule
    Scenario: Inside
      Given b
`);
feature.uri = "features/plans.feature";

describe("createFeatureScopePlan", () => {
  it("adds the feature, its rules and its scenarios, each seeing exactly the visible steps", () => {
    const visible = [step("b"), step("a")];
    const plan = createFeatureScopePlan(feature, basePlan(), { visible, restrictSteps: false });

    const added = plan.root.children.at(-1);
    expect(added).toMatchObject({ id: "features/plans.feature", kind: "feature", name: "Plans", tags: ["@top"] });
    expect(added?.steps).toBe(visible);
    expect(added?.children.map((child) => [child.kind, child.name])).toEqual([
      ["scenario", "Plain"],
      ["scenarioOutline", "Outlined"],
      ["rule", "A rule"],
    ]);
    const rule = added?.children.find((child) => child.kind === "rule");
    expect(rule?.children.map((child) => [child.kind, child.name, child.steps])).toEqual([["scenario", "Inside", visible]]);
    expect(plan.scopesById.get("features/plans.feature")).toBe(added);
    expect(plan.scopesById.get("root")).toBe(plan.root);
    expect(plan.stepsById.size).toBe(3);
  });

  it("cuts stepsById down to the visible steps when asked", () => {
    const plan = createFeatureScopePlan(feature, basePlan(), { visible: [step("a"), step("c")], restrictSteps: true });
    expect([...plan.stepsById.keys()]).toEqual(["a", "c"]);
  });

  it("keeps the world factory, the parameter registry and the hooks of the base plan", () => {
    const worldFactory = () => ({});
    const parameterRegistry = { lookupByTypeName: () => undefined };
    const hooksById = new Map([["h", { id: "h", type: "beforeScenario" }]]);
    const plan = createFeatureScopePlan(feature, basePlan({ worldFactory, parameterRegistry, hooksById }), {
      visible: [],
      restrictSteps: false,
    });
    expect(plan.worldFactory).toBe(worldFactory);
    expect(plan.parameterRegistry).toBe(parameterRegistry);
    expect(plan.hooksById).toBe(hooksById);
  });

  it("names the feature scope by name when the feature has no uri", () => {
    const { uri: _uri, ...unnamed } = feature as { uri?: string } & typeof feature;
    const plan = createFeatureScopePlan(unnamed, basePlan(), { visible: [], restrictSteps: false });
    expect(plan.root.children.at(-1)?.id).toBe("Plans");
  });
});

describe("withStableIds", () => {
  const hook = (id: string): RunHook => ({ id, type: "BeforeScenario" });
  const scope = (id: string, steps: RunStep[], hooks: RunHook[], children: RunScope[] = []): RunScope => ({
    id,
    kind: "feature",
    name: id,
    mode: "default",
    tags: [],
    steps,
    hooks,
    children,
    pending: false,
  });

  it("re-keys steps and hooks with the ids it is given, in every scope and in the lookup tables", () => {
    const a = step("step-1");
    const before = hook("hook-1");
    const inner = scope("inner", [a], [before]);
    const plan: RunPlan = {
      root: scope("root", [a], [before], [inner]),
      stepsById: new Map([[a.id, a]]),
      hooksById: new Map([[before.id, before]]),
      scopesById: new Map([["inner", inner]]),
    };

    const stable = withStableIds(plan, { step: () => "3f9a1c0b7d21", hook: () => "a41c88e02f6d" });

    expect([...stable.stepsById.keys()]).toEqual(["3f9a1c0b7d21"]);
    expect([...stable.hooksById.keys()]).toEqual(["a41c88e02f6d"]);
    expect(stable.root.steps.map((entry) => entry.id)).toEqual(["3f9a1c0b7d21"]);
    expect(stable.root.children[0]?.hooks.map((entry) => (entry as RunHook).id)).toEqual(["a41c88e02f6d"]);
    // The builder's own plan keeps its ids.
    expect(a.id).toBe("step-1");
    expect([...plan.stepsById.keys()]).toEqual(["step-1"]);
  });

  it("keeps a definition the ids do not name, or that already has its id, as it is", () => {
    const named = step("same");
    const unnamed = step("step-2");
    const kept = hook("hook-2");
    const plan: RunPlan = {
      root: scope("root", [named, unnamed], [kept]),
      stepsById: new Map([
        [named.id, named],
        [unnamed.id, unnamed],
      ]),
      hooksById: new Map([[kept.id, kept]]),
      scopesById: new Map(),
    };

    const stable = withStableIds(plan, {
      step: (entry) => (entry === named ? "same" : undefined),
      hook: () => undefined,
    });

    expect(stable.stepsById.get("same")).toBe(named);
    expect(stable.stepsById.get("step-2")).toBe(unnamed);
    expect(stable.hooksById.get("hook-2")).toBe(kept);
  });

  it("replaces the call site a definition reports with the one it is given, and copies it only then", () => {
    const registered = step("step-1");
    const untouched = step("step-2");
    const before = hook("hook-1");
    const plan: RunPlan = {
      root: scope("root", [registered, untouched], [before]),
      stepsById: new Map([
        [registered.id, registered],
        [untouched.id, untouched],
      ]),
      hooksById: new Map([[before.id, before]]),
      scopesById: new Map(),
    };

    const stable = withStableIds(plan, {
      step: () => undefined,
      hook: () => undefined,
      stepSource: (entry) => (entry === registered ? { file: "steps.ts", line: 7 } : undefined),
      hookSource: () => ({ file: "hooks.ts", line: 3 }),
    });

    expect(stable.stepsById.get("step-1")).toMatchObject({ source: { file: "steps.ts", line: 7 } });
    expect(stable.root.steps[0]).toBe(stable.stepsById.get("step-1"));
    expect(stable.stepsById.get("step-2")).toBe(untouched);
    expect(stable.hooksById.get("hook-1")?.source).toEqual({ file: "hooks.ts", line: 3 });
    // The builder's own plan is not changed.
    expect(registered.source).not.toEqual({ file: "steps.ts", line: 7 });
  });

  it("copies a scope the tree does not reach as it was, and tolerates a scope with no lists", () => {
    const orphan = scope("orphan", [], []);
    const bare = { id: "root", kind: "root", name: "root", mode: "default", tags: [], pending: false } as unknown as RunScope;
    const plan: RunPlan = {
      root: bare,
      stepsById: new Map(),
      hooksById: new Map(),
      scopesById: new Map([["orphan", orphan]]),
    };

    const stable = withStableIds(plan, { step: () => undefined, hook: () => undefined });

    expect(stable.scopesById.get("orphan")).toBe(orphan);
    expect(stable.root.steps).toEqual([]);
    expect(stable.root.hooks).toEqual([]);
    expect(stable.root.children).toEqual([]);
  });
});

describe("hook order (D-53 item 5)", () => {
  const hook = (id: string, file?: string): RunHook => ({ id, type: "beforeScenario", ...(file ? { source: { file } } : {}) });
  const rankByFolder = (entry: RunHook): number => (entry.source?.file?.startsWith("module/") ? 2 : entry.source?.file?.startsWith("group/") ? 1 : 0);

  it("sorts by rank and keeps registration order within a rank", () => {
    const hooks = [hook("m1", "module/a.ts"), hook("g1", "group/a.ts"), hook("r1", "root.ts"), hook("m2", "module/b.ts"), hook("g2", "group/b.ts")];
    expect(orderHooksByRank(hooks, rankByFolder).map((entry) => entry.id)).toEqual(["r1", "g1", "g2", "m1", "m2"]);
  });

  it("orders the root scope's hooks in the feature plan, and leaves them alone without a rank", () => {
    const hooks = [hook("m", "module/a.ts"), hook("g", "group/a.ts"), hook("r", "root.ts")];
    const base = basePlan({ root: { ...basePlan().root, hooks } });
    const ranked = createFeatureScopePlan(feature, base, { visible: [], restrictSteps: false, hookRank: rankByFolder });
    expect((ranked.root.hooks as RunHook[]).map((entry) => entry.id)).toEqual(["r", "g", "m"]);
    const plain = createFeatureScopePlan(feature, base, { visible: [], restrictSteps: false });
    expect((plain.root.hooks as RunHook[]).map((entry) => entry.id)).toEqual(["m", "g", "r"]);
  });
});

describe("a feature and a plan with nothing optional filled in", () => {
  it("names each scope after what it is, with no tags, and skips what is neither scenario nor rule", () => {
    const bare = {
      name: "Bare",
      elements: [
        { name: "Alone", steps: [] },
        { name: "Grouped", elements: [{ name: "Inside", steps: [] }, { name: "a background" }] },
        { name: "a background" },
      ],
    };
    const plan = createFeatureScopePlan(bare as never, basePlan(), { visible: [], restrictSteps: false });
    const added = plan.root.children.at(-1);

    expect(added).toMatchObject({ id: "Bare", tags: [] });
    expect(added?.children.map((child) => [child.id, child.tags])).toEqual([
      ["Alone", []],
      ["Grouped", []],
    ]);
    expect(added?.children.at(-1)?.children.map((child) => child.id)).toEqual(["Inside"]);
  });

  it("takes a feature with no elements, and a scope with no steps, hooks or children", () => {
    const plan = createFeatureScopePlan({ name: "Empty" } as never, basePlan(), { visible: [], restrictSteps: false });
    expect(plan.root.children.at(-1)?.children).toEqual([]);

    const sparse = basePlan({ root: { id: "root", kind: "root", name: "root" } as never });
    const stable = withStableIds(sparse, { step: () => undefined, hook: () => undefined });
    expect(stable.root).toMatchObject({ steps: [], hooks: [], children: [] });
  });
});
