// The café load of `load-summary.ts` with periods (D-220): the café alone, then under a feed.
import type { LoadSummaryRecord } from "@autometa/messages";

import { cafeLoad, histogramOf } from "./load-summary.js";

type Period = NonNullable<LoadSummaryRecord["periods"]>[number];
type Outcome = LoadSummaryRecord["thresholds"][number];

/** Twenty of one value, so every percentile of it is that value. */
export const flat = (ms: number) => histogramOf(Array.from({ length: 20 }, () => ms));

/** A target's figure in a period: its time, and how many of its calls failed. */
type Figure = number | readonly [ms: number, errors: number];

const figureOf = (figure: Figure) => {
  const [ms, errors] = typeof figure === "number" ? [figure, 0] : figure;
  return { latency: flat(ms), errors };
};

export function periodOf(
  name: string,
  fromMs: number,
  toMs: number,
  figures: {
    readonly scenarios?: Readonly<Record<string, Figure>>;
    readonly steps?: Readonly<Record<string, Figure>>;
    readonly operations?: Readonly<Record<string, Figure>>;
    readonly baseline?: true;
  } = {}
): Period {
  return {
    name,
    fromMs,
    toMs,
    ...(figures.baseline ? { baseline: true } : {}),
    scenarios: Object.entries(figures.scenarios ?? {}).map(([id, figure]) => ({ id, ...figureOf(figure) })),
    steps: Object.entries(figures.steps ?? {}).map(([definition, figure]) => ({ definition, ...figureOf(figure) })),
    operations: Object.entries(figures.operations ?? {}).map(([key, figure]) => ({ key, ...figureOf(figure) })),
  };
}

/** A period's bound on a request's p95. */
export const requestBound = (period: string, name: string, figure: number, measured: number): Outcome => ({
  target: "operation",
  name,
  metric: "p95",
  bound: `< ${figure}ms`,
  comparison: "<",
  figure,
  measured,
  passed: measured < figure,
  period,
});

export const ALONE = "Café alone";
export const UNDER = "Under the feed";

/**
 * Two periods, the first the baseline. Under the feed: listMenu four times as slow, ordering twice, createOrder 1.2
 * times (and past its bound there), reading the menu a little faster.
 */
export function cafeWithPeriods(overrides: Partial<LoadSummaryRecord> = {}): LoadSummaryRecord {
  return cafeLoad({
    periods: [
      periodOf(ALONE, 0, 60_000, {
        baseline: true,
        scenarios: { "Order a coffee": 500, "Read the menu": 100 },
        operations: { createOrder: 200, listMenu: 120 },
      }),
      periodOf(UNDER, 90_000, 360_000, {
        scenarios: { "Order a coffee": 1000, "Read the menu": [90, 3] },
        operations: { createOrder: 240, listMenu: 480 },
      }),
    ],
    thresholds: [
      { target: "run", metric: "errorRate", bound: "< 5%", comparison: "<", figure: 0.05, measured: 0.01, passed: true },
      requestBound(UNDER, "createOrder", 230, 240),
      requestBound(UNDER, "listMenu", 500, 480),
    ],
    ...overrides,
  });
}
