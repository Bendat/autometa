import { createHash } from "node:crypto";

import type { Envelope } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import { toHistoryPoint } from "./history.js";
import { readRun } from "./ingest.js";

/**
 * D-196: the rule's name joins a scenario's history key only when two scenarios of the feature share
 * the scenario's name, which is when a quarantine entry needs `rule` to name it (D-128).
 */
const URI = "features/pay.feature";

/** The key every scenario had before the rule could join it, so a history written then still reads. */
const before = (name: string): string =>
  createHash("sha1").update(`${URI}#${name}`).digest("hex").slice(0, 14);

interface Spec {
  name: string;
  rule?: string;
  tags?: string[];
  /** For an outline: the `method` cell of each row. */
  rows?: string[];
  /** False for a scenario the run did not select: it is in the document only. */
  run?: boolean;
}

const location = { line: 1, column: 1 };
const tagsOf = (spec: Spec) =>
  (spec.tags ?? []).map((name) => ({ name, id: name, location }));

function envelopes(specs: readonly Spec[]): Envelope[] {
  const children: unknown[] = [];
  const rules = new Map<string, unknown[]>();
  const out: unknown[] = [];
  specs.forEach((spec, at) => {
    const rows = (spec.rows ?? []).map((cell, row) => ({
      id: `s${at}-r${row}`,
      location,
      cells: [{ location, value: cell }],
    }));
    const scenario = {
      id: `s${at}`,
      name: spec.name,
      keyword: "Scenario",
      description: "",
      location,
      tags: tagsOf(spec),
      steps: [],
      examples: spec.rows
        ? [
            {
              id: `s${at}-e`,
              name: "",
              keyword: "Examples",
              description: "",
              location,
              tags: [],
              tableHeader: { id: `s${at}-h`, location, cells: [{ location, value: "method" }] },
              tableBody: rows,
            },
          ]
        : [],
    };
    if (spec.rule === undefined) {
      children.push({ scenario });
    } else {
      let inner = rules.get(spec.rule);
      if (!inner) {
        inner = [];
        rules.set(spec.rule, inner);
        children.push({
          rule: { id: `rule-${at}`, name: spec.rule, keyword: "Rule", description: "", location, tags: [], children: inner },
        });
      }
      inner.push({ scenario });
    }
    if (spec.run === false) {
      return;
    }
    for (const row of spec.rows ? rows.map((each) => each.id) : [undefined]) {
      const id = `p${at}-${row ?? ""}`;
      out.push(
        { pickle: { id, uri: URI, name: spec.name, language: "en", steps: [], tags: tagsOf(spec), astNodeIds: row ? [scenario.id, row] : [scenario.id] } },
        { testCase: { id: `tc-${id}`, pickleId: id, testSteps: [] } },
        { testCaseStarted: { id: `tcs-${id}`, testCaseId: `tc-${id}`, attempt: 0, timestamp: { seconds: 1, nanos: 0 } } },
        { testCaseFinished: { testCaseStartedId: `tcs-${id}`, willBeRetried: false, timestamp: { seconds: 2, nanos: 0 } } }
      );
    }
  });
  return [
    { gherkinDocument: { uri: URI, comments: [], feature: { name: "Pay", keyword: "Feature", language: "en", description: "", location, tags: [], children } } },
    ...out,
  ] as unknown as Envelope[];
}

const keys = (specs: readonly Spec[]): string[] =>
  readRun(envelopes(specs)).scenarios.map((scenario) => scenario.key);

describe("a history key of scenarios that share a name", () => {
  it("is unchanged for a name no other scenario of the feature has, in a Rule or not", () => {
    expect(
      keys([{ name: "Pay" }, { name: "Refund", rule: "Vouchers" }])
    ).toEqual([before("Pay"), before("Refund")]);
  });

  it("holds the rule's name for a name two Rules share, and neither takes the old merged history", () => {
    const [cards, vouchers] = keys([
      { name: "Pay", rule: "Cards" },
      { name: "Pay", rule: "Vouchers" },
    ]);
    expect(cards).not.toBe(vouchers);
    for (const key of [cards, vouchers]) {
      expect(key).toMatch(/^[0-9a-f]{14}$/u);
      expect(key).not.toBe(before("Pay"));
    }
  });

  it("does not move when a Rule moves above another", () => {
    const [cards, vouchers] = keys([
      { name: "Pay", rule: "Cards" },
      { name: "Pay", rule: "Vouchers" },
    ]);
    expect(
      keys([
        { name: "Pay", rule: "Vouchers" },
        { name: "Pay", rule: "Cards" },
      ])
    ).toEqual([vouchers, cards]);
  });

  it("counts a scenario of the feature the run left out", () => {
    const both = keys([
      { name: "Pay", rule: "Cards" },
      { name: "Pay", rule: "Vouchers" },
    ]);
    expect(
      keys([
        { name: "Pay", rule: "Cards", run: false },
        { name: "Pay", rule: "Vouchers" },
      ])
    ).toEqual([both[1]]);
  });

  it("leaves a scenario outside every Rule with the key it had", () => {
    const [outside, inside] = keys([{ name: "Pay" }, { name: "Pay", rule: "Cards" }]);
    expect(outside).toBe(before("Pay"));
    expect(inside).not.toBe(before("Pay"));
    expect(inside).not.toContain("~");
  });

  it("numbers two that share the rule and the name, which nothing tells apart", () => {
    const [first, second] = keys([
      { name: "Pay", rule: "Cards" },
      { name: "Pay", rule: "Cards" },
    ]);
    expect(second).toBe(`${first}~2`);
  });

  it("does not add the rule to a key an @id: tag gives", () => {
    const [tagged] = keys([
      { name: "Pay", rule: "Cards", tags: ["@id:pay-card"] },
      { name: "Pay", rule: "Vouchers" },
    ]);
    expect(tagged).toBe(
      createHash("sha1").update("id:pay-card").digest("hex").slice(0, 14)
    );
  });

  it("reads an empty @id: as no id, as verify does", () => {
    expect(keys([{ name: "Pay", tags: ["@id:"] }])).toEqual([before("Pay")]);
  });

  it("adds the rule under an outline row's cells too", () => {
    const [cards, vouchers] = keys([
      { name: "Pay by <method>", rule: "Cards", rows: ["visa"] },
      { name: "Pay by <method>", rule: "Vouchers", rows: ["visa"] },
    ]);
    expect(cards?.split(".")[1]).toBe(vouchers?.split(".")[1]);
    expect(cards?.split(".")[0]).not.toBe(vouchers?.split(".")[0]);
    expect(vouchers).not.toContain("~");
  });

  it("writes those keys to a history point", () => {
    const run = readRun(
      envelopes([
        { name: "Pay", rule: "Cards" },
        { name: "Pay", rule: "Vouchers" },
        { name: "Refund" },
      ])
    );
    const written = Object.keys(toHistoryPoint(run).scenarios);
    expect(written).toEqual(run.scenarios.map((scenario) => scenario.key));
    expect(written).toContain(before("Refund"));
    expect(written).not.toContain(before("Pay"));
  });
});
