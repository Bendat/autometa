import type { ProjectModel, ProjectPlan } from "@autometa/project/pure";
import { describe, expect, it } from "vitest";

import { buildStepsReport, formatStepsText } from "./report";

/** A model and a plan with just what the report reads: two definitions of one step, one of them from a step pack. */
const model = {
  profile: { name: "default" },
  selection: { groups: [], modules: [], paths: [] },
  diagnostics: [],
  nodes: [],
  steps: {
    own: { id: "own", keyword: "Given", expression: { kind: "cucumber", source: "an order for {word}" }, node: "shop", source: { file: "groups/shop/steps.ts", line: 3 } },
    packed: {
      id: "packed",
      keyword: "Given",
      expression: { kind: "cucumber", source: "an order for {word}" },
      node: "shop",
      pack: "order-steps",
      source: { file: "packs/order-steps.ts", line: 4 },
    },
  },
} as unknown as ProjectModel;

const plan = {
  wholeProject: true,
  scenarios: [],
  unused: [],
  limits: [],
  diagnostics: [
    { code: "AM2102", severity: "error", uri: "groups/shop/cart/order.feature", line: 3, step: "Given an order for latte", node: "shop/cart", message: "ambiguous", candidates: ["own", "packed"] },
  ],
} as unknown as ProjectPlan;

describe("the steps report and a step pack", () => {
  it("names the pack of a definition in the JSON report, and not for one a node wrote itself", () => {
    const report = buildStepsReport(model, plan);
    expect(report.ambiguous[0]?.candidates?.map((candidate) => candidate.pack)).toEqual([undefined, "order-steps"]);
    expect(report.ambiguous[0]?.candidates?.[0]).not.toHaveProperty("pack");
  });

  it("names the pack in the text report", () => {
    const text = formatStepsText(buildStepsReport(model, plan));
    expect(text).toContain("[shop, pack order-steps]");
    expect(text).toContain("[shop]  groups/shop/steps.ts:3");
  });

  it("shows a node's title in the text report with its name in brackets (D-183), and keeps the name in the JSON", () => {
    const titled = {
      ...model,
      nodes: [{ id: "shop", kind: "group", name: "shop", title: "Shop front", selected: true, files: { steps: [], features: [] } }],
    } as unknown as ProjectModel;
    const report = buildStepsReport(titled, plan);
    const text = formatStepsText(report);
    expect(text).toContain("[Shop front (shop), pack order-steps]");
    expect(text).toContain("[Shop front (shop)]  groups/shop/steps.ts:3");
    expect(report.ambiguous[0]?.candidates?.[0]).toMatchObject({ node: "shop" });
  });

  it("names an untitled node by its id even when it is named like an Object property", () => {
    const titled = {
      ...model,
      nodes: [{ id: "shop", kind: "group", name: "shop", title: "Shop front", selected: true, files: { steps: [], features: [] } }],
    } as unknown as ProjectModel;
    // Another node, untitled, whose id is an Object.prototype name: its definitions must not pick up an inherited value.
    const report = JSON.parse(
      JSON.stringify(buildStepsReport(titled, plan)).replaceAll('"node":"shop"', '"node":"toString"')
    ) as ReturnType<typeof buildStepsReport>;
    const text = formatStepsText(report);
    expect(text).toContain("[toString, pack order-steps]");
    expect(text).not.toContain("function");
  });
});
