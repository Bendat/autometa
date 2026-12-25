/**
 * The load over time (design performance-mode PF57, D-220): windows wide enough that there are 600 at most, what workers
 * send merged into them, and the p95 of the thresholds' targets and of the scenarios, up to 40 of them.
 */
import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
import {
  MAX_SERIES_POINTS,
  recordSeries,
  SERIES_GRACE_MS,
  SeriesBuilder,
  seriesPlanOf,
  SeriesRecorder,
  widthFor,
} from "./series";
import type { ThresholdResult } from "./thresholds";

const scenarios = (count: number) => Array.from({ length: count }, (_, at) => ({ fullName: `Scenario ${at}`, uri: "a.feature" }));
const idOf = (at: number) => `a.feature#Scenario ${at}`;

/** A recorder of one group, `feed`, that runs `Scenario 0`, on a clock the test moves. */
function recorder(thresholds: Parameters<typeof seriesPlanOf>[0] = undefined, mix = scenarios(1)) {
  const clock = { ms: 0 };
  const recorded = new SeriesRecorder(seriesPlanOf(thresholds, mix), {
    groups: ["feed"],
    groupOf: () => "feed",
    now: () => clock.ms,
  });
  /** An iteration that ends now, having been due `latencyMs` ago. */
  const run = (latencyMs: number, failed = false): void => {
    recorded.completed({ scenario: idOf(0), latencyMs, failed });
  };
  const begin = (): void => recorded.started("feed");
  return { clock, recorded, run, begin };
}

describe("a series' window", () => {
  it.each([
    [30_000, 1000],
    [600_000, 1000],
    [600_001, 2000],
    [900_000, 2000],
    [1_200_001, 5000],
    [3_000_001, 10_000],
    [6_000_001, 15_000],
  ])("is chosen from a length of %i ms: %i ms wide", (lengthMs, windowMs) => {
    expect(widthFor(lengthMs)).toBe(windowMs);
  });

  /** A second of one completion by one user. */
  const second = (at: number) => ({
    second: at,
    groups: { feed: { arrivals: 1, completed: 1, errors: 0, dropped: 0, activeUsers: 1 } },
    latency: {},
  });

  it("is that of its planned length, or of limits.duration for a load with none", () => {
    expect(new SeriesBuilder(["feed"], { limitMs: 900_000 }).figures().windowMs).toBe(2000);
    expect(new SeriesBuilder(["feed"], { plannedMs: 60_000, limitMs: 900_000 }).figures().windowMs).toBe(1000);
  });

  it("leaves no window out, so a quiet stretch is zeroes", () => {
    const builder = new SeriesBuilder(["feed", "search"], { limitMs: 60_000 });
    builder.add([second(0), second(3)]);
    const { points } = builder.figures();
    expect(points.map((point) => point.t)).toEqual([0, 1000, 2000, 3000]);
    expect(points[1]?.groups).toEqual(new Array(2).fill({ arrivals: 0, completed: 0, errors: 0, dropped: 0, activeUsers: 0 }));
  });
});

/** A second of `count` iterations of `ms` each, kept under `run`. */
const timed = (at: number, ms: number, count = 1) => {
  const histogram = new LatencyHistogram();
  for (let n = 0; n < count; n += 1) histogram.record(ms);
  return {
    second: at,
    groups: { feed: { arrivals: count, completed: count, errors: 0, dropped: 0, activeUsers: 1 } },
    latency: { run: histogram.toJSON() },
  };
};

