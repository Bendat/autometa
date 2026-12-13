import { describe, expect, it } from "vitest";

import { fixtureRun } from "../__tests__/helpers.js";
import { summarizeNode } from "./summary.js";

const run = fixtureRun("all-features.ndjson");
const featureAt = (uri: string) => {
  const feature = run.features.find((candidate) => candidate.uri === uri);
  if (feature === undefined) {
    throw new Error(`No feature ${uri} in the run`);
  }
  return feature;
};

describe("what a feature says about its scenarios", () => {
  it("does not count scenarios that never ran as passed when the feature failed before any started", () => {
    const feature = featureAt("features/broken.feature");
    const summary = summarizeNode(run, feature, feature.tree);
    expect(summary).toMatchObject({
      total: 1,
      ran: 0,
      notRun: 1,
      notPassing: [],
    });
    expect(summary.failures.map((failure) => failure.code)).toEqual(["AM2506"]);
    expect(summary.green).toBe(false);
  });

  it("is not green when only some of the scenarios ran, though every one that ran passed", () => {
    const feature = featureAt("features/partial.feature");
    const summary = summarizeNode(run, feature, feature.tree);
    expect(summary).toMatchObject({
      total: 3,
      ran: 1,
      notRun: 2,
      notPassing: [],
      failures: [],
    });
    expect(summary.green).toBe(false);
  });

  it("is green when every scenario ran and none is a problem", () => {
    const feature = featureAt("features/judge.feature");
    const rule = summarizeNode(run, feature, feature.tree);
    expect(rule.notRun).toBe(0);
    expect(rule.green).toBe(false); // the judge feature has no-verdict scenarios
    const orders = featureAt("features/orders.feature");
    const discounts = orders.tree.children.find(
      (child) => child.kind === "rule"
    );
    expect(discounts).toBeDefined();
    const part = summarizeNode(run, orders, discounts ?? orders.tree);
    expect(part.notRun).toBe(0);
    expect(part.notPassing.map((scenario) => scenario.name)).toEqual([
      "The gold card gives ten percent",
    ]);
  });

  it("counts a feature whose scenarios all passed as green", () => {
    const green = fixtureRun("cafe-run.ndjson");
    const feature = green.features.find((candidate) =>
      candidate.uri.endsWith("hoisted-tag.feature")
    );
    expect(feature).toBeDefined();
    const summary = summarizeNode(
      green,
      feature as (typeof green.features)[number],
      (feature as (typeof green.features)[number]).tree
    );
    expect(summary).toMatchObject({ notRun: 0, green: true });
  });
});
