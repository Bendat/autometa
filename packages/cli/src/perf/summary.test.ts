import { LOAD_SUMMARY_SCHEMA, type LoadSummaryRecord, type LoadThresholdOutcome } from "@autometa/messages";
import { validateRecord } from "@autometa/messages/testing";
import { describe, expect, it } from "vitest";

import { HISTOGRAM_SCALE, LatencyHistogram } from "./histogram";
import { compactHistogram, loadSummaryOf } from "./load-summary";
import { formatMs, summaryLines } from "./summary";

const histogram = (...values: number[]) => {
  const h = new LatencyHistogram();
  for (const value of values) h.record(value);
  return h.toJSON();
};

describe("the load summary", () => {
  it("writes durations as people read them", () => {
    expect(formatMs(undefined)).toBe("-");
    expect(formatMs(0.84)).toBe("840 µs");
    expect(formatMs(12.44)).toBe("12.4 ms");
    expect(formatMs(240.2)).toBe("240 ms");
    expect(formatMs(1320)).toBe("1.32 s");
  });

  it("says what ran, then scenarios, steps, operations and errors, and is quiet about what did not happen", () => {
    const lines = summaryLines({
      kind: "ran",
      iterations: 3,
      wallMs: 1000,
      seed: 1,
      stopped: false,
      groups: [],
      arrivals: { arrived: 3, dropped: 0 },
      figures: {
        scenarios: [{ scenario: "Ordering › Order a drink", latency: histogram(10, 20, 30), service: histogram(10, 20, 30), errors: 1, late: 0 }],
        steps: [{ scenario: "Ordering › Order a drink", index: 0, keyword: "When", text: "I order an espresso", setUp: false, latency: histogram(5, 6, 7), errors: 1 }],
        operations: [{ key: "createOrder", latency: histogram(4, 5, 6), outcomes: { "201": 2, "503": 1 } }],
        errors: { "Ordering › Order a drink › When I order an espresso: Error: expected #": 1 },
        unattributed: 0,
      },
    });
    expect(lines[0]).toBe("3 iterations in 1.00 s, 3.0 a second (seed 1)");
    expect(lines).not.toContain("The load was stopped before it ran its course: these figures cover what ran.");
    expect(lines.join("\n")).not.toMatch(/dropped|set-up|outside any iteration|started more than/u);
    expect(lines).toContain("  createOrder");
    expect(lines.some((line) => line.includes("201 × 2, 503 × 1"))).toBe(true);
    expect(lines.at(-1)).toBe("       1 × Ordering › Order a drink › When I order an espresso: Error: expected #");
  });

  it("says an open model's dropped arrivals and a paced closed model's dropped slots apart", () => {
    const lines = summaryLines({
      kind: "ran",
      iterations: 20,
      wallMs: 1000,
      seed: 1,
      stopped: false,
      groups: [],
      arrivals: { arrived: 30, dropped: 10 },
      paced: { arrived: 12, dropped: 7 },
      figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
    });
    expect(lines.filter((line) => line.includes("dropped"))).toEqual([
      "3 of 18 arrivals dropped: no virtual user was free",
      "7 of 12 paced iterations dropped: their virtual users were still behind when the duration ended",
    ]);
  });

  it("says which of the load's processes fell behind: the generator, its main process, both or neither", () => {
    const generator = { windows: 10, loopDelayP99Ms: 90, overloadedWindows: 5, overloaded: true, cpuMs: 9000 };
    const kept = { ...generator, loopDelayP99Ms: 2, overloadedWindows: 0, overloaded: false };
    const mainProcess = { loopDelayP99Ms: 84, overloadedWindows: 6, overloaded: true };
    const ran = {
      kind: "ran" as const,
      wallMs: 10_000,
      iterations: 100,
      seed: 1,
      stopped: false,
      groups: [],
      figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
    };
    const said = (of: Parameters<typeof summaryLines>[0]["generator"]) =>
      summaryLines({ ...ran, ...(of ? { generator: of } : {}) }).filter((line) => /bottleneck|main process|queueing/u.test(line));
    const bottleneck =
      "The load generator may have been the bottleneck: its event loop was held up by 90 ms (p99) for 5 s, so the latencies include its own queueing; fewer virtual users, or more workers, would measure the target more truly.";
    const lag = "The main process fell behind merging the workers' figures (loop delay p99 84 ms); the live line and the stop checks may lag.";
    expect(said({ ...kept, mainProcess })).toEqual([lag]);
    expect(said(generator)).toEqual([bottleneck]);
    expect(said({ ...generator, mainProcess })).toEqual([bottleneck, lag]);
    expect(said({ ...kept, mainProcess: { ...mainProcess, overloaded: false } })).toEqual([]);
  });
});