describe("the histograms a series holds", () => {
  it.each([
    [600_000, 1],
    [1_200_000, 2],
  ])("are those of the windows within the grace, for a load %i ms long", (lengthMs, width) => {
    const builder = new SeriesBuilder(["feed"], { limitMs: lengthMs });
    let most = 0;
    for (let at = 0; at < lengthMs / 1000; at += 1) {
      builder.add([timed(at, 100)]);
      most = Math.max(most, builder.held);
    }
    // The windows that ended less than the grace ago, and the one under way.
    expect(most).toBeLessThanOrEqual(Math.ceil(SERIES_GRACE_MS / (width * 1000)) + 1);
    const { windowMs, points } = builder.figures();
    expect([windowMs, points.length]).toEqual([width * 1000, lengthMs / 1000 / width]);
    expect(points.every((point) => point.p95["run"] !== undefined)).toBe(true);
  });

  it("take a worker's second that comes within the grace, and leave a p95 already read as it is", () => {
    const builder = new SeriesBuilder(["feed"], { limitMs: 60_000 });
    for (let at = 0; at < 10; at += 1) builder.add([timed(at, 10)]);
    // A slower worker: second 7 is within the grace, second 1 long past it.
    builder.add([timed(7, 500, 9), timed(1, 500, 9)]);
    const { points } = builder.figures();
    expect((points[7]?.p95["run"] as number) / 500).toBeCloseTo(1, 1);
    expect((points[1]?.p95["run"] as number) / 10).toBeCloseTo(1, 1);
    // Its counts are added either way.
    expect([points[7]?.groups[0]?.completed, points[1]?.groups[0]?.completed]).toEqual([10, 10]);
  });

  it("put what runs past a load's last window into that window, and never merge", () => {
    const builder = new SeriesBuilder(["feed"], { limitMs: 600_000 });
    for (let at = 0; at < 620; at += 1) builder.add([timed(at, at < 599 ? 10 : 300)]);
    const { windowMs, points } = builder.figures();
    expect([windowMs, points.length]).toEqual([1000, MAX_SERIES_POINTS]);
    expect(points[599]?.groups[0]?.completed).toBe(21);
    expect((points[599]?.p95["run"] as number) / 300).toBeCloseTo(1, 1);
  });
});

describe("what a worker counts in each second", () => {
  it("counts an iteration in the second it ended in, its arrival in the one it was due in, and a drop where it was due", () => {
    const { clock, recorded, run, begin } = recorder();
    clock.ms = 200;
    begin();
    clock.ms = 2300;
    run(2100, true);
    recorded.dropped("feed", 1500);
    const seconds = recorded.drain(true);
    expect(seconds.map((each) => [each.second, each.groups["feed"]])).toEqual([
      [0, { arrivals: 1, completed: 0, errors: 0, dropped: 0, activeUsers: 1 }],
      [1, { arrivals: 1, completed: 0, errors: 0, dropped: 1, activeUsers: 1 }],
      [2, { arrivals: 0, completed: 1, errors: 1, dropped: 0, activeUsers: 1 }],
    ]);
  });

  it("hands over only the seconds that are over, and the rest at the end", () => {
    const { clock, recorded, run, begin } = recorder();
    begin();
    clock.ms = 1500;
    run(1500);
    expect(recorded.drain().map((each) => each.second)).toEqual([0]);
    expect(recorded.drain()).toEqual([]);
    expect(recorded.drain(true).map((each) => each.second)).toEqual([1]);
  });

  it("keeps the p95 of the thresholds' targets alone for steps and operations", () => {
    const { recorded } = recorder({ steps: { "I order a {word}": { p95: "< 1s" } }, operations: { createOrder: { errorRate: "< 1%" } } });
    recorded.step("I order a {word}", 40);
    recorded.step("I read the menu", 40);
    recorded.operation("createOrder", 30);
    recorded.operation("listMenu", 30);
    expect(Object.keys(recorded.drain(true)[0]?.latency ?? {})).toEqual(["step:I order a {word}", "operation:createOrder"]);
  });
});

