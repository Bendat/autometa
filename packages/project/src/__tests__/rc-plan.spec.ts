import { parseGherkin } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { createFeatureScopePlan, orderHooksByRank, type RcHook, type RcPlan, type RcStep } from "../rc";

const step = (id: string): RcStep => ({ id, keyword: "Given", expression: id });

const basePlan = (extra: Partial<RcPlan> = {}): RcPlan => ({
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

describe("hook order (D-53 item 5)", () => {
  const hook = (id: string, file?: string): RcHook => ({ id, type: "beforeScenario", ...(file ? { source: { file } } : {}) });
  const rankByFolder = (entry: RcHook): number => (entry.source?.file?.startsWith("module/") ? 2 : entry.source?.file?.startsWith("group/") ? 1 : 0);

  it("sorts by rank and keeps registration order within a rank", () => {
    const hooks = [hook("m1", "module/a.ts"), hook("g1", "group/a.ts"), hook("r1", "root.ts"), hook("m2", "module/b.ts"), hook("g2", "group/b.ts")];
    expect(orderHooksByRank(hooks, rankByFolder).map((entry) => entry.id)).toEqual(["r1", "g1", "g2", "m1", "m2"]);
  });

  it("orders the root scope's hooks in the feature plan, and leaves them alone without a rank", () => {
    const hooks = [hook("m", "module/a.ts"), hook("g", "group/a.ts"), hook("r", "root.ts")];
    const base = basePlan({ root: { ...basePlan().root, hooks } });
    const ranked = createFeatureScopePlan(feature, base, { visible: [], restrictSteps: false, hookRank: rankByFolder });
    expect((ranked.root.hooks as RcHook[]).map((entry) => entry.id)).toEqual(["r", "g", "m"]);
    const plain = createFeatureScopePlan(feature, base, { visible: [], restrictSteps: false });
    expect((plain.root.hooks as RcHook[]).map((entry) => entry.id)).toEqual(["m", "g", "r"]);
  });
});
