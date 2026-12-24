import { describe, expect, it } from "vitest";

import { ALONE, UNDER, cafeWithPeriods, requestBound } from "../__tests__/load-periods.js";
import { cafeLoad } from "../__tests__/load-summary.js";
import {
  chartBound,
  gateOf,
  leadOf,
  stoppedTheLoad,
} from "./load-summary.js";
import { periodsOf } from "./load-periods.js";

// The words and the order are `@autometa/messages/internal`'s, and tested there: these check what the card makes of
// them, with figures read and written as the report does.
describe("the Periods card (PF56)", () => {
  it("has nothing to show for a load without periods", () => {
    expect(periodsOf(cafeLoad())).toBeUndefined();
  });

  it("takes the shared line and rows, with the report's figures, a chip and red only past a period's bound", () => {
    const card = periodsOf(cafeWithPeriods());
    expect(card?.line).toBe("Café alone 0:00-1:00 (baseline) · Under the feed 1:30-6:00");
    expect(card?.rows.map((row) => [row.name, row.figures, row.path, row.failed, row.mono])).toEqual([
      ["createOrder", "p95 200 ms → 240 ms (×1.2)", `Request · ${ALONE} → ${UNDER}`, true, true],
      ["listMenu", "p95 120 ms → 480 ms (×4.0)", `Request · ${ALONE} → ${UNDER}`, false, true],
      ["Order a coffee", "p95 500 ms → 1.00 s (×2.0)", `Scenario · ${ALONE} → ${UNDER}`, false, false],
      ["Read the menu", "p95 100 ms → 90 ms (×0.9) · errors 0 → 3", `Scenario · ${ALONE} → ${UNDER}`, false, false],
    ]);
    const [failed, held] = card?.rows ?? [];
    expect(failed?.chip).toMatchObject({ kind: "Failed", measure: "request p95", figure: "240 ms", tone: "fail" });
    expect(held?.chip).toBeUndefined();
  });
});

describe("a period's threshold elsewhere on the Load tab (PF56)", () => {
  const record = cafeWithPeriods();

  it("says its period in the gate line's path, and in the chip's detail", () => {
    const gate = gateOf(record);
    expect(gate.failed.map((row) => [row.name, row.path, row.chip.detail])).toEqual([
      ["createOrder", `Request · in ${UNDER}`, `createOrder p95 240 ms against < 230ms in ${UNDER}`],
    ]);
    expect(gate.held.map((row) => row.path)).toEqual(["Run · all iterations", `Request · in ${UNDER}`]);
  });

  it("is not drawn on a chart of the whole load's figures", () => {
    const bounded = cafeWithPeriods({
      thresholds: [
        { target: "scenario", name: "Order a coffee", metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, measured: 1200, passed: false, period: UNDER },
      ],
    });
    expect(chartBound(bounded, "scenario", "Order a coffee")).toBeUndefined();
  });

  it("leads with the period's figure, saying which it is and that the breakdown is the whole run's", () => {
    const [failed] = record.thresholds.filter((outcome) => !outcome.passed);
    if (!failed) throw new Error("expected a failed threshold");
    const lead = leadOf(record, failed);
    expect(lead.context).toBe(`Operation · the request, as the client timed it · in ${UNDER}`);
    expect(lead.note).toContain(`Judged on ${UNDER}; the breakdown below is of the whole run.`);
    const request = lead.groups.find((group) => group.title === `The request, in ${UNDER}`);
    expect(request?.items.map((item) => [item.path, item.figure])).toEqual([[undefined, "240 ms"]]);
  });

  it("is the one that stopped the load only when its period is too", () => {
    const stopped = cafeWithPeriods({
      stoppedBy: { target: "operation", name: "createOrder", metric: "p95", bound: "< 230ms", comparison: "<", figure: 230, period: UNDER, failingMs: 1000 },
    });
    const bound = requestBound(UNDER, "createOrder", 230, 240);
    expect(stoppedTheLoad(stopped, bound)).toBe(true);
    const { period: _period, ...wholeRun } = bound;
    expect(stoppedTheLoad(stopped, wholeRun)).toBe(false);
  });
});
