import { describe, expect, it } from "vitest";

import {
  LOAD_SUMMARY_MEDIA_TYPE as MESSAGES_LOAD_SUMMARY,
  type LoadSummaryPeriod,
  type LoadSummaryRecord,
  type LoadSummarySeries,
  type LoadThresholdOutcome,
} from "@autometa/messages";

import {
  SCALE,
  cafeLoad,
  groupOf,
  histogramOf,
  spread,
  stepFiguresOf,
  type StepRun,
} from "../__tests__/load-summary.js";
import {
  againstBound,
  breakdownOf,
  chartBound,
  chartOf,
  chartScaleOf,
  errorGroupsOf,
  errorsGatedAt,
  iterationBreakdown,
  leadOf,
  loadSummaryOf,
  overText,
  roundedBreakdown,
  runFlags,
  verdictOf,
  wallLineOf,
  failedWorstFirst,
  figuresOf,
  flaggedScenarios,
  formatFigure,
  gateOf,
  overshootOf,
  percentileOf,
  scenarioFlagList,
  scenarioFlags,
  stoppedTheLoad,
  stepFlagList,
  stepFlags,
  stepName,
  stepsOf,
  tailVsTypicalOf,
  worstFirst,
  worstPlaceOf,
  type Flag,
} from "./load-summary.js";
import { cafeOverTime } from "../__tests__/load-series.js";
import { chipText, chipsForRow } from "./language.js";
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
    // Chips (D-218 L2): kind · measure figure, never a name.
    expect(scenarioFlags(record, "Order a coffee")).toEqual(["Failed · step p95 1.55 s", "Outside requests · 1 step"]);
    expect(scenarioFlags(record, "Read the menu")).toEqual(["Errors · 2"]);
    const [order, poll] = stepsOf(record, "Order a coffee");
    expect(stepFlags(record, must(order))).toEqual([]);
    expect(stepFlags(record, must(poll))).toEqual(["Failed · step p95 1.55 s", "Outside requests · 80%"]);
    expect(stepFlagList(record, must(poll))[0]?.detail).toBe("the order is ready within {int} minutes p95 1.55 s against < 1s");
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
      // Never a name (D-218 L3): the sentence's length is fixed.
      headline: "1 of 4 thresholds failed: a step's p95.",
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
      "stopOnFail stopped the load at 1m: a step's p95."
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

describe("what slow iterations spend their time on (D-216)", () => {
  /** 90 fast runs that are mostly getOrder, then 10 slow ones that are mostly the step's own code. */
  const runs: StepRun[] = [
    ...spread(90, 60, 80).map((ms) => ({ ms, operations: { getOrder: ms - 20 } })),
    ...spread(10, 400, 440).map((ms) => ({ ms, operations: { getOrder: 40 } })),
  ];
  const step = (each: readonly StepRun[] = runs, bound?: { text: string; figure: number }) => ({
    ...must(cafeLoad().steps[1]),
    ...stepFiguresOf(each, bound),
  });

  it("says a bar's mean composition in its words, which are also its label", () => {
    const record = cafeLoad();
    const poll = step();
    const scale = chartScaleOf({ ...record, steps: [poll] }, poll.scenario);
    const bars = chartOf(poll.latency, record.histogram, scale, undefined, poll).bars.filter(
      (bar) => bar.iterations > 0
    );
    const slow = must(bars.at(-1));
    expect(slow.text).toMatch(/^\d+–\d+ ms · 10 iterations \(10%\) · getOrder 40 ms · outside requests 3\d\d ms$/);
    expect(must(bars[0]).text).toMatch(/· getOrder \d+ ms · outside requests 20 ms$/);
  });

  it("compares the slowest 5% with the typical iterations, on one time scale", () => {
    const mix = must(tailVsTypicalOf(step()));
    expect(mix.typical.label).toBe("Typical (around p50)");
    expect(mix.tail.label).toBe("Slowest 5%");
    // Around p50 a run is about 70 ms: getOrder about 50 of it, the step's own code 20.
    expect(mix.typical.parts.map((part) => part.label)).toEqual(["getOrder", "outside requests"]);
    expect(must(mix.typical.parts[0]).meanMs).toBeCloseTo(50, -0.5);
    expect(must(mix.typical.parts[1]).meanMs).toBeCloseTo(20, 6);
    expect(mix.tail.parts.map((part) => part.label)).toEqual(["getOrder", "outside requests"]);
    expect(must(mix.tail.parts[1]).meanMs).toBeGreaterThan(370);
    expect(mix.tail.width).toBe(100);
    expect(mix.typical.width).toBeLessThan(20);
    expect(mix.tail.text).toMatch(
      /^Slowest 5%: \d+ iterations, 4\d\d ms on average: getOrder 40 ms \(\d+%\), outside requests 3\d\d ms \(\d+%\)\.$/
    );
  });

  it("takes the iterations over the bound when a bound applies", () => {
    const mix = must(tailVsTypicalOf(step(runs, { text: "< 300ms", figure: 300 })));
    expect(mix.tail.label).toBe("Over the bound");
    expect(mix.tail.iterations).toBe(10);
  });

  it("shows nothing when the slow iterations spend their time as the typical ones do", () => {
    const even = spread(100, 60, 440).map((ms) => ({ ms, operations: { getOrder: ms * 0.7 } }));
    expect(tailVsTypicalOf(step(even))).toBeUndefined();
    expect(tailVsTypicalOf({ ...step(), bands: undefined })).toBeUndefined();
  });

  it("names four operations by time and folds the rest into other requests", () => {
    const many = runs.map((run) => ({
      ms: run.ms,
      operations: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 0.5, ...run.operations },
    }));
    const mix = must(tailVsTypicalOf(step(many)));
    expect(mix.tail.parts.map((part) => part.label)).toEqual([
      "getOrder",
      "e",
      "d",
      "c",
      "3 other requests",
      "outside requests",
    ]);
    expect(Math.round(must(mix.tail.parts[4]).meanMs * 10) / 10).toBe(3.5);
  });
});

