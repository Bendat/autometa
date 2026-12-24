import { describe, expect, it } from "vitest";

import { ALONE, UNDER, cafeWithPeriods, periodOf, requestBound } from "../__tests__/load-periods.js";
import { cafeLoad } from "../__tests__/load-summary.js";
import {
  chartBound,
  gateOf,
  leadOf,
  stoppedTheLoad,
  type LoadSummaryRecord,
} from "./load-summary.js";
import { periodsOf } from "./load-periods.js";

const rows = (record: LoadSummaryRecord) =>
  (periodsOf(record)?.rows ?? []).map((row) => [row.name, row.figures, row.path, row.failed]);

describe("comparing a load's periods (PF56)", () => {
  it("has nothing to show for a load without periods", () => {
    expect(periodsOf(cafeLoad())).toBeUndefined();
  });

  it("says the periods with their times, the baseline marked", () => {
    expect(periodsOf(cafeWithPeriods())?.line).toBe("Café alone 0:00-1:00 (baseline) · Under the feed 1:30-6:00");
  });

  it("compares each target with the baseline, past a period's bound first, then the worst change first", () => {
    expect(rows(cafeWithPeriods())).toEqual([
      ["createOrder", "p95 200 ms → 240 ms (×1.2)", `Request · ${ALONE} → ${UNDER}`, true],
      ["listMenu", "p95 120 ms → 480 ms (×4.0)", `Request · ${ALONE} → ${UNDER}`, false],
      ["Order a coffee", "p95 500 ms → 1.00 s (×2.0)", `Scenario · ${ALONE} → ${UNDER}`, false],
      ["Read the menu", "p95 100 ms → 90 ms (×0.9) · errors 0 → 3", `Scenario · ${ALONE} → ${UNDER}`, false],
    ]);
    const [failed, fastest] = periodsOf(cafeWithPeriods())?.rows ?? [];
    expect(fastest?.chip).toBeUndefined();
    expect(failed?.chip).toMatchObject({ kind: "Failed", measure: "request p95", figure: "240 ms", tone: "fail" });
  });

  it("keeps a target past its bound among the five shown, however little it changed", () => {
    const after = { a: 101, b: 700, c: 600, d: 500, e: 400, f: 300 };
    const record = cafeWithPeriods({
      periods: [
        periodOf(ALONE, 0, 60_000, { baseline: true, operations: Object.fromEntries(Object.keys(after).map((key) => [key, 100])) }),
        periodOf(UNDER, 90_000, 360_000, { operations: after }),
      ],
      thresholds: [requestBound(UNDER, "a", 100, 101)],
    });
    expect(rows(record).slice(0, 5).map(([name]) => name)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("reads a target by the metric its bound is on, a failed period's first", () => {
    const record = cafeWithPeriods({
      thresholds: [
        { target: "operation", name: "listMenu", metric: "max", bound: "< 1s", comparison: "<", figure: 1000, measured: 480, passed: true },
      ],
    });
    expect(rows(record)[0]?.[1]).toBe("max 120 ms → 480 ms (×4.0)");
  });

  it("puts a target measured on one side only last, and says which was not measured", () => {
    const record = cafeWithPeriods({
      periods: [
        periodOf(ALONE, 0, 60_000, { baseline: true, operations: { listMenu: 120 } }),
        periodOf(UNDER, 90_000, 360_000, { operations: { createOrder: 240, listMenu: 110 } }),
      ],
      thresholds: [],
    });
    expect(rows(record).map(([name, figures]) => [name, figures])).toEqual([
      ["listMenu", "p95 120 ms → 110 ms (×0.9)"],
      ["createOrder", "p95 not measured → 240 ms"],
    ]);
  });

  it("leads each target with the period that changed most, and keeps the others under it", () => {
    const record = cafeWithPeriods({
      periods: [
        periodOf(ALONE, 0, 60_000, { baseline: true, operations: { listMenu: 100 } }),
        periodOf("Lunch", 60_000, 90_000, { operations: { listMenu: 150 } }),
        periodOf(UNDER, 90_000, 360_000, { operations: { listMenu: 400 } }),
      ],
      thresholds: [],
    });
    const [row] = periodsOf(record)?.rows ?? [];
    expect([row?.figures, row?.path]).toEqual(["p95 100 ms → 400 ms (×4.0)", `Request · ${ALONE} → ${UNDER}`]);
    expect(row?.others).toEqual([{ path: `${ALONE} → Lunch`, figures: "p95 100 ms → 150 ms (×1.5)" }]);
  });

  it("sets each period's figures side by side when none is the baseline, comparing nothing, failed first", () => {
    const record = cafeWithPeriods({
      periods: [
        periodOf(ALONE, 0, 60_000, { operations: { createOrder: 200, listMenu: 120 } }),
        periodOf(UNDER, 90_000, 360_000, { operations: { createOrder: 240, listMenu: [480, 2] } }),
      ],
    });
    expect(rows(record)).toEqual([
      ["createOrder", `${ALONE} p95 200 ms · ${UNDER} p95 240 ms`, "Request", true],
      ["listMenu", `${ALONE} p95 120 ms · ${UNDER} p95 480 ms, 2 errors`, "Request", false],
    ]);
  });

  it("names a step by its words, and the whole run only when a threshold bounds its time", () => {
    const record = cafeWithPeriods({
      periods: [
        periodOf(ALONE, 0, 60_000, {
          baseline: true,
          scenarios: { "Order a coffee": 500, "Read the menu": 100 },
          steps: { "I read the menu": 80 },
        }),
        periodOf(UNDER, 90_000, 360_000, {
          scenarios: { "Order a coffee": 500, "Read the menu": 100 },
          steps: { "I read the menu": 160 },
        }),
      ],
      thresholds: [
        { target: "run", metric: "p95", bound: "< 2s", comparison: "<", figure: 2000, measured: 500, passed: true, period: UNDER },
      ],
    });
    expect(rows(record).map(([name, figures, path]) => [name, figures, path])).toEqual([
      ["When I read the menu", "p95 80 ms → 160 ms (×2.0)", `Step in Read the menu · ${ALONE} → ${UNDER}`],
      ["Whole run", "p95 500 ms → 500 ms (×1.0)", `Run · ${ALONE} → ${UNDER}`],
      ["Order a coffee", "p95 500 ms → 500 ms (×1.0)", `Scenario · ${ALONE} → ${UNDER}`],
      ["Read the menu", "p95 100 ms → 100 ms (×1.0)", `Scenario · ${ALONE} → ${UNDER}`],
    ]);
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
