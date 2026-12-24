import type { LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";
import { describe, expect, it } from "vitest";

import { HISTOGRAM_SCALE, LatencyHistogram } from "./histogram";
import { compactHistogram } from "./load-summary";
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
    expect(lines.join("\n")).not.toMatch(/dropped|set-up|outside any iteration|started late/u);
    expect(lines).toContain("  createOrder");
    expect(lines.some((line) => line.includes("201 × 2, 503 × 1"))).toBe(true);
    expect(lines.at(-1)).toBe("       1 × Ordering › Order a drink › When I order an espresso: Error: expected #");
  });

  it("says when the generator may have been the bottleneck, and nothing when it kept up", () => {
    const generator = { windows: 10, loopDelayP99Ms: 84, overloadedWindows: 6, overloaded: true, cpuMs: 9000 };
    const ran = {
      kind: "ran" as const,
      wallMs: 10_000,
      iterations: 100,
      seed: 1,
      stopped: false,
      groups: [],
      figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
    };
    expect(summaryLines({ ...ran, generator }).some((line) => line.startsWith("The load generator may be the bottleneck"))).toBe(true);
    expect(summaryLines({ ...ran, generator: { ...generator, overloaded: false } }).some((line) => line.startsWith("The load generator"))).toBe(false);
  });
});

// ---- the groups and periods blocks (D-220) ------------------------------------------------------------

/** `count` latencies of one value, as the record keeps them: every percentile of it reads back exactly. */
const took = (ms: number, count = 4) => compactHistogram(histogram(...new Array<number>(count).fill(ms)));

type Ran = Parameters<typeof summaryLines>[0];
type Entry = LoadSummaryRecord["scenarios"][number];
type Group = LoadSummaryRecord["groups"][number];
type Period = NonNullable<LoadSummaryRecord["periods"]>[number];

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

const period = (name: string, fromMs: number, toMs: number, parts: Partial<Period> = {}): Period => ({
  name,
  fromMs,
  toMs,
  scenarios: [],
  steps: [],
  operations: [],
  ...parts,
});

/** An operation's figures in a period. */
const called = (key: string, ms: number, errors = 0) => ({ key, latency: took(ms), errors });

const bound = (parts: Partial<LoadThresholdOutcome> & Pick<LoadThresholdOutcome, "target">): LoadThresholdOutcome => ({
  metric: "p95",
  bound: "< 500ms",
  comparison: "<",
  figure: 500,
  measured: 100,
  passed: true,
  ...parts,
});

const ALONE = "Café alone";
const UNDER = "Under the feed";

/** Two periods of operations: the first is the baseline unless `baseline` says not. */
const twoPeriods = (
  operations: readonly { key: string; before: number; after: number }[],
  { baseline = true, thresholds = [] as LoadThresholdOutcome[] } = {}
) =>
  recordOf({
    groups: [group("default", { model: { kind: "closed", vus: 1, durationMs: 360_000 } })],
    thresholds,
    periods: [
      period(ALONE, 0, 45_000, {
        ...(baseline ? { baseline: true as const } : {}),
        operations: operations.map(({ key, before }) => called(key, before)),
      }),
      period(UNDER, 90_000, 360_000, { operations: operations.map(({ key, after }) => called(key, after)) }),
    ],
  });

const PERIODS_LINE = "  Café alone 0:00-0:45 (baseline) · Under the feed 1:30-6:00";

/** The summary's `Periods` block, without its blank line before. */
const periodsBlock = (record: LoadSummaryRecord): string[] => {
  const lines = summaryLines(quiet, record);
  const from = lines.indexOf("Periods");
  return from === -1 ? [] : lines.slice(from, lines.indexOf("", from));
};