describe("worst first (D-217)", () => {
  it("puts a failed threshold before failed iterations, those before other flags, then the larger share", () => {
    const record = cafeLoad();
    const quiet = (name: string, share: number) => ({ ...must(record.scenarios[1]), scenario: name, errors: 0, share });
    const mixed = {
      ...record,
      scenarios: [quiet("Small", 0.1), must(record.scenarios[1]), quiet("Big", 0.4), must(record.scenarios[0])],
    };
    const names = mixed.scenarios.map((entry) => entry.scenario).sort(worstFirst(mixed));
    // Order a coffee failed its step bound; Read the menu has failed iterations; the rest only differ by share.
    expect(names).toEqual(["Order a coffee", "Read the menu", "Big", "Small"]);
  });
});

describe("calls that overlap (D-216)", () => {
  // Two calls run side by side, 80 and 70 ms, in a 100 ms step: they add up to more than the step's time.
  const overlapping: StepRun[] = [
    ...spread(90, 95, 105).map((ms) => ({ ms, operations: { getOrder: 80, payOrder: 70 } })),
    ...spread(10, 400, 440).map((ms) => ({ ms, operations: { getOrder: 40, payOrder: 30 } })),
  ];
  const record = cafeLoad();
  const poll = { ...must(record.steps[1]), ...stepFiguresOf(overlapping) };
  const withPoll = { ...record, steps: record.steps.map((step, at) => (at === 1 ? poll : step)) };

  it("never shows a share over 100%: shares are of the parts' sum, and the bar is drawn to it", () => {
    const mix = must(tailVsTypicalOf(poll));
    for (const bar of [mix.typical, mix.tail]) {
      expect(bar.width).toBeLessThanOrEqual(100);
      expect(bar.parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(1, 6);
      for (const part of bar.parts) expect(part.share).toBeLessThanOrEqual(1);
    }
    expect(mix.typical.overlaps).toBe(true);
    expect(mix.typical.partsMs).toBeCloseTo(150, 0);
    expect(mix.typical.meanMs).toBeCloseTo(100, -1);
    expect(mix.typical.text).toMatch(/calls overlap, so their parts add up to 150 ms/);
    expect(mix.tail.overlaps).toBe(false);
  });

  it("says so on a chart bar, in the wall line and in the lead card", () => {
    const scale = chartScaleOf(withPoll, poll.scenario);
    const [typical] = chartOf(poll.latency, record.histogram, scale, undefined, poll).bars.filter((bar) => bar.iterations > 0);
    expect(must(typical).text).toMatch(/ · calls overlap$/);
    expect(roundedBreakdown(poll)).toMatchObject({ outsideMs: 0, overlaps: true });
    expect(wallLineOf(poll)).toMatch(/outside requests 0 · calls overlap, so the parts add up to more$/);
    const lead = must(withPoll.thresholds.find((outcome) => outcome.target === "step" && !outcome.passed));
    const [time] = leadOf(withPoll, lead).groups;
    expect(must(time).title).toMatch(/its calls overlap, so they add up to \d+ ms$/);
    for (const item of must(time).items) {
      expect(item.percent ?? 0).toBeLessThanOrEqual(100);
      expect(Number(/^(\d+)%/.exec(item.sub ?? "")?.[1] ?? 0)).toBeLessThanOrEqual(100);
    }
  });
});

describe("tones (D-218 L1)", () => {
  /** The café load with 9 errors on "Order a coffee" and no errors threshold behind them. */
  const erring = (thresholds = cafeLoad().thresholds): LoadSummaryRecord => {
    const record = cafeLoad({ thresholds });
    return {
      ...record,
      scenarios: record.scenarios.map((entry) => (entry.scenario === "Order a coffee" ? { ...entry, errors: 9 } : entry)),
      steps: record.steps.map((step) => (step.scenario === "Order a coffee" && step.index === 1 ? { ...step, errors: 9 } : step)),
    };
  };
  const errorsFlag = (flags: readonly { text: string; tone: string }[]) => flags.find((flag) => flag.text === "Errors · 9");

  it("makes errors amber when no errors threshold failed on them, and red when one did", () => {
    const record = erring();
    expect(errorsFlag(scenarioFlagList(record, "Order a coffee"))?.tone).toBe("warn");
    expect(errorsFlag(stepFlagList(record, must(record.steps.find((step) => step.errors > 0))))?.tone).toBe("warn");
    const gated = erring([
      ...cafeLoad().thresholds,
      { target: "scenario", name: "Order a coffee", metric: "errors", bound: "< 1", comparison: "<", figure: 1, measured: 9, passed: false },
    ]);
    expect(errorsFlag(scenarioFlagList(gated, "Order a coffee"))?.tone).toBe("fail");
    // A run-level errorRate gates every error of the run, this scenario's with them, as the run's own flag counts them.
    const runLevel = erring([
      ...cafeLoad().thresholds,
      { target: "run", metric: "errorRate", bound: "< 1%", comparison: "<", figure: 0.01, measured: 0.045, passed: false },
    ]);
    expect(errorsFlag(scenarioFlagList(runLevel, "Order a coffee"))?.tone).toBe("fail");
  });

  it("draws a held bound neutral and only a failed bound's tail red", () => {
    const record = cafeLoad();
    const scale = chartScaleOf(record, "Order a coffee");
    const coffee = must(record.scenarios.find((entry) => entry.scenario === "Order a coffee"));
    const held = chartOf(coffee.latency, record.histogram, scale, chartBound(record, "scenario", "Order a coffee"));
    expect(held).toMatchObject({ overBound: true, boundFailed: false });
    expect(held.tailWord).toBe("over the bound (< 2.5s), which held");
    const poll = must(record.steps.find((step) => step.definition === "the order is ready within {int} minutes"));
    const failed = chartOf(poll.latency, record.histogram, scale, chartBound(record, "step", poll.definition));
    expect(failed).toMatchObject({ overBound: true, boundFailed: true });
  });

  it("is red when only the tear-down failed, since the run exits non-zero for it (PF15)", () => {
    const teardownFailures = [{ kind: "hook", name: "AfterAll", hook: "afterAll", error: "gone", count: 1 }] as const;
    const holding = cafeLoad({ teardownFailures, thresholds: cafeLoad().thresholds.filter((each) => each.passed) });
    expect(verdictOf(holding)).toMatchObject({ tone: "fail", label: "Failed" });
    expect(verdictOf(holding).headline).toMatch(/thresholds? held, but teardown failed\.$/u);
    expect(verdictOf(cafeLoad({ teardownFailures, thresholds: [] })).headline).toBe("Teardown failed.");
    // A bound that failed says more, and an interrupted load stays amber.
    expect(verdictOf(cafeLoad({ teardownFailures })).headline).toBe(verdictOf(cafeLoad()).headline);
    expect(verdictOf(cafeLoad({ teardownFailures, thresholds: [], stopped: true })).tone).toBe("stop");
  });

  it("makes a stop the run exits non-zero for red, and an interrupt amber", () => {
    expect(verdictOf(cafeLoad({ stoppedBy: { worker: 2, error: "Error: gone" }, stopped: true })).tone).toBe("fail");
    expect(verdictOf(cafeLoad({ stopped: true, thresholds: [] })).tone).toBe("stop");
  });
});

describe("chips (D-218 L2)", () => {
  it("shows three on a row at most, else the two of highest tone and +N that says what it hides", () => {
    const facts = [
      { tone: "warn" as const, kind: "Late starts", figure: "31" },
      { tone: "fail" as const, kind: "Failed", measure: "step p95", figure: "1.55 s" },
      { tone: "warn" as const, kind: "Errors", figure: "9" },
      { tone: "fail" as const, kind: "Failed", measure: "request p95", figure: "240 ms" },
    ];
    expect(chipsForRow(facts.slice(0, 3)).shown.map(chipText)).toEqual(["Failed · step p95 1.55 s", "Late starts · 31", "Errors · 9"]);
    const { shown, more } = chipsForRow(facts);
    expect(shown.map(chipText)).toEqual(["Failed · step p95 1.55 s", "Failed · request p95 240 ms"]);
    expect(more).toEqual({ count: 2, label: "2 more: late starts · 31, errors · 9" });
  });
});

describe("the verdict's context and planned end, by groups (D-220)", () => {
  const feed = groupOf(
    { kind: "open", maxVus: 50, stages: [{ durationMs: 300_000, from: 200, to: 200 }] },
    { name: "feed", startAtMs: 60_000, warmUpMs: 15_000 }
  );
  const search = groupOf({ kind: "closed", vus: 20, durationMs: 360_000 }, { name: "search" });
  const worker = { worker: 2, error: "Error: gone" };
  const headline = (record: Parameters<typeof cafeLoad>[0]): string => verdictOf(cafeLoad(record)).headline;

  it("reads a load with one group as it always has", () => {
    expect(verdictOf(cafeLoad()).line).toBe(
      "200 iterations of 2 scenarios in 1m · closed model, 5 VUs, 200 iterations each · load · http://127.0.0.1:4000"
    );
  });

  it("lists two groups or more in a few words each", () => {
    expect(verdictOf(cafeLoad({ groups: [feed, search] })).line).toBe(
      "200 iterations of 2 scenarios in 1m · 2 groups: feed open 200/s from 1:00, search closed 20 users · load · " +
        "http://127.0.0.1:4000"
    );
    const ramp = groupOf({ kind: "open", maxVus: 1, stages: [{ durationMs: 1000, from: 0, to: 5 }] }, { name: "ramp" });
    const one = groupOf({ kind: "closed", vus: 1, iterations: 3 }, { name: "one" });
    expect(verdictOf(cafeLoad({ groups: [ramp, one] })).line).toContain("2 groups: ramp open up to 5/s, one closed 1 user · ");
  });

  it("plans to the latest group's end, and says no planned end when a group has none", () => {
    const stopped = { stopped: true, stoppedBy: worker, wallMs: 330_000 };
    // The feed is measured from 1:15 to 6:15, the search from 0:00 to 6:00: 6m 15s measured in all.
    expect(headline({ ...stopped, groups: [feed, search] })).toBe(
      "Worker 2 ended before its share was done, which stopped the load at 5m 30s of 6m 15s."
    );
    const counted = groupOf({ kind: "closed", vus: 1, iterations: 3 }, { name: "counted" });
    expect(headline({ ...stopped, groups: [feed, counted] })).toBe(
      "Worker 2 ended before its share was done, which stopped the load at 5m 30s."
    );
    // What was still running when a schedule ended finishes after it: the load is never said to be past its plan.
    expect(headline({ ...stopped, wallMs: 361_000, groups: [search] })).toBe(
      "Worker 2 ended before its share was done, which stopped the load at 6m of 6m."
    );
  });
});

describe("the gate and the stop, when nothing finished or names are shared", () => {
  it("keeps a measured failure in the gate though no iteration completed, and leaves the unmeasured ones out", () => {
    // Every arrival was dropped: nothing completed, and the dropped bound was still measured and failed.
    const starved = cafeLoad({
      iterations: 0,
      thresholds: [
        { target: "run", metric: "dropped", bound: "= 0", comparison: "=", figure: 0, measured: 4, passed: false },
        { target: "run", metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, passed: false },
      ],
    });
    expect(verdictOf(starved)).toMatchObject({ tone: "fail", label: "Failed" });
    expect(gateOf(starved).failed).toHaveLength(1);
    expect(gateOf(starved).failed[0]?.outcome).toMatchObject({ metric: "dropped", measured: 4 });
  });

  it("names the stopping threshold by its feature file too, when two features share a scenario's name", () => {
    const bound = { target: "scenario", name: "Order a coffee", metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, passed: false } as const;
    const inFront = { ...bound, uri: "features/front.feature", measured: 1200 };
    const inBack = { ...bound, uri: "features/back.feature", measured: 1500 };
    const record = cafeLoad({
      stopped: true,
      thresholds: [inFront, inBack],
      stoppedBy: { target: "scenario", name: "Order a coffee", uri: "features/back.feature", metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, failingMs: 30_000 },
    });
    expect(stoppedTheLoad(record, inFront)).toBe(false);
    expect(stoppedTheLoad(record, inBack)).toBe(true);
  });
});

describe("errors a threshold gates, and whose they are", () => {
  /** The café load with 9 errors on "Order a coffee", in its second step. */
  const erring = (thresholds = cafeLoad().thresholds): LoadSummaryRecord => {
    const record = cafeLoad({ thresholds });
    return {
      ...record,
      scenarios: record.scenarios.map((entry) => (entry.scenario === "Order a coffee" ? { ...entry, errors: 9 } : entry)),
      steps: record.steps.map((step) => (step.scenario === "Order a coffee" && step.index === 1 ? { ...step, errors: 9 } : step)),
    };
  };
  const errorsFlag = (record: LoadSummaryRecord) => runFlags(record).find((flag) => flag.text.startsWith("Errors"));
  const errorsOf = (flags: readonly Flag[]) => flags.find((flag) => flag.kind === "Errors");
  const failedErrors = { metric: "errors", bound: "< 1", comparison: "<", figure: 1, measured: 9, passed: false } as const;

  it("flags the run's errors that no failed threshold gates", () => {
    // The menu's 2 errors and the coffee's 9.
    expect(errorsFlag(erring())?.text).toBe("Errors · 11");
  });

  it("counts errors as gated by a failed errors bound of the run, of their scenario, or of the step they failed in", () => {
    const onRun = erring([...cafeLoad().thresholds, { target: "run", metric: "errorRate", bound: "< 1%", comparison: "<", figure: 0.01, measured: 0.045, passed: false }]);
    expect(errorsFlag(onRun)).toBeUndefined();
    const onScenario = erring([...cafeLoad().thresholds, { target: "scenario", name: "Order a coffee", ...failedErrors }]);
    expect(errorsFlag(onScenario)?.text).toBe("Errors · 2");
    const onStep = erring([...cafeLoad().thresholds, { target: "step", name: "the order is ready within {int} minutes", ...failedErrors }]);
    expect(errorsFlag(onStep)?.text).toBe("Errors · 2");
  });

  describe("a period's bound gates only the errors of its period", () => {
    // The coffee's 9 errors: 4 while busy, 5 while quiet, all in its second step. The menu's 2: 1 in each.
    const latency = must(cafeLoad().scenarios[0]).latency;
    const period = (name: string, fromMs: number, coffee: number, menu: number): LoadSummaryPeriod => ({
      name,
      fromMs,
      toMs: fromMs + 60_000,
      scenarios: [
        { id: "Order a coffee", latency, errors: coffee },
        { id: "Read the menu", latency, errors: menu },
      ],
      steps: [{ definition: "the order is ready within {int} minutes", latency, errors: coffee }],
      operations: [],
    });
    const inPeriods = (...bounds: LoadThresholdOutcome[]): LoadSummaryRecord => ({
      ...erring([...cafeLoad().thresholds, ...bounds]),
      periods: [period("busy", 0, 4, 1), period("quiet", 60_000, 5, 1)],
    });
    const busy = { period: "busy", ...failedErrors } as const;

    it("a run bound: the quiet period's failures stay ungated", () => {
      // 11 errors, less the busy period's 4 and 1.
      expect(errorsFlag(inPeriods({ target: "run", ...busy }))?.text).toBe("Errors · 6");
    });

    it("a scenario bound: only that scenario's errors in that period", () => {
      expect(errorsFlag(inPeriods({ target: "scenario", name: "Order a coffee", ...busy }))?.text).toBe("Errors · 7");
    });

    it("a step bound: only that step's errors in that period", () => {
      expect(errorsFlag(inPeriods({ target: "step", name: "the order is ready within {int} minutes", ...busy }))?.text).toBe("Errors · 7");
    });

    it("the whole load's bound still gates every period's", () => {
      const whole = { target: "scenario", name: "Order a coffee", ...failedErrors } as const;
      expect(errorsFlag(inPeriods(whole))?.text).toBe("Errors · 2");
    });

    it("draws a row's errors red only when its bounds gate all of them, by the rule the run's flag counts by", () => {
      const coffee = (record: LoadSummaryRecord) => errorsOf(scenarioFlagList(record, "Order a coffee"));
      const ready = (record: LoadSummaryRecord) => errorsOf(stepFlagList(record, must(record.steps.find((step) => step.errors > 0))));
      // Gated while busy, not while quiet: the row has ungated failures, as the run's flag says.
      for (const bound of [
        { target: "scenario", name: "Order a coffee", ...busy },
        { target: "step", name: "the order is ready within {int} minutes", ...busy },
        { target: "run", ...busy },
      ] as const) {
        const record = inPeriods(bound);
        expect(coffee(record)?.tone).toBe("warn");
        expect(ready(record)?.tone).toBe("warn");
      }
      // Gated over the whole load, the coffee's errors are all gated: at its step, or as its scenario's.
      const whole = inPeriods({ target: "step", name: "the order is ready within {int} minutes", ...failedErrors });
      expect(coffee(whole)?.tone).toBe("fail");
      expect(ready(whole)?.tone).toBe("fail");
      // Gated in both periods, they are all gated too.
      const both = inPeriods({ target: "scenario", name: "Order a coffee", ...busy }, { target: "scenario", name: "Order a coffee", ...failedErrors, period: "quiet" });
      expect(coffee(both)?.tone).toBe("fail");
    });

    it("says whether one error is gated, by when it was due, its scenario and the step it failed in", () => {
      const record = inPeriods({ target: "scenario", name: "Order a coffee", ...busy });
      const coffee = must(record.scenarios.find((entry) => entry.scenario === "Order a coffee"));
      const menu = must(record.scenarios.find((entry) => entry.scenario === "Read the menu"));
      expect(errorsGatedAt(record, { period: "busy", scenario: coffee })).toBe(true);
      expect(errorsGatedAt(record, { period: "quiet", scenario: coffee })).toBe(false);
      expect(errorsGatedAt(record, { scenario: coffee })).toBe(false);
      expect(errorsGatedAt(record, { period: "busy", scenario: menu })).toBe(false);
      const atStep = inPeriods({ target: "step", name: "the order is ready within {int} minutes", ...failedErrors });
      expect(errorsGatedAt(atStep, { scenario: coffee, definition: "the order is ready within {int} minutes" })).toBe(true);
      expect(errorsGatedAt(atStep, { scenario: coffee, definition: "I order an espresso" })).toBe(false);
    });

    it("counts an error two bounds gate once: the whole load's step bound and the busy period's run bound", () => {
      // The step bound gates all 9 of the coffee's; the busy run bound adds only the menu's 1 of the busy period.
      const step = { target: "step", name: "the order is ready within {int} minutes", ...failedErrors } as const;
      expect(errorsFlag(inPeriods(step, { target: "run", ...busy }))?.text).toBe("Errors · 1");
    });
  });

  it("shows a scenario's own errors as its lead's evidence, not those of a scenario whose name begins with its name", () => {
    const record = cafeLoad();
    const coffee = must(record.scenarios.find((entry) => entry.scenario === "Order a coffee"));
    const toGo = { ...coffee, scenario: "Order a coffee to go" };
    const outcome = { target: "scenario", name: "Order a coffee", ...failedErrors } as const;
    const withBoth: LoadSummaryRecord = {
      ...record,
      scenarios: [...record.scenarios, toGo],
      thresholds: [...record.thresholds, outcome],
      errors: {
        "Order a coffee: the till is closed": 2,
        "Order a coffee › Then the order is ready within 5 minutes: it was cold": 1,
        "Order a coffee to go: the cup leaked": 5,
      },
    };
    const paths = leadOf(withBoth, outcome).groups.flatMap((group) => group.items.map((item) => item.path));
    expect(paths).toEqual(expect.arrayContaining(["Order a coffee"]));
    expect(paths).not.toContain("Order a coffee to go");
  });
});

describe("the verdict follows the run's exit code", () => {
  const record = cafeLoad();
  const lead = must(record.thresholds.find((outcome) => !outcome.passed));
  const { passed: _passed, measured: _measured, ...bound } = lead;
  const held = record.thresholds.map((outcome) => ({ ...outcome, passed: true }));
  const unmeasured = { target: "run", metric: "p99", bound: "< 3s", comparison: "<", figure: 3000, passed: false } as const;
  const teardownFailures = [{ kind: "hook", name: "AfterAll", hook: "afterAll", error: "gone", count: 1 }] as const;

  it.each([
    // 130: an interrupt, whatever its bounds say.
    ["an interrupt", { stopped: true }, "stop", "Stopped early"],
    ["an interrupt with every bound held", { stopped: true, thresholds: held }, "stop", "Stopped early"],
    // 8: a threshold failed, stopOnFail stopped the load, or a bound went unmeasured on a load that ran its course.
    ["a failed threshold", {}, "fail", "Failed"],
    ["a stopOnFail stop", { stopped: true, stoppedBy: { ...bound, failingMs: 30_000 } }, "fail", "Failed"],
    ["an unmeasured bound on a completed load", { thresholds: [...held, unmeasured] }, "fail", "Failed"],
    // 1: a lost worker, the duration limit, or a teardown that failed.
    ["a lost worker", { stopped: true, stoppedBy: { worker: 2, error: "Error: gone" } }, "fail", "Failed"],
    ["the duration limit", { stopped: true, stoppedBy: { limit: "duration", durationMs: 60_000 } }, "fail", "Failed"],
    ["a teardown alone", { thresholds: held, teardownFailures }, "fail", "Failed"],
    // 0.
    ["every bound held", { thresholds: held }, "pass", "Passed"],
    ["nothing to judge", { iterations: 0, thresholds: [] }, "neutral", "No figures"],
  ] as const)("%s", (_name, overrides, tone, label) => {
    expect(verdictOf(cafeLoad(overrides as Parameters<typeof cafeLoad>[0]))).toMatchObject({ tone, label });
  });

  it("says no headline begins with the label", () => {
    for (const overrides of [{}, { stopped: true, stoppedBy: { worker: 2, error: "Error: gone" } }, { thresholds: held, teardownFailures }] as const) {
      expect(verdictOf(cafeLoad(overrides as Parameters<typeof cafeLoad>[0])).headline).not.toMatch(/^Failed/u);
    }
  });

  it("says what an interrupt left: the bounds failed or held on what ran, those it could not measure, and the teardown", () => {
    expect(verdictOf(cafeLoad({ stopped: true })).headline).toBe(
      "The load was stopped before it ran its course. 1 of 4 thresholds failed on what ran: a step's p95."
    );
    expect(verdictOf(cafeLoad({ stopped: true, thresholds: held })).headline).toBe(
      "The load was stopped before it ran its course. All 4 thresholds held on what ran."
    );
    expect(verdictOf(cafeLoad({ stopped: true, thresholds: [...held, unmeasured], teardownFailures })).headline).toBe(
      "The load was stopped before it ran its course. 4 of 5 thresholds held on what ran. 1 threshold could not be measured. Teardown failed."
    );
  });

  it("says why a load with no iteration finished failed, or that there is nothing to judge", () => {
    const starved = { iterations: 0, thresholds: [unmeasured, { ...unmeasured, metric: "p95" }] } as const;
    expect(verdictOf(cafeLoad(starved))).toMatchObject({
      tone: "fail",
      label: "Failed",
      headline: "No iteration finished, so 2 thresholds could not be measured.",
    });
    expect(verdictOf(cafeLoad({ ...starved, teardownFailures })).headline).toBe(
      "No iteration finished, so 2 thresholds could not be measured, and teardown failed."
    );
    expect(verdictOf(cafeLoad({ iterations: 0, thresholds: [], teardownFailures }))).toMatchObject({
      tone: "fail",
      headline: "No iteration finished, and teardown failed.",
    });
    // One still measured (dropped) is the headline's; the unmeasured one is not counted as failed in it.
    const dropped = { target: "run", metric: "dropped", bound: "= 0", comparison: "=", figure: 0, measured: 4, passed: false } as const;
    expect(verdictOf(cafeLoad({ iterations: 0, thresholds: [dropped, unmeasured] })).headline).toBe(
      "1 of 2 thresholds failed: the run's dropped."
    );
  });
});

describe("iterations abandoned after the grace (D-228)", () => {
  it("are said in the verdict whenever there are any, whatever it reads, and never when there are none", () => {
    const line = (abandoned: number) => "2 iterations were still running when the 30 s grace ran out, and were abandoned.".replace("2", String(abandoned));
    expect(verdictOf(cafeLoad({ stopped: true, abandoned: 2 })).abandoned).toBe(line(2));
    expect(verdictOf(cafeLoad({ stopped: true, abandoned: 1 })).abandoned).toBe(
      "1 iteration was still running when the 30 s grace ran out, and was abandoned."
    );
    // A failed verdict says it too: it is never hidden behind another.
    expect(verdictOf(cafeLoad({ abandoned: 3 }))).toMatchObject({ label: "Failed", abandoned: line(3) });
    expect(verdictOf(cafeLoad({ stopped: true, abandoned: 0 }))).not.toHaveProperty("abandoned");
    expect(verdictOf(cafeLoad({ stopped: true }))).not.toHaveProperty("abandoned");
  });

  it("says the grace the load had, and at least as many when a worker was ended with some running", () => {
    expect(verdictOf(cafeLoad({ stopped: true, abandoned: 2, graceMs: 5000 })).abandoned).toBe(
      "2 iterations were still running when the 5 s grace ran out, and were abandoned."
    );
    expect(verdictOf(cafeLoad({ stopped: true, abandoned: 2, workers: 2, endedWorkers: [{ worker: 2, during: "load" }] })).abandoned).toBe(
      "At least 2 iterations were still running when the 30 s grace ran out, and were abandoned."
    );
  });

  it("names the workers the grace ended, whatever the verdict, and none when it ended none", () => {
    const ended = verdictOf(cafeLoad({ stopped: true, workers: 3, endedWorkers: [{ worker: 2, during: "teardown" }, { worker: 3, during: "teardown" }], graceMs: 10_000 }));
    expect(ended.ended).toBe("Workers 2 and 3 were ended after the 10 s grace; their teardowns did not finish.");
    expect(verdictOf(cafeLoad({ stopped: true }))).not.toHaveProperty("ended");
  });

  it("fails a load whose thresholds held when the grace ended a worker, as the run exits 1 for it", () => {
    const held = cafeLoad({ thresholds: cafeLoad().thresholds.map((outcome) => ({ ...outcome, passed: true })) });
    expect(verdictOf(held)).toMatchObject({ tone: "pass", label: "Passed" });
    const ended = verdictOf({ ...held, workers: 2, endedWorkers: [{ worker: 2, during: "teardown" }] });
    expect(ended).toMatchObject({
      tone: "fail",
      label: "Failed",
      headline: "Worker 2 was ended after the 30 s grace; its teardown did not finish.",
    });
    // The headline says it, so it is not said twice.
    expect(ended).not.toHaveProperty("ended");
  });

  it("keeps a failed threshold's headline, and an interrupt's amber, with the ended line beside them", () => {
    const failed = verdictOf(cafeLoad({ workers: 2, endedWorkers: [{ worker: 2, during: "teardown" }] }));
    expect(failed).toMatchObject({ tone: "fail", headline: expect.stringMatching(/thresholds? failed/u) });
    expect(failed.ended).toBe("Worker 2 was ended after the 30 s grace; its teardown did not finish.");
    expect(verdictOf(cafeLoad({ stopped: true, workers: 2, endedWorkers: [{ worker: 2, during: "teardown" }] }))).toMatchObject({
      tone: "stop",
      ended: "Worker 2 was ended after the 30 s grace; its teardown did not finish.",
    });
  });
});

describe("the lead's evidence, worst first and all of it", () => {
  const record = cafeLoad();
  const poll = must(record.steps.find((step) => step.index === 1));

  it("lists a step used in many places by its bound's figure, worst first, not in record order", () => {
    // Seven places, each slower than the one before: the slowest is last in the record.
    const places = Array.from({ length: 7 }, (_, at) => ({
      ...poll,
      scenario: `Place ${at}`,
      latency: histogramOf(spread(100, 100 * (at + 1), 100 * (at + 1) + 50)),
    }));
    const outcome = { target: "step", name: poll.definition, metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, measured: 750, passed: false } as const;
    const [group] = leadOf(cafeLoad({ steps: places, thresholds: [outcome] }), outcome).groups;
    expect(group?.items.map((item) => item.path)).toEqual(["Place 6", "Place 5", "Place 4", "Place 3", "Place 2"]);
    // An errors bound's places by their errors.
    const erring = places.map((place, at) => ({ ...place, errors: at === 0 ? 9 : at }));
    const errors = { ...outcome, metric: "errors", bound: "< 1", figure: 1, measured: 30 } as const;
    const [byErrors] = leadOf(cafeLoad({ steps: erring, thresholds: [errors] }), errors).groups;
    expect(byErrors?.items.map((item) => item.path)).toEqual(["Place 0", "Place 6", "Place 5", "Place 4", "Place 3"]);
  });

  it("ranks an errorRate bound's places by their error rate, as the bound judges it, not their error count", () => {
    // Busy: 10 errors in 1,000 runs (1%). Quiet: 5 in 10 (50%).
    const busy = { ...poll, scenario: "Busy", latency: histogramOf(spread(1000, 100, 200)), errors: 10 };
    const quiet = { ...poll, scenario: "Quiet", latency: histogramOf(spread(10, 100, 200)), errors: 5 };
    const outcome = { target: "step", name: poll.definition, metric: "errorRate", bound: "< 1%", comparison: "<", figure: 0.01, measured: 0.0149, passed: false } as const;
    const record = cafeLoad({ steps: [busy, quiet], thresholds: [outcome] });
    const [group] = leadOf(record, outcome).groups;
    expect(group?.items.map((item) => [item.path, item.figure])).toEqual([
      ["Quiet", "50%"],
      ["Busy", "1.0%"],
    ]);
    expect(worstPlaceOf(record, outcome)?.step.scenario).toBe("Quiet");
    // Two places at one rate tie, though their counts differ: 10 in 1,000 and 1 in 100.
    const alike = { ...quiet, latency: histogramOf(spread(100, 100, 200)), errors: 1 };
    expect(worstPlaceOf(cafeLoad({ steps: [busy, alike], thresholds: [outcome] }), outcome)).toBeUndefined();
  });

  it("says how many of an operation's calls came from outside any step, as hooks make them", () => {
    const order = must(record.steps.find((step) => step.index === 0 && step.scenario === "Order a coffee"));
    const outcome = { target: "operation", name: "createOrder", metric: "p95", bound: "< 300ms", comparison: "<", figure: 300, measured: 340, passed: false } as const;
    // 100 calls from the one step, and 30 more the record counts for the operation.
    const withHooks = cafeLoad({
      thresholds: [outcome],
      operations: record.operations.map((each) => (each.key === "createOrder" ? { ...each, latency: histogramOf(spread(130, 200, 360)) } : each)),
    });
    expect(leadOf(withHooks, outcome).note).toContain(`Over 130 calls: 100 from one step, ${stepName(order)} in Order a coffee, and 30 outside any step.`);
    expect(leadOf(cafeLoad({ thresholds: [outcome] }), outcome).note).toContain(`Over 100 calls, all from one step: ${stepName(order)} in Order a coffee.`);
  });

  describe("of a failed dropped bound", () => {
    const dropped = { target: "run", metric: "dropped", bound: "= 0", comparison: "=", figure: 0, measured: 2, passed: false } as const;

    it("is the drops, group by group: how many, when, and the worst second", () => {
      const overTime = cafeOverTime({ thresholds: [dropped], errors: { "Read the menu: the menu was gone": 3 } });
      const [group, ...others] = leadOf(overTime, dropped).groups;
      expect(others).toEqual([]);
      expect(group?.title).toBe("Dropped arrivals, by group");
      // The feed dropped 2 in the window at 0:31, and the search group none.
      expect(group?.items).toEqual([{ text: "feed", figure: "2", sub: "dropped · at 0:31" }]);
    });

    it("spans the seconds the drops fell in, and names the worst", () => {
      const series = cafeOverTime().series as LoadSummarySeries;
      const more: LoadSummarySeries = {
        ...series,
        points: series.points.map((point, at) =>
          at === 40 || at === 45 ? { ...point, groups: [point.groups[0] as number[], [200, 190, 0, at === 40 ? 7 : 1, 8]] } : point
        ),
      };
      const [group] = leadOf(cafeOverTime({ thresholds: [dropped], series: more }), dropped).groups;
      expect(group?.items).toEqual([{ text: "feed", figure: "10", sub: "dropped · 0:31–0:46, most at 0:40 (7)" }]);
    });

    it("is of its period only, for a period's bound", () => {
      const series = cafeOverTime().series as LoadSummarySeries;
      const early: LoadSummarySeries = {
        ...series,
        points: series.points.map((point, at) => (at === 5 ? { ...point, groups: [[100, 95, 0, 5, 20], point.groups[1] as number[]] } : point)),
      };
      const inAlone = { ...dropped, period: "Café alone" } as const;
      const [group] = leadOf(cafeOverTime({ thresholds: [inAlone], series: early }), inAlone).groups;
      expect(group?.items).toEqual([{ text: "search", figure: "5", sub: "dropped · at 0:05" }]);
    });
  });
});

describe("loadSummaryOf", () => {
  it("masks a secret in a request's path, however the summary wrote it", () => {
    // Escaped, so that masking the stream's lines as they are read would not see it.
    const body = '{"version":1,"scenarios":[],"operations":[{"key":"GET /orders/\\u0073k_live_pathsecret"}]}';
    const run = {
      runAttachments: ["summary"],
      attachments: { summary: { id: "summary", mediaType: LOAD_SUMMARY_MEDIA_TYPE, body, base64: false } },
    } as unknown as Parameters<typeof loadSummaryOf>[0];
    expect(loadSummaryOf(run)?.operations[0]?.key).toBe("GET /orders/•••• redacted");
  });
});