// ---- the groups and periods blocks (D-220) ------------------------------------------------------------

/** `count` latencies of one value, as the record keeps them: every percentile of it reads back exactly. */
const took = (ms: number, count = 4) => compactHistogram(histogram(...new Array<number>(count).fill(ms)));

type Ran = Parameters<typeof summaryLines>[0];
type Entry = LoadSummaryRecord["scenarios"][number];
type Group = LoadSummaryRecord["groups"][number];

const quiet: Ran = {
  kind: "ran",
  iterations: 60_000,
  wallMs: 360_000,
  seed: 1,
  stopped: false,
  groups: [],
  figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
};
const HEADER = "60000 iterations in 360.00 s, 166.7 a second (seed 1)";
/** What a load with nothing measured prints after its header, without a record. */
const REST = ["", "Scenarios (latency from when each iteration was due)"];

const recordOf = (parts: Partial<LoadSummaryRecord>): LoadSummaryRecord => ({
  version: 1,
  environment: "load",
  targets: ["http://127.0.0.1:4000"],
  seed: 1,
  workers: 1,
  groups: [],
  wallMs: 360_000,
  iterations: 60_000,
  stopped: false,
  abandoned: 0,
  graceMs: 30_000,
  endedWorkers: [],
  histogram: { ...HISTOGRAM_SCALE, bucketsPerBar: 12 },
  scenarios: [],
  steps: [],
  operations: [],
  errors: {},
  unattributed: 0,
  thresholds: [],
  ...parts,
});

const group = (name: string, parts: Partial<Group> & Pick<Group, "model">): Group => ({
  name,
  startAtMs: 0,
  warmUpMs: 0,
  startMs: 0,
  endMs: 360_000,
  scenarios: [],
  iterations: 0,
  ...parts,
});

const entry = (scenario: string, parts: Partial<Entry> = {}): Entry => ({
  scenario,
  group: "default",
  latency: took(10),
  service: took(10),
  errors: 0,
  late: 0,
  ...parts,
});

/** An operation's figures in a period. */
const called = (key: string, ms: number) => ({ key, latency: took(ms), errors: 0 });

// The words and the order are `@autometa/messages/internal`'s, and tested there: these check where the summary puts
// them, and that it reads and writes their figures as it does its own.
describe("the load summary's groups and periods (D-220)", () => {
  const groups = [
    group("feed", { model: { kind: "open", maxVus: 5, stages: [{ durationMs: 300_000, from: 200, to: 200 }] }, iterations: 59_800 }),
    group("search", { model: { kind: "closed", vus: 20, durationMs: 360_000 }, iterations: 200 }),
  ];
  const operations = (times: readonly number[]) => times.map((ms, at) => called(`operation${at + 1}`, ms));
  const periods: LoadSummaryRecord["periods"] = [
    { name: "Café alone", fromMs: 0, toMs: 45_000, baseline: true, scenarios: [], steps: [], operations: operations([100, 12.5, 100, 100, 100, 100]) },
    { name: "Settling", fromMs: 45_000, toMs: 90_000, scenarios: [], steps: [], operations: operations([100, 25]) },
    { name: "Under the feed", fromMs: 90_000, toMs: 360_000, scenarios: [], steps: [], operations: operations([101, 50, 700, 600, 500, 400]) },
  ];
  const failed: LoadThresholdOutcome = {
    target: "operation",
    name: "operation1",
    metric: "p95",
    bound: "< 100ms",
    comparison: "<",
    figure: 100,
    measured: 101,
    passed: false,
    period: "Under the feed",
  };

  it("puts the groups, then the periods, between the header and the scenarios", () => {
    const record = recordOf({ groups, periods, thresholds: [failed], scenarios: [entry("Pay", { group: "feed", errors: 1 })] });
    expect(summaryLines(quiet, record)).toEqual([
      HEADER,
      "",
      "Groups",
      "  feed · open, 200 a second · starts 0:00 · for 5m · 59,800 iterations · 1 error",
      "  search · closed, 20 users · starts 0:00 · for 6m · 200 iterations",
      "",
      "Periods",
      "  Café alone 0:00-0:45 (baseline) · Settling 0:45-1:30 · Under the feed 1:30-6:00",
      "  ✗ operation1 p95 100 ms → 101 ms (×1.0) · Café alone → Under the feed",
      "      p95 100 ms → 100 ms (×1.0) · Café alone → Settling",
      "    operation3 p95 100 ms → 700 ms (×7.0) · Café alone → Under the feed",
      "      p95 100 ms → not measured · Café alone → Settling",
      "    operation4 p95 100 ms → 600 ms (×6.0) · Café alone → Under the feed",
      "      p95 100 ms → not measured · Café alone → Settling",
      "    operation5 p95 100 ms → 500 ms (×5.0) · Café alone → Under the feed",
      "      p95 100 ms → not measured · Café alone → Settling",
      // Times as the rest of the summary writes them.
      "    operation2 p95 12.5 ms → 50.0 ms (×4.0) · Café alone → Under the feed",
      "      p95 12.5 ms → 25.0 ms (×2.0) · Café alone → Settling",
      "  … and 1 more",
      // The search group has no schedule, so the summary says what its latency is.
      "",
      "Latency of search is service time: a closed model without pacing has no schedule (see one suite, two modes).",
      "Scenarios (latency from when each iteration was due)",
    ]);
  });

  it("prints a load of one group without periods as it did without its record", () => {
    for (const name of ["default", "search"]) {
      const one = recordOf({ groups: [group(name, { model: { kind: "closed", vus: 2, iterations: 5, pacingMs: 100 }, iterations: 10 })] });
      expect(summaryLines(quiet, one)).toEqual(summaryLines(quiet));
    }
    expect(summaryLines(quiet)).toEqual([HEADER, ...REST]);
  });
});

