import { parseGherkin } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { createFeatureScopePlan, type RcPlan, type RcStep } from "../rc";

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