describe("two workers' seconds as one", () => {
  it("adds the counts and the users, and reads a p95 from the merged histogram, never from the workers' own p95s", () => {
    const [one, two] = [recorder({ run: { p95: "< 1s" } }), recorder({ run: { p95: "< 1s" } })];
    // One worker: 10 iterations of 100 ms. The other: 90 of 10 ms. The p95 of the hundred is 100 ms.
    for (const [worker, count, latencyMs] of [
      [one, 10, 100],
      [two, 90, 10],
    ] as const) {
      for (let at = 0; at < count; at += 1) {
        worker.begin();
        worker.run(latencyMs);
      }
    }
    const builder = new SeriesBuilder(["feed"], { limitMs: 60_000 });
    builder.add(one.recorded.drain(true));
    builder.add(two.recorded.drain(true));
    const [point] = builder.figures().points;
    expect(point?.groups).toEqual([{ arrivals: 100, completed: 100, errors: 0, dropped: 0, activeUsers: 2 }]);
    for (const key of ["run", `scenario:${idOf(0)}`]) {
      expect((point?.p95[key] as number) / 100).toBeCloseTo(1, 1);
    }
  });

  it("adds the workers' users second by second before taking the window's peak, so peaks apart in time do not add", () => {
    const [one, two] = [recorder(), recorder()];
    /** `count` users of a worker, busy from `fromMs` to just short of a second later. */
    const busy = ({ clock, begin, run }: ReturnType<typeof recorder>, fromMs: number, count: number): void => {
      clock.ms = fromMs;
      for (let user = 0; user < count; user += 1) begin();
      clock.ms = fromMs + 900;
      for (let user = 0; user < count; user += 1) run(900);
    };
    // In one two-second window: three users at once in the first worker's first second, three in the second's second.
    busy(one, 0, 3);
    busy(one, 1000, 1);
    busy(two, 0, 1);
    busy(two, 1000, 3);
    const builder = new SeriesBuilder(["feed"], { limitMs: 700_000 });
    builder.add(one.recorded.drain(true));
    builder.add(two.recorded.drain(true));
    expect(builder.figures().windowMs).toBe(2000);
    // Four at once at most, not the six that each worker's peak would add up to.
    expect(builder.figures().points[0]?.groups[0]?.activeUsers).toBe(4);
  });

  it("takes the most users of a wide window's seconds, not their sum, after adding each second's workers", () => {
    const builder = new SeriesBuilder(["feed"], { limitMs: 700_000 });
    const second = (at: number, activeUsers: number) => ({
      second: at,
      groups: { feed: { arrivals: 0, completed: 0, errors: 0, dropped: 0, activeUsers } },
      latency: {},
    });
    builder.add([second(0, 3), second(1, 4)]);
    builder.add([second(0, 3), second(1, 1)]);
    expect(builder.figures().windowMs).toBe(2000);
    expect(builder.figures().points[0]?.groups[0]?.activeUsers).toBe(6);
  });
});

describe("which scenarios the series keeps a p95 for (D-220 f)", () => {
  const thresholds = {
    run: { errorRate: "< 1%" },
    scenarios: { "Scenario 7": { p95: "< 1s" } },
    periods: { busy: { scenarios: { "Scenario 9": { errorRate: "< 1%" } } } },
  };

  it("is every one up to 40", () => {
    const plan = seriesPlanOf(thresholds, scenarios(40));
    expect([plan.everyScenario, plan.scenarios.size, plan.run]).toEqual([true, 40, false]);
  });

  it("is the thresholds' targets alone above 40", () => {
    const plan = seriesPlanOf(thresholds, scenarios(41));
    expect([plan.everyScenario, [...plan.scenarios]]).toEqual([false, [idOf(7), idOf(9)]]);
  });

  it("keeps the whole load's only for a run bound on a time, in any period", () => {
    expect(seriesPlanOf({ run: { errorRate: "< 1%" } }, scenarios(1)).run).toBe(false);
    expect(seriesPlanOf({ periods: { busy: { run: { p99: "< 1s" } } } }, scenarios(1)).run).toBe(true);
  });
});