// ---- latency without a schedule (PF7) -----------------------------------------------------------------

describe("the load summary of a closed model without pacing (PF7)", () => {
  const unpaced = { kind: "closed", vus: 2, iterations: 5 } as const;
  const paced = { kind: "closed", vus: 2, durationMs: 1000, pacingMs: 100 } as const;
  const open = { kind: "open", maxVus: 2, stages: [{ durationMs: 1000, from: 5, to: 5 }] } as const;
  const headed = (...groups: Group[]) => {
    const lines = summaryLines(quiet, recordOf({ groups }));
    return lines.slice(lines.findIndex((line) => line === "" || line.startsWith("Latency")));
  };
  const scheduled = "Scenarios (latency from when each iteration was due)";

  it("says latency is service time, and heads the scenarios to match", () => {
    expect(headed(group("default", { model: unpaced }))).toEqual([
      "",
      "Latency is service time: a closed model without pacing has no schedule (see one suite, two modes).",
      "Scenarios (latency from when each iteration started)",
    ]);
  });

  it("says nothing for a model with a schedule", () => {
    expect(headed(group("default", { model: paced }))).toEqual(["", scheduled]);
    expect(headed(group("default", { model: open }))).toEqual(["", scheduled]);
  });

  it("names the groups it holds for, beside groups with a schedule", () => {
    const lines = summaryLines(
      quiet,
      recordOf({ groups: [group("search", { model: unpaced }), group("feed", { model: open }), group("till", { model: unpaced })] })
    );
    expect(lines.slice(-3)).toEqual([
      "",
      "Latency of search and till is service time: a closed model without pacing has no schedule (see one suite, two modes).",
      scheduled,
    ]);
  });

  it("says it of every group at once when none has a schedule", () => {
    const lines = summaryLines(quiet, recordOf({ groups: [group("search", { model: unpaced }), group("till", { model: unpaced })] }));
    expect(lines.slice(-2)).toEqual([
      "Latency is service time: a closed model without pacing has no schedule (see one suite, two modes).",
      "Scenarios (latency from when each iteration started)",
    ]);
  });
});