describe("the load summary's groups (D-220)", () => {
  const two = recordOf({
    groups: [
      group("feed", {
        model: { kind: "open", maxVus: 50, stages: [{ durationMs: 300_000, from: 200, to: 200 }] },
        startAtMs: 60_000,
        warmUpMs: 15_000,
        iterations: 59_800,
      }),
      group("search", { model: { kind: "closed", vus: 20, durationMs: 360_000, pacingMs: 100 }, iterations: 200 }),
    ],
    scenarios: [
      entry("Take the new prices", { group: "feed" }),
      entry("Read the menu", { group: "search", errors: 2 }),
      entry("Search the menu", { group: "search", errors: 1 }),
    ],
  });

  it("says one line a group of two or more, in the report's words, with what it ran and failed", () => {
    expect(summaryLines(quiet, two)).toEqual([
      HEADER,
      "",
      "Groups",
      "  feed · open, 200 a second · starts 1:00 · measured from 1:15 · for 5m · 59,800 iterations",
      "  search · closed, 20 users, 100 ms pacing · starts 0:00 · for 6m · 200 iterations · 3 errors",
      ...REST,
    ]);
  });

  it("says a ramp by its top rate, one user and one iteration as one, and a count of iterations", () => {
    const record = recordOf({
      groups: [
        group("ramp", {
          model: { kind: "open", maxVus: 5, stages: [{ durationMs: 30_000, from: 0, to: 40 }, { durationMs: 78_000, from: 40, to: 40 }] },
          iterations: 1,
        }),
        group("till", { model: { kind: "closed", vus: 1, iterations: 1200 }, startAtMs: 5_000, iterations: 1200 }),
      ],
      scenarios: [entry("Pay", { group: "till", errors: 1 })],
    });
    expect(summaryLines(quiet, record).slice(2, 5)).toEqual([
      "Groups",
      "  ramp · open, up to 40 a second · starts 0:00 · for 1m 48s · 1 iteration",
      "  till · closed, 1 user · starts 0:05 · 1,200 iterations each · 1,200 iterations · 1 error",
    ]);
  });

  it("prints a load of one group as it did without its record", () => {
    for (const name of ["default", "search"]) {
      const one = recordOf({ groups: [group(name, { model: { kind: "closed", vus: 2, iterations: 5 }, iterations: 10 })] });
      expect(summaryLines(quiet, one)).toEqual(summaryLines(quiet));
    }
    expect(summaryLines(quiet)).toEqual([HEADER, ...REST]);
  });
});

