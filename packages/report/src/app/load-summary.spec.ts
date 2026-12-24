import { describe, expect, it } from "vitest";

import { LOAD_SUMMARY_MEDIA_TYPE as MESSAGES_LOAD_SUMMARY } from "@autometa/messages";

import {
  SCALE,
  cafeLoad,
  histogramOf,
  spread,
} from "../__tests__/load-summary.js";
import {
  againstBound,
  breakdownOf,
  chartOf,
  chartScaleOf,
  errorGroupsOf,
  iterationBreakdown,
  leadOf,
  overText,
  roundedBreakdown,
  verdictOf,
  failedWorstFirst,
  figuresOf,
  flaggedScenarios,
  formatFigure,
  overshootOf,
  percentileOf,
  scenarioFlags,
  stepFlags,
  stepsOf,
} from "./load-summary.js";
import { LOAD_SUMMARY_MEDIA_TYPE } from "./media-types.js";

/** The value, which the test knows is there: it fails the test plainly when it is not. */
function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("expected a value");
  return value;
}

describe("the Load panel's figures", () => {
  it("name the record by the media type the Messages writer uses", () => {
    expect(LOAD_SUMMARY_MEDIA_TYPE).toBe(MESSAGES_LOAD_SUMMARY);
  });

  it("read percentiles back as autometa perf does, within 1% of the values", () => {
    const histogram = histogramOf(spread(1000, 1, 1000));
    expect(percentileOf(histogram, SCALE, 50)).toBeGreaterThan(495);
    expect(percentileOf(histogram, SCALE, 50)).toBeLessThan(505);
    expect(percentileOf(histogram, SCALE, 95)).toBeGreaterThan(940);
    expect(percentileOf(histogram, SCALE, 95)).toBeLessThan(960);
    expect(percentileOf(histogramOf([]), SCALE, 95)).toBeUndefined();
    expect(figuresOf(histogramOf([10, 20, 30]), SCALE)).toMatchObject({
      count: 3,
      meanMs: 20,
      maxMs: 30,
    });
  });

  it("split a step's mean time into its operations' and the time outside requests, adding up", () => {
    const [, poll] = stepsOf(cafeLoad(), "Order a coffee");
    const breakdown = breakdownOf(must(poll));
    expect(breakdown.operations).toEqual([
      { key: "getOrder", meanMs: 200, callsPerStep: 4 },
    ]);
    expect(breakdown.outsideMs).toBe(800);
    expect(breakdown.outsideShare).toBe(0.8);
    expect(
      breakdown.operations.reduce((sum, part) => sum + part.meanMs, 0) +
        breakdown.outsideMs
    ).toBe(breakdown.meanMs);
  });

  it("never leave a negative time outside requests", () => {
    const [order] = stepsOf(cafeLoad(), "Order a coffee");
    const tight = { ...must(order), meanMs: 300 };
    expect(breakdownOf(tight).outsideMs).toBe(0);
  });

  it("lead with the threshold furthest past its bound", () => {
    const record = cafeLoad();
    const thresholds = [
      ...record.thresholds,
      {
        target: "run" as const,
        metric: "errorRate",
        bound: "< 1%",
        comparison: "<" as const,
        figure: 0.01,
        measured: 0.03,
        passed: false,
      },
      {
        target: "run" as const,
        metric: "rate",
        bound: "> 50",
        comparison: ">" as const,
        figure: 50,
        measured: 40,
        passed: false,
      },
      {
        target: "run" as const,
        metric: "p99",
        bound: "< 1s",
        comparison: "<" as const,
        figure: 1000,
        passed: false,
      },
    ];
    expect(
      failedWorstFirst(thresholds).map((outcome) => outcome.metric)
    ).toEqual(["errorRate", "p95", "rate", "p99"]);
    expect(overshootOf(must(thresholds[2]))).toBeCloseTo(0.55);
    expect(overshootOf(must(thresholds[5]))).toBeCloseTo(0.25);
  });

  it("flag only checkable facts: counts, and figures against declared bounds", () => {
    const record = cafeLoad();
    expect(scenarioFlags(record, "Order a coffee")).toEqual([
      "1 failed threshold",
      "1 step with half or more of its time outside requests",
    ]);
    expect(scenarioFlags(record, "Read the menu")).toEqual(["2 errors"]);
    const [order, poll] = stepsOf(record, "Order a coffee");
    expect(stepFlags(record, must(order))).toEqual([]);
    expect(stepFlags(record, must(poll))).toEqual([
      "p95 1.55 s against < 1s",
      "80% of this step's time is outside requests",
    ]);
    expect(flaggedScenarios(record)).toEqual([
      "Order a coffee",
      "Read the menu",
    ]);
  });

  it("write each metric in its own unit", () => {
    expect(formatFigure("p95", 212.4)).toBe("212 ms");
    expect(formatFigure("errorRate", 0.004)).toBe("0.4%");
    expect(formatFigure("errorRate", 0.125)).toBe("13%");
    expect(formatFigure("errors", 9)).toBe("9");
    expect(formatFigure("rate", 31)).toBe("31.0/s");
    expect(
      againstBound({
        target: "run",
        metric: "p99",
        bound: "< 1s",
        comparison: "<",
        figure: 1000,
        passed: false,
      })
    ).toBe("p99 not measured against < 1s");
  });
});

