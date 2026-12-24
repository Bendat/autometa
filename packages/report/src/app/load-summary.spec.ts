import { describe, expect, it } from "vitest";

import { LOAD_SUMMARY_MEDIA_TYPE as MESSAGES_LOAD_SUMMARY } from "@autometa/messages";

import { SCALE, cafeLoad, histogramOf, spread } from "../__tests__/load-summary.js";
import {
  againstBound,
  breakdownOf,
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
    expect(figuresOf(histogramOf([10, 20, 30]), SCALE)).toMatchObject({ count: 3, meanMs: 20, maxMs: 30 });
  });

  it("split a step's mean time into its operations' and the time outside requests, adding up", () => {
    const [, poll] = stepsOf(cafeLoad(), "Order a coffee");
    const breakdown = breakdownOf(poll!);
    expect(breakdown.operations).toEqual([{ key: "getOrder", meanMs: 200, callsPerStep: 4 }]);
    expect(breakdown.outsideMs).toBe(800);
    expect(breakdown.outsideShare).toBe(0.8);
    expect(breakdown.operations.reduce((sum, part) => sum + part.meanMs, 0) + breakdown.outsideMs).toBe(breakdown.meanMs);
  });

  it("never leave a negative time outside requests", () => {
    const [order] = stepsOf(cafeLoad(), "Order a coffee");
    const tight = { ...order!, meanMs: 300 };
    expect(breakdownOf(tight).outsideMs).toBe(0);
  });

  it("lead with the threshold furthest past its bound", () => {
    const record = cafeLoad();
    const thresholds = [
      ...record.thresholds,
      { target: "run" as const, metric: "errorRate", bound: "< 1%", comparison: "<" as const, figure: 0.01, measured: 0.03, passed: false },
      { target: "run" as const, metric: "rate", bound: "> 50", comparison: ">" as const, figure: 50, measured: 40, passed: false },
      { target: "run" as const, metric: "p99", bound: "< 1s", comparison: "<" as const, figure: 1000, passed: false },
    ];
    expect(failedWorstFirst(thresholds).map((outcome) => outcome.metric)).toEqual(["errorRate", "p95", "rate", "p99"]);
    expect(overshootOf(thresholds[2]!)).toBeCloseTo(0.55);
    expect(overshootOf(thresholds[5]!)).toBeCloseTo(0.25);
  });

  it("flag only checkable facts: counts, and figures against declared bounds", () => {
    const record = cafeLoad();
    expect(scenarioFlags(record, "Order a coffee")).toEqual([
      "1 failed threshold",
      "1 step with half or more of its time outside requests",
    ]);
    expect(scenarioFlags(record, "Read the menu")).toEqual(["2 errors"]);
    const [order, poll] = stepsOf(record, "Order a coffee");
    expect(stepFlags(record, order!)).toEqual([]);
    expect(stepFlags(record, poll!)).toEqual([
      "p95 1.55 s against < 1s",
      "80% of this step's time is outside requests",
    ]);
    expect(flaggedScenarios(record)).toEqual(["Order a coffee", "Read the menu"]);
  });

  it("write each metric in its own unit", () => {
    expect(formatFigure("p95", 212.4)).toBe("212 ms");
    expect(formatFigure("errorRate", 0.004)).toBe("0.4%");
    expect(formatFigure("errorRate", 0.125)).toBe("13%");
    expect(formatFigure("errors", 9)).toBe("9");
    expect(formatFigure("rate", 31)).toBe("31.0/s");
    expect(againstBound({ target: "run", metric: "p99", bound: "< 1s", comparison: "<", figure: 1000, passed: false })).toBe(
      "p99 not measured against < 1s"
    );
  });
});