describe("the load summary's periods (D-220)", () => {
  it("compares each target with the baseline, the worst change first, five and then a count of the rest", () => {
    const record = twoPeriods([
      { key: "payOrder", before: 100, after: 110 },
      { key: "listMenu", before: 120, after: 480 },
      { key: "createOrder", before: 100, after: 150 },
      { key: "readOrder", before: 100, after: 1200 },
      { key: "listTables", before: 100, after: 90 },
      { key: "listStaff", before: 100, after: 200 },
      { key: "listOrders", before: 100, after: 300 },
    ]);
    expect(periodsBlock(record)).toEqual([
      "Periods",
      PERIODS_LINE,
      "    readOrder p95 100 ms → 1.20 s (×12) · Café alone → Under the feed",
      "    listMenu p95 120 ms → 480 ms (×4.0) · Café alone → Under the feed",
      "    listOrders p95 100 ms → 300 ms (×3.0) · Café alone → Under the feed",
      "    listStaff p95 100 ms → 200 ms (×2.0) · Café alone → Under the feed",
      "    createOrder p95 100 ms → 150 ms (×1.5) · Café alone → Under the feed",
      "  … and 2 more",
    ]);
  });

  it("marks a target whose period threshold failed, and compares it on the bound's metric", () => {
    const record = twoPeriods(
      [
        { key: "listMenu", before: 120, after: 480 },
        { key: "createOrder", before: 400, after: 600 },
      ],
      {
        thresholds: [
          bound({ target: "operation", name: "listMenu", period: UNDER }),
          bound({ target: "operation", name: "createOrder", metric: "p99", period: UNDER, measured: 600, passed: false }),
          // A bound of the whole load is not a period's: it marks no row.
          bound({ target: "operation", name: "listMenu", passed: false }),
        ],
      }
    );
    expect(periodsBlock(record).slice(2)).toEqual([
      "  ✗ createOrder p99 400 ms → 600 ms (×1.5) · Café alone → Under the feed",
      "    listMenu p95 120 ms → 480 ms (×4.0) · Café alone → Under the feed",
    ]);
  });

  it("keeps a failed target among the five shown, however little it changed", () => {
    const record = twoPeriods(
      [
        { key: "payOrder", before: 100, after: 101 },
        { key: "listMenu", before: 100, after: 700 },
        { key: "createOrder", before: 100, after: 600 },
        { key: "readOrder", before: 100, after: 500 },
        { key: "listTables", before: 100, after: 400 },
        { key: "listStaff", before: 100, after: 300 },
      ],
      { thresholds: [bound({ target: "operation", name: "payOrder", period: UNDER, measured: 600, passed: false })] }
    );
    expect(periodsBlock(record).slice(2)).toEqual([
      "  ✗ payOrder p95 100 ms → 101 ms (×1.0) · Café alone → Under the feed",
      "    listMenu p95 100 ms → 700 ms (×7.0) · Café alone → Under the feed",
      "    createOrder p95 100 ms → 600 ms (×6.0) · Café alone → Under the feed",
      "    readOrder p95 100 ms → 500 ms (×5.0) · Café alone → Under the feed",
      "    listTables p95 100 ms → 400 ms (×4.0) · Café alone → Under the feed",
      "  … and 1 more",
    ]);
  });

  it("says each period's figures with no baseline, a target past a period's bound first", () => {
    const record = twoPeriods(
      [
        { key: "listMenu", before: 120, after: 480 },
        { key: "createOrder", before: 400, after: 600 },
      ],
      {
        baseline: false,
        thresholds: [bound({ target: "operation", name: "createOrder", period: UNDER, measured: 600, passed: false })],
      }
    );
    expect(periodsBlock(record)).toEqual([
      "Periods",
      "  Café alone 0:00-0:45 · Under the feed 1:30-6:00",
      "  ✗ createOrder · Café alone p95 400 ms · Under the feed p95 600 ms",
      "    listMenu · Café alone p95 120 ms · Under the feed p95 480 ms",
    ]);
  });

  it("compares the whole run, steps and scenarios too, with errors, what was not measured and further periods", () => {
    const uri = "features/menu.feature";
    const id = (name: string) => `${uri}#${name}`;
    const step = (scenario: string): LoadSummaryRecord["steps"][number] => ({
      scenario,
      uri,
      index: 0,
      keyword: "When",
      text: "I read the menu",
      definition: "I read the menu",
      setUp: false,
      errors: 0,
      totalMs: 0,
      meanMs: 0,
      latency: took(10),
      operations: [],
    });
    const record = recordOf({
      groups: [
        group("search", { model: { kind: "closed", vus: 1, durationMs: 360_000 } }),
        group("feed", { model: { kind: "closed", vus: 1, durationMs: 360_000 } }),
      ],
      scenarios: [entry("Read the menu", { uri, group: "search" }), entry("Take the new prices", { uri, group: "feed" })],
      steps: [step("Read the menu")],
      thresholds: [bound({ target: "run", period: UNDER })],
      periods: [
        period(ALONE, 0, 45_000, {
          baseline: true,
          scenarios: [{ id: id("Read the menu"), latency: took(100), errors: 0 }],
          steps: [{ definition: "I read the menu", latency: took(80), errors: 0 }],
        }),
        period("Settling", 45_000, 90_000, {
          scenarios: [{ id: id("Read the menu"), latency: took(150), errors: 0 }],
          steps: [{ definition: "I read the menu", latency: took(100), errors: 0 }],
        }),
        period(UNDER, 90_000, 360_000, {
          scenarios: [
            { id: id("Read the menu"), latency: took(300), errors: 2 },
            { id: id("Take the new prices"), latency: took(50), errors: 0 },
          ],
          steps: [{ definition: "I read the menu", latency: took(160), errors: 0 }],
        }),
      ],
    });
    expect(periodsBlock(record)).toEqual([
      "Periods",
      "  Café alone 0:00-0:45 (baseline) · Settling 0:45-1:30 · Under the feed 1:30-6:00",
      "    Read the menu p95 100 ms → 300 ms (×3.0) · errors 0 → 2 · Café alone → Under the feed",
      "      p95 100 ms → 150 ms (×1.5) · Café alone → Settling",
      // The two scenarios' latencies merged: their p95 reads back as its bucket's middle, a hair under the slow one.
      "    Whole run p95 100 ms → 299 ms (×3.0) · errors 0 → 2 · Café alone → Under the feed",
      "      p95 100 ms → 150 ms (×1.5) · Café alone → Settling",
      "    When I read the menu p95 80.0 ms → 160 ms (×2.0) · Café alone → Under the feed",
      "      p95 80.0 ms → 100 ms (×1.3) · Café alone → Settling",
      "    Take the new prices p95 not measured → not measured · Café alone → Settling",
      "      p95 not measured → 50.0 ms · Café alone → Under the feed",
    ]);
  });

  it("names the file of two scenarios of one name, and has its line alone when no period measured a thing", () => {
    const uris = ["features/bar.feature", "features/kitchen.feature"];
    const record = recordOf({
      groups: [group("default", { model: { kind: "closed", vus: 1, iterations: 1 } })],
      scenarios: uris.map((uri) => entry("Take an order", { uri })),
      periods: [
        period(ALONE, 0, 45_000, {
          scenarios: uris.map((uri) => ({ id: `${uri}#Take an order`, latency: took(20), errors: 1 })),
        }),
      ],
    });
    expect(periodsBlock(record).slice(2)).toEqual([
      "    Take an order (features/bar.feature) · Café alone p95 20.0 ms, 1 error",
      "    Take an order (features/kitchen.feature) · Café alone p95 20.0 ms, 1 error",
    ]);
    expect(periodsBlock(recordOf({ periods: [period(ALONE, 0, 45_000)] }))).toEqual(["Periods", "  Café alone 0:00-0:45"]);
  });
});