describe("the Load panel's words and charts", () => {
  const record = cafeLoad();
  const lead = must(record.thresholds.find((outcome) => !outcome.passed));

  it("say the verdict: failed with the worst, held with how many are flagged, stopped, or nothing to judge", () => {
    expect(verdictOf(record)).toMatchObject({
      tone: "fail",
      headline:
        "1 of 4 thresholds failed: step “the order is ready within {int} minutes” p95 1.55 s against < 1s.",
    });
    const held = record.thresholds.map((outcome) => ({
      ...outcome,
      passed: true,
    }));
    expect(verdictOf(cafeLoad({ thresholds: held }))).toMatchObject({
      tone: "pass",
      headline: "All 4 thresholds held",
      flagged: 2,
    });
    expect(verdictOf(cafeLoad({ thresholds: held, stopped: true })).tone).toBe(
      "stop"
    );
    const { passed: _passed, measured: _measured, ...bound } = lead;
    expect(
      verdictOf(cafeLoad({ stoppedBy: { ...bound, failingMs: 30_000 } }))
        .headline
    ).toBe(
      "abortOnFail stopped the load at 1m: step “the order is ready within {int} minutes” p95 1.55 s against < 1s."
    );
    expect(verdictOf(cafeLoad({ iterations: 0, thresholds: [] })).tone).toBe(
      "neutral"
    );
  });

  it("round a step's and an iteration's parts so that they add up", () => {
    const [, poll] = stepsOf(record, "Order a coffee");
    const thirds = {
      ...must(poll),
      meanMs: 100.4,
      operations: [
        { key: "a", count: 100, totalMs: 3350 },
        { key: "b", count: 100, totalMs: 3350 },
      ],
    };
    const parts = roundedBreakdown(thirds);
    expect(
      parts.operations.reduce((sum, part) => sum + part.ms, 0) + parts.outsideMs
    ).toBe(parts.meanMs);
    const iteration = must(iterationBreakdown(record, "Order a coffee"));
    expect(iteration.stepsMs + iteration.restMs).toBe(iteration.meanMs);
    expect(iteration).toMatchObject({ meanMs: 1405, stepsMs: 1400, restMs: 5 });
  });

  it("say which side of its bound a failure is on", () => {
    expect(overText(lead)).toBe("55% over the bound");
    expect(
      overText({ ...lead, comparison: ">", figure: 50, measured: 40 })
    ).toBe("20% under the bound");
    expect(
      overText({ ...lead, comparison: "<=", figure: 0, measured: 3 })
    ).toBeUndefined();
  });

  it("put every value in a bar, on one scale for a scenario and its steps, with the bound's tail", () => {
    const scale = chartScaleOf(record, "Order a coffee");
    const [, poll] = stepsOf(record, "Order a coffee");
    const chart = chartOf(must(poll).latency, record.histogram, scale, lead);
    expect(chart.bars).toHaveLength(scale.high - scale.low);
    expect(chart.bars.reduce((sum, bar) => sum + bar.iterations, 0)).toBe(100);
    expect(chart.bars.some((bar) => bar.tail)).toBe(true);
    expect(chart.ticks.length).toBeGreaterThanOrEqual(3);
    expect(chart.ticks.length).toBeLessThanOrEqual(4);
    expect(chart.marks.map((mark) => mark.label).sort()).toEqual([
      "bound",
      "p50",
      "p95",
      "p99",
    ]);
    expect(chart.scaleNote).toContain("each bar spans 27% more time");
    expect(chartOf(histogramOf([]), record.histogram, scale).summary).toBe(
      "Nothing was recorded."
    );
  });

  it("give the lead card its evidence, and place each error group", () => {
    const [time] = leadOf(record, lead).groups;
    expect(time?.items.map((item) => [item.text, item.figure])).toEqual([
      ["Outside requests", "800 ms"],
      ["getOrder", "200 ms"],
    ]);
    expect(errorGroupsOf(record)).toEqual([
      {
        where: "Read the menu › When I read the menu",
        message: "HTTP 500",
        count: 2,
      },
    ]);
  });
});