describe("the series in the record", () => {
  const bound = (target: ThresholdResult["target"], metric: string, name?: string, uri?: string): ThresholdResult => ({
    target,
    ...(name !== undefined ? { name } : {}),
    ...(uri !== undefined ? { uri } : {}),
    bound: { metric, comparison: "<", figure: 1, text: "< 1", stopOnFail: false, delayMs: 0, holdMs: 0 },
    passed: true,
  });
  const figures = {
    windowMs: 1000,
    everyScenario: true,
    points: [
      {
        t: 0,
        groups: [{ arrivals: 5, completed: 4, errors: 3, dropped: 2, activeUsers: 1 }],
        p95: { run: 12.345, [`scenario:${idOf(1)}`]: 20, "step:I order": 8, "operation:createOrder": 5 },
      },
    ],
  };
  const thresholds = [
    bound("run", "p95"),
    bound("run", "errorRate"),
    bound("scenario", "p95", "Scenario 1", "a.feature"),
    bound("step", "errorRate", "I order"),
    bound("operation", "p99", "createOrder"),
    bound("operation", "p99", "payOrder"),
  ];

  it("writes each group's counts as an array in the order it declares, and p95s to three figures", () => {
    const series = recordSeries(figures, thresholds, [idOf(0), idOf(1)]);
    expect(series.groupFields).toEqual(["arrivals", "completed", "errors", "dropped", "activeUsers"]);
    expect(series.points[0]?.groups).toEqual([[5, 4, 3, 2, 1]]);
    expect(series.points[0]?.p95.thresholds[0]).toBe(12.3);
  });

  it("points a scenario's threshold at its scenario, and keeps the others' p95s in order, null where nothing ended", () => {
    const series = recordSeries(figures, thresholds, [idOf(0), idOf(1)]);
    // The third threshold bounds the second scenario: its p95 is the point's p95.scenarios[1], and is not written twice.
    expect(series.thresholdScenarios).toEqual([null, null, 1, null, null, null]);
    expect(series.points[0]?.p95).toEqual({ thresholds: [12.3, null, 8, 5, null], scenarios: [null, 20] });
  });

  it("keeps a scenario threshold's own p95 above 40 scenarios, where no scenarios list is written", () => {
    const series = recordSeries({ ...figures, everyScenario: false }, thresholds, [idOf(0), idOf(1)]);
    expect(series.thresholdScenarios).toEqual(new Array(6).fill(null));
    expect(series.points[0]?.p95).toEqual({ thresholds: [12.3, null, 20, 8, 5, null] });
  });
});

describe("the size a series adds to the record", () => {
  /**
   * 600 one-second windows of 3 groups, 40 scenarios and 25 operations each with a time of four characters in every
   * window, and a threshold on each operation: nothing a threshold bounds is already written among the scenarios.
   */
  const worstCase = () => {
    const groups = ["feed", "search", "checkout"];
    const ids = Array.from({ length: 40 }, (_, at) => `features/cafe.feature#Scenario ${at}`);
    const operations = Array.from({ length: 25 }, (_, at) => `operation${at}`);
    const thresholds = operations.map((name): ThresholdResult => ({
      target: "operation",
      name,
      bound: { metric: "p95", comparison: "<", figure: 1000, text: "< 1s", stopOnFail: false, delayMs: 0, holdMs: 0 },
      passed: true,
    }));
    const keys = [...ids.map((id) => `scenario:${id}`), ...operations.map((name) => `operation:${name}`)];
    const builder = new SeriesBuilder(groups, { limitMs: 600_000 });
    for (let second = 0; second < 600; second += 1) {
      const latency = Object.fromEntries(
        keys.map((key, at) => {
          const histogram = new LatencyHistogram();
          histogram.record(10 + ((second * 7 + at * 13) % 89) + 0.45);
          return [key, histogram.toJSON()];
        })
      );
      const counts = { arrivals: 200, completed: 199, errors: 3, dropped: 1, activeUsers: 20 };
      builder.add([{ second, latency, groups: Object.fromEntries(groups.map((group) => [group, counts])) }]);
    }
    return recordSeries(builder.figures(), thresholds, ids);
  };

  it("is 300 KB at most on the worst case: 600 points, 3 groups, 40 scenarios, 25 thresholds on operations", () => {
    const series = worstCase();
    const [point] = series.points;
    expect([series.points.length, point?.groups.length, point?.p95.scenarios?.length, point?.p95.thresholds.length]).toEqual([
      600, 3, 40, 25,
    ]);
    expect(Buffer.byteLength(JSON.stringify(series))).toBeLessThanOrEqual(300_000);
  });
});