// Which example a scenario names, and the line's words, are `@autometa/messages/internal`'s, and tested there.
describe("the load summary's examples (PF31)", () => {
  const example = (scenario: string, latencyMs: number, errorGroup?: string): NonNullable<LoadSummaryRecord["exemplars"]>[number] => ({
    scenario,
    kind: errorGroup === undefined ? "slowest" : "failed",
    ...(errorGroup === undefined ? {} : { errorGroup }),
    group: "default",
    worker: 2,
    vu: 3,
    intendedMs: 0,
    startMs: 0,
    latencyMs,
    serviceMs: latencyMs,
    outcome: errorGroup === undefined ? "passed" : "failed",
    view: { version: 1, feature: { keyword: "Feature", name: "Café" }, keyword: "Scenario", name: scenario, tags: [], attempts: [] },
  });

  const names = ["Café › Order a coffee", "Café › Read the menu", "Café › Pay the bill"];
  const figures = (errors: number) => ({ latency: histogram(10), service: histogram(10), errors, late: 0 });
  const ran: Ran = {
    ...quiet,
    figures: { ...quiet.figures, scenarios: names.map((scenario, at) => ({ scenario, ...figures(at === 0 ? 2 : 0) })) },
  };

  it("names an example under each scenario that failed or whose bound did, and under no other", () => {
    const record = recordOf({
      scenarios: names.map((scenario, at) => entry(scenario, { errors: at === 0 ? 2 : 0 })),
      thresholds: [{ target: "scenario", name: "Café › Read the menu", metric: "p95", bound: "< 1ms", comparison: "<", figure: 1, passed: false }],
      exemplars: [
        example("Café › Order a coffee", 33, "Café › Order a coffee: Error: till closed"),
        example("Café › Read the menu", 1234),
        example("Café › Pay the bill", 500),
      ],
    });
    const lines = summaryLines(ran, record);
    expect(lines.filter((line) => line.includes("Example:"))).toEqual([
      "    Example: worker 2, VU 3, 33.0 ms · open it in the report",
      "    Example: worker 2, VU 3, 1.23 s · open it in the report",
    ]);
    // Under its scenario's figures.
    expect(lines.slice(lines.indexOf("  Café › Order a coffee") + 2, lines.indexOf("  Café › Read the menu"))).toEqual([
      "    Example: worker 2, VU 3, 33.0 ms · open it in the report",
    ]);
    expect(summaryLines(ran, recordOf({ scenarios: record.scenarios })).join("\n")).not.toContain("Example:");
    // A run that writes no Messages stream has no report to open: the line says how to get one.
    expect(summaryLines(ran, record, false).filter((line) => line.includes("Example:"))[0]).toBe(
      "    Example: worker 2, VU 3, 33.0 ms · write the report with --format messages:<path> to open it"
    );
  });

  it("says when every iteration kept its assertion records, and nothing when only the smoke pass did", () => {
    const ran = {
      kind: "ran" as const,
      wallMs: 10_000,
      iterations: 100,
      seed: 1,
      stopped: false,
      groups: [],
      figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
    };
    const sentence = "Assertion records were kept in every iteration: latencies include their cost.";
    const record = loadSummaryOf({
      environment: "load",
      targets: ["http://127.0.0.1:4000"],
      outcome: ran,
      weights: new Map(),
      groups: [{ name: "default", model: { kind: "closed", vus: 1, iterations: 1 }, startAtMs: 0, warmUpMs: 0, scenarios: [] }],
      thresholds: [],
      assertionRecords: "all",
    });
    expect(record.assertionRecords).toBe("all");
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
    expect(summaryLines(ran, record)).toContain(sentence);
    const { assertionRecords: _left, ...without } = record;
    expect(summaryLines(ran, without)).not.toContain(sentence);
  });
});

describe("what the grace left behind (D-228)", () => {
  const ran = {
    kind: "ran" as const,
    wallMs: 10_000,
    iterations: 100,
    seed: 1,
    stopped: true,
    groups: [],
    figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
  };
  const stopped = "The load was stopped before it ran its course: these figures cover what ran.";

  it("says the iterations abandoned and the workers ended after the stop, with the load's grace", () => {
    const lines = summaryLines(ran, recordOf({ stopped: true, workers: 2, abandoned: 2, graceMs: 5000, endedWorkers: [{ worker: 2, during: "load" }] }));
    expect(lines.slice(lines.indexOf(stopped), lines.indexOf(stopped) + 3)).toEqual([
      stopped,
      "At least 2 iterations were still running when the 5 s grace ran out, and were abandoned.",
      "Worker 2 was ended after the 5 s grace with iterations still running: its figures since its last report are lost, and its teardown did not run.",
    ]);
  });

  it("says nothing of them when the grace left nothing", () => {
    const lines = summaryLines(ran, recordOf({ stopped: true }));
    expect(lines.join("\n")).not.toMatch(/grace/u);
  });
});
