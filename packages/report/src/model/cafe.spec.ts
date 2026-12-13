import { describe, expect, it } from "vitest";

import { fixturePath, fixtureRun } from "../__tests__/helpers.js";
import { readReport } from "../build.js";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "../app/media-types.js";

// The run `autometa run --standalone --format messages` wrote for examples/suite-tree-cafe, kept as it was.
const run = fixtureRun("cafe-run.ndjson");

describe("the cafe example run, as Autometa wrote it", () => {
  it("has every scenario, and only one of them is not green", () => {
    expect(run.finished).toBe(true);
    expect(run.scenarios).toHaveLength(48);
    expect(run.totals).toMatchObject({
      passed: 47,
      pending: 1,
      failed: 0,
      skipped: 0,
    });
    expect(run.problems).toEqual([]);
  });

  it("takes the pending scenario's reason from its outcome record", () => {
    const pending = run.scenarios.find(
      (scenario) => scenario.status === "pending"
    );
    expect(pending?.outcome?.reason).toContain("CAFE_GOLD_CARD");
  });

  it("keeps the HTTP exchange records on their steps", () => {
    const records = Object.values(run.attachments).filter(
      (attachment) => attachment.mediaType === HTTP_EXCHANGE_MEDIA_TYPE
    );
    expect(records.length).toBeGreaterThan(10);
    const first = JSON.parse(records[0]?.body ?? "{}") as Record<
      string,
      unknown
    >;
    expect(first).toMatchObject({ version: 1 });
    expect(typeof first.method).toBe("string");
    expect(typeof first.durationMs).toBe("number");
  });

  it("has one Rule feature, and every scenario sits in a feature", () => {
    expect(run.features.length).toBeGreaterThan(10);
    expect(
      run.scenarios.every(
        (scenario) => run.features[scenario.featureIdx] !== undefined
      )
    ).toBe(true);
    expect(
      JSON.stringify(run.features.map((feature) => feature.tree))
    ).toContain('"kind":"rule"');
  });

  it("places features on the groups and modules of `autometa list --json`", async () => {
    const withProject = await readReport({
      messages: fixturePath("cafe-run.ndjson"),
      project: fixturePath("cafe-project.json"),
    });
    expect(withProject.nodes?.map((node) => node.id)).toEqual(
      expect.arrayContaining([
        "root",
        "api",
        "loyalty",
        "api/orders",
        "api/orders/refunds",
      ])
    );
    expect(
      withProject.nodes?.find((node) => node.id === "api/orders/refunds")
        ?.parent
    ).toBe("api/orders");
    expect(
      withProject.features.filter((feature) => feature.node === undefined)
    ).toEqual([]);
    expect(
      withProject.features.some((feature) => feature.node === "loyalty/gold")
    ).toBe(true);
  });
});
