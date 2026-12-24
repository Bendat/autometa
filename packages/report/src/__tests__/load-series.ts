// The café over time: two groups, the feed starting late, two periods, two gated targets.
import type { LoadSummaryRecord, LoadSummarySeries } from "@autometa/messages";

import { cafeLoad, groupOf } from "./load-summary.js";
import { ALONE, UNDER, periodOf } from "./load-periods.js";

type Point = LoadSummarySeries["points"][number];

export const FIELDS: LoadSummarySeries["groupFields"] = ["arrivals", "completed", "errors", "dropped", "activeUsers"];
/** A group's counts in a window, as the record writes them: in the order of {@link FIELDS}. */
export const NOTHING: readonly number[] = [0, 0, 0, 0, 0];

/**
 * A minute of one-second windows: search runs all of it with 20 users, the feed (200 a second) from 0:20 to 0:50.
 * Window 30 has errors, window 31 dropped arrivals. The p95 of searchMenu climbs while the feed runs.
 */
export function cafeSeries(change: (point: Point, at: number) => Point = (point) => point): LoadSummarySeries {
  return {
    windowMs: 1000,
    groupFields: FIELDS,
    // "Read the menu" has a threshold and is the second scenario: its p95 is written once, among the scenarios'.
    thresholdScenarios: [null, null, null, 1],
    points: Array.from({ length: 60 }, (_, at): Point => {
      const fed = at >= 20 && at < 50;
      return change(
        {
          t: at * 1000,
          groups: [[100, 100, 0, 0, 20], fed ? [200, 201, at === 30 ? 3 : 0, at === 31 ? 2 : 0, 8] : NOTHING],
          p95: {
            // The run's error rate has no p95; searchMenu's two bounds each have the operation's.
            thresholds: [null, fed ? 470 : 210, fed ? 470 : 210],
            scenarios: [fed ? 520 : 230, fed ? 90 : null],
          },
        },
        at
      );
    }),
  };
}

export function cafeOverTime(overrides: Partial<LoadSummaryRecord> = {}): LoadSummaryRecord {
  const base = cafeLoad();
  const [order, menu] = base.scenarios as [LoadSummaryRecord["scenarios"][number], LoadSummaryRecord["scenarios"][number]];
  return cafeLoad({
    groups: [
      groupOf({ kind: "closed", vus: 20, durationMs: 60_000 }, { name: "search", startMs: 0, endMs: 60_000, scenarios: ["Order a coffee"] }),
      groupOf(
        { kind: "open", maxVus: 10, stages: [{ durationMs: 30_000, from: 200, to: 200 }] },
        { name: "feed", startAtMs: 20_000, startMs: 20_000, endMs: 50_000, scenarios: ["Read the menu"] }
      ),
    ],
    scenarios: [
      { ...order, group: "search", share: 1 },
      { ...menu, group: "feed", share: 1 },
    ],
    periods: [periodOf(ALONE, 0, 20_000, { baseline: true }), periodOf(UNDER, 20_000, 50_000, {})],
    thresholds: [
      { target: "run", metric: "errorRate", bound: "< 5%", comparison: "<", figure: 0.05, measured: 0.01, passed: true },
      { target: "operation", name: "searchMenu", metric: "p95", bound: "< 500ms", comparison: "<", figure: 500, measured: 470, passed: true },
      { target: "operation", name: "searchMenu", metric: "p99", bound: "< 800ms", comparison: "<", figure: 800, measured: 700, passed: true },
      { target: "scenario", name: "Read the menu", metric: "p95", bound: "< 80ms", comparison: "<", figure: 80, measured: 95, passed: false },
    ],
    series: cafeSeries(),
    ...overrides,
  });
}
