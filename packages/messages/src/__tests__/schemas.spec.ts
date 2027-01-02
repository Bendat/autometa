import { describe, expect, it } from "vitest";

import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  AUTOMETA_MEDIA_TYPES,
  FEATURE_FAILURE_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  LOAD_SUMMARY_MEDIA_TYPE,
  RECORD_SCHEMAS,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  activityAttachment,
  assertionAttachment,
  featureFailureAttachment,
  isAutometaMediaType,
  loadSummaryAttachment,
  runAttachment,
  scenarioOutcomeAttachment,
  type ActivityRecord,
  type AssertionRecord,
  type LoadExemplar,
  type LoadSummaryRecord,
} from "../index.js";
import { validateRecord } from "../testing/index.js";

const ACTIVITY: ActivityRecord = {
  version: 1,
  id: "a1",
  kind: "http",
  name: "POST /orders",
  startedAt: 1_700_000_000_000,
  durationMs: 41,
  status: "failed",
  attempts: 2,
  parentId: "a0",
  summary: { status: 503 },
  error: { type: "Error", message: "service unavailable" },
};

const ASSERTION: AssertionRecord = {
  version: 1,
  matcher: "toBe",
  mode: "soft",
  passed: false,
  label: "order total",
  source: "src/steps/orders.steps.ts:21",
  expected: "2.50",
  failure: { message: "Expected 2.5, received 3", expected: 2.5, actual: 3 },
};

const HISTOGRAM = { count: 2, sum: 30.5, min: 10.1, max: 20.4, offset: 461, counts: [1, ...new Array<number>(34).fill(0), 1] };

const CLOSED = { kind: "closed", vus: 2, iterations: 3 } as const;

/** A load with one model: one group, named `default`. */
const GROUP = {
  name: "default",
  model: { kind: "open", maxVus: 10, stages: [{ durationMs: 60_000, from: 0, to: 20 }] },
  startAtMs: 0,
  warmUpMs: 15_000,
  startMs: 15_000,
  endMs: 75_012,
  scenarios: ["features/cafe.feature#The café under load › Order a coffee"],
  iterations: 2,
} as const;

const LOAD_SUMMARY: LoadSummaryRecord = {
  version: 1,
  environment: "load",
  targets: ["http://127.0.0.1:4000"],
  seed: 1,
  workers: 1,
  groups: [GROUP],
  wallMs: 60_012,
  iterations: 2,
  stopped: false,
  abandoned: 0,
  graceMs: 30_000,
  endedWorkers: [],
  arrivals: { arrived: 2, dropped: 0 },
  histogram: { floorMs: 0.001, growth: 1.0201, bucketsPerBar: 12 },
  scenarios: [{ scenario: "The café under load › Order a coffee", uri: "features/cafe.feature", group: "default", share: 1, latency: HISTOGRAM, service: HISTOGRAM, errors: 0, late: 0 }],
  steps: [
    {
      scenario: "The café under load › Order a coffee",
      uri: "features/cafe.feature",
      index: 0,
      keyword: "When ",
      text: 'I order an "espresso"',
      definition: "I order an {string}",
      setUp: false,
      latency: HISTOGRAM,
      totalMs: 30.5,
      meanMs: 15.25,
      operations: [{ key: "createOrder", count: 2, totalMs: 22 }],
      parts: { offset: 38, bars: [[8, 0, 2.1], [], [], [14, 0.5, 5.9]] },
      bands: [
        { band: "p40-p60", iterations: 1, meanMs: 10.1, operations: [8], otherMs: 0, outsideMs: 2.1 },
        { band: "over-bound", bound: "< 15ms", iterations: 1, meanMs: 20.4, operations: [14], otherMs: 0.5, outsideMs: 5.9 },
      ],
      otherOperations: { operations: 1, count: 2, totalMs: 0.5 },
      errors: 0,
    },
  ],
  operations: [{ key: "createOrder", latency: HISTOGRAM, outcomes: { "201": 2 } }],
  errors: {},
  unattributed: 0,
  thresholds: [{ target: "run", metric: "errorRate", bound: "< 1%", comparison: "<", figure: 0.01, measured: 0, passed: true }],
};

/** A load with periods: each one's figures, and a threshold judged on one of them. */
const PERIODS = [
  {
    name: "quiet",
    fromMs: 0,
    toMs: 30_000,
    baseline: true,
    scenarios: [{ id: "features/cafe.feature#The café under load › Order a coffee", latency: HISTOGRAM, errors: 0 }],
    steps: [{ definition: "I order an {string}", latency: HISTOGRAM, errors: 0 }],
    operations: [{ key: "createOrder", latency: HISTOGRAM, errors: 1 }],
  },
  { name: "busy", fromMs: 40_000, toMs: 60_000, scenarios: [], steps: [], operations: [] },
] as const;

describe("record schemas", () => {
  it("has a schema for every media type this package owns, identified by it", () => {
    // The HTTP exchange record is owned, and its schema tested, by `@autometa/http` (D-55 item 4).
    expect(Object.keys(RECORD_SCHEMAS).sort()).toEqual(
      AUTOMETA_MEDIA_TYPES.filter((mediaType) => mediaType !== HTTP_EXCHANGE_MEDIA_TYPE).sort()
    );
    for (const [mediaType, schema] of Object.entries(RECORD_SCHEMAS)) {
      expect(schema.$id).toBe(mediaType);
      expect(schema.required).toContain("version");
    }
  });

  it.each([
    [ACTIVITY_MEDIA_TYPE, ACTIVITY, activityAttachment(ACTIVITY)],
    [ASSERTION_MEDIA_TYPE, ASSERTION, assertionAttachment(ASSERTION)],
    [
      SCENARIO_OUTCOME_MEDIA_TYPE,
      { version: 1, status: "skipped", reason: "skip-tag" },
      scenarioOutcomeAttachment({ version: 1, status: "skipped", reason: "skip-tag" }),
    ],
    [
      FEATURE_FAILURE_MEDIA_TYPE,
      { version: 1, uri: "groups/api/login.feature", code: "AM2506", node: "api", message: "AM2506: no suite tree" },
      featureFailureAttachment({ version: 1, uri: "groups/api/login.feature", code: "AM2506", node: "api", message: "AM2506: no suite tree" }),
    ],
    [RUN_MEDIA_TYPE, { version: 1, environment: "ci" }, runAttachment({ version: 1, environment: "ci" })],
    [LOAD_SUMMARY_MEDIA_TYPE, LOAD_SUMMARY, loadSummaryAttachment(LOAD_SUMMARY)],
    [
      LOAD_SUMMARY_MEDIA_TYPE,
      {
        ...LOAD_SUMMARY,
        groups: [{ ...GROUP, model: { kind: "closed", vus: 2, durationMs: 1000, pacingMs: 10 } }],
        stopped: true,
        generator: { windows: 12, loopDelayP99Ms: 61.5, overloadedWindows: 6, overloaded: true, cpuMs: 8400 },
        stoppedBy: { target: "operation", name: "createOrder", metric: "p99", bound: "< 1s", comparison: "<", figure: 1000, failingMs: 10_000 },
      },
      loadSummaryAttachment({ ...LOAD_SUMMARY, groups: [{ ...GROUP, model: CLOSED }] }),
    ],
    [
      LOAD_SUMMARY_MEDIA_TYPE,
      {
        ...LOAD_SUMMARY,
        workers: 2,
        stopped: true,
        thresholds: [{ ...LOAD_SUMMARY.thresholds[0], stopOnFail: true }],
        stoppedBy: { worker: 2, error: "AM3608: Worker 2 of the load ended before its share was done (exit code 3)." },
      },
      loadSummaryAttachment({ ...LOAD_SUMMARY, workers: 2, stoppedBy: { worker: 2, error: "out of memory" } }),
    ],
    [
      LOAD_SUMMARY_MEDIA_TYPE,
      {
        ...LOAD_SUMMARY,
        periods: PERIODS,
        stopped: true,
        thresholds: [{ ...LOAD_SUMMARY.thresholds[0], period: "busy", stopOnFail: true }],
        stoppedBy: { target: "run", metric: "errorRate", bound: "< 1%", comparison: "<", figure: 0.01, period: "busy", failingMs: 10_000 },
      },
      loadSummaryAttachment({ ...LOAD_SUMMARY, periods: PERIODS }),
    ],
    [
      LOAD_SUMMARY_MEDIA_TYPE,
      {
        ...LOAD_SUMMARY,
        teardownFailures: [
          { kind: "fixture", name: "session", scope: "vu", error: 'cleanup "sign out" failed: 500', count: 200 },
          { kind: "fixture", name: "till", scope: "worker", error: "the till is stuck", count: 2 },
          { kind: "hook", name: "AfterAll", hook: "afterAll", error: "the board would not wipe", count: 1 },
          { kind: "fixture", name: "oven", scope: "run", error: "too hot", count: 2, smokePass: true },
          { kind: "fixture", name: "board", scope: "feature", error: "wet paint", count: 0, smokePass: true },
          { kind: "worker", worker: 2, error: "ended while it tore down", count: 1 },
          { kind: "timeout", graceMs: 30_000, during: { kind: "fixture", name: "db" }, error: "still running", count: 2 },
          { kind: "timeout", graceMs: 5000, error: "still running", count: 1 },
        ],
      },
      loadSummaryAttachment({ ...LOAD_SUMMARY, teardownFailures: [{ kind: "hook", name: "AfterAll", hook: "afterAll", error: "gone", count: 1 }] }),
    ],
  ])("accepts a valid %s record, as serialised for attach", (mediaType, record, attachment) => {
    const schema = RECORD_SCHEMAS[mediaType]!;
    expect(validateRecord(schema, record)).toEqual([]);
    expect(attachment.mediaType).toBe(mediaType);
    expect(validateRecord(schema, JSON.parse(attachment.body))).toEqual([]);
  });

  it("rejects a record missing a required field or with a wrong value", () => {
    const schema = RECORD_SCHEMAS[ACTIVITY_MEDIA_TYPE]!;
    expect(validateRecord(schema, { ...ACTIVITY, name: undefined, version: 2, kind: "mainframe" })).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/version"),
        expect.stringContaining("/kind"),
        "(record): must have required property 'name' (name)",
      ])
    );
    expect(validateRecord(schema, { version: 1 })).toContain("(record): must have required property 'id' (id)");
  });

  it("accepts a load's exemplars, each with its scenario view, and refuses one without (PF22)", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const exemplar: LoadExemplar = {
      scenario: "The café under load › Order a coffee",
      uri: "features/cafe.feature",
      kind: "failed",
      errorGroup: "Error: till closed",
      group: "default",
      worker: 2,
      vu: 3,
      intendedMs: 1200,
      startMs: 1201.5,
      latencyMs: 41,
      serviceMs: 39.5,
      outcome: "failed",
      view: {
        version: 1,
        feature: { keyword: "Feature", name: "The café under load" },
        keyword: "Scenario",
        name: "Order a coffee",
        tags: [],
        attempts: [{ attempt: 0, status: "failed", items: [], logs: [] }],
      },
    };
    const record: LoadSummaryRecord = { ...LOAD_SUMMARY, exemplars: [exemplar] };
    expect(validateRecord(schema, JSON.parse(loadSummaryAttachment(record).body))).toEqual([]);
    const { view: _view, ...bare } = exemplar;
    expect(validateRecord(schema, { ...record, exemplars: [{ ...bare, kind: "fastest" }] })).toEqual(
      expect.arrayContaining([expect.stringContaining("view"), expect.stringContaining("/exemplars/0/kind")])
    );
  });

  it("accepts a load's series: windows of the load's clock, with each group's counts and each target's p95 (D-220)", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const record: LoadSummaryRecord = {
      ...LOAD_SUMMARY,
      series: {
        windowMs: 1000,
        groupFields: ["arrivals", "completed", "errors", "dropped", "activeUsers"],
        thresholdScenarios: [null, 0],
        points: [
          { t: 0, groups: [[3, 2, 1, 0, 2]], p95: { thresholds: [null], scenarios: [12.3] } },
          { t: 1000, groups: [[0, 0, 0, 0, 0]], p95: { thresholds: [] } },
        ],
      },
    };
    expect(validateRecord(schema, JSON.parse(loadSummaryAttachment(record).body))).toEqual([]);
  });

  it("rejects a series with more than 600 points, a count below zero or a p95 that is not a number or null", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const series = {
      windowMs: 1000,
      groupFields: ["arrivals", "completed", "errors", "dropped", "activeUsers"],
      thresholdScenarios: [],
    };
    const point = { t: 0, groups: [], p95: { thresholds: [] } };
    expect(validateRecord(schema, { ...LOAD_SUMMARY, series: { ...series, points: new Array(601).fill(point) } })).toEqual([
      expect.stringContaining("/series/points"),
    ]);
    expect(
      validateRecord(schema, {
        ...LOAD_SUMMARY,
        series: {
          windowMs: 0,
          groupFields: ["arrivals", "arrivals", "errors", "dropped", "users"],
          thresholdScenarios: [-1],
          points: [{ t: -1, groups: [[-1, 0, 0, 0]], p95: { thresholds: ["1"] } }, { t: 0 }],
        },
      })
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/series/windowMs"),
        expect.stringContaining("/series/groupFields"),
        expect.stringContaining("/series/thresholdScenarios/0"),
        expect.stringContaining("/series/points/0/t"),
        expect.stringContaining("/series/points/0/groups/0"),
        expect.stringContaining("/series/points/0/p95/thresholds/0"),
        expect.stringContaining("/series/points/1"),
      ])
    );
  });

  it("requires the iterations a load abandoned after its grace, as a whole number of 0 or more (D-228)", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const { abandoned: _abandoned, ...without } = LOAD_SUMMARY;
    expect(validateRecord(schema, without)).not.toEqual([]);
    for (const abandoned of [0, 3]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, abandoned }), String(abandoned)).toEqual([]);
    }
    for (const abandoned of [-1, 1.5, "2"]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, abandoned }), String(abandoned)).not.toEqual([]);
    }
  });

  it("requires the load's grace, as whole milliseconds of 0 or more (D-228)", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const { graceMs: _graceMs, ...without } = LOAD_SUMMARY;
    expect(validateRecord(schema, without)).not.toEqual([]);
    for (const graceMs of [0, 5000]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, graceMs }), String(graceMs)).toEqual([]);
    }
    for (const graceMs of [-1, 2.5, "30s"]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, graceMs }), String(graceMs)).not.toEqual([]);
    }
  });

  it("requires the workers the grace ended, each a worker's number and when, none normally (D-228)", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const { endedWorkers: _endedWorkers, ...without } = LOAD_SUMMARY;
    expect(validateRecord(schema, without)).not.toEqual([]);
    const ended = (worker: unknown, during: unknown = "load") => ({ worker, during });
    for (const endedWorkers of [[], [ended(2)], [ended(1, "teardown"), ended(3)]]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, endedWorkers }), JSON.stringify(endedWorkers)).toEqual([]);
    }
    for (const endedWorkers of [[2], [ended(0)], [ended(2), ended(2)], [ended(1.5)], [ended(2, "run")], [{ worker: 2 }], "2"]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, endedWorkers }), JSON.stringify(endedWorkers)).not.toEqual([]);
    }
  });

  it('accepts a load that kept assertion records in every iteration, and no other word for it', () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    expect(validateRecord(schema, { ...LOAD_SUMMARY, assertionRecords: "all" })).toEqual([]);
    for (const assertionRecords of ["smoke", true, "every"]) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, assertionRecords }), String(assertionRecords)).not.toEqual([]);
    }
  });

  it("accepts how far the main process of a load with workers fell behind, and refuses a part of it or a wrong one", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const mainProcess = { loopDelayP99Ms: 84.2, overloadedWindows: 6, overloaded: true };
    const withMain = (main: unknown) => ({
      ...LOAD_SUMMARY,
      workers: 2,
      generator: { windows: 12, loopDelayP99Ms: 3, overloadedWindows: 0, overloaded: false, cpuMs: 8400, mainProcess: main },
    });
    expect(validateRecord(schema, withMain(mainProcess))).toEqual([]);
    const wrong: readonly unknown[] = [
      {},
      { ...mainProcess, loopDelayP99Ms: -1 },
      { ...mainProcess, overloadedWindows: 1.5 },
      { ...mainProcess, overloaded: "yes" },
      { loopDelayP99Ms: 1, overloadedWindows: 0 },
    ];
    for (const main of wrong) {
      expect(validateRecord(schema, withMain(main)), JSON.stringify(main)).not.toEqual([]);
    }
  });

  it("rejects a load summary whose teardown failures are empty or malformed", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    // Absent when every teardown passed: never an empty array.
    expect(validateRecord(schema, { ...LOAD_SUMMARY, teardownFailures: [] })).toEqual([expect.stringContaining("/teardownFailures")]);
    const failures: readonly unknown[] = [
      { kind: "fixture", name: "session", error: "gone", count: 1 },
      { kind: "fixture", name: "session", scope: "scenario", error: "gone", count: 1 },
      { kind: "hook", name: "AfterAll", hook: "afterAll", error: "gone", count: 0 },
      { kind: "hook", name: "AfterAll", hook: "afterAll", count: 1 },
      { kind: "hook", name: "AfterAll", error: "gone", count: 1 },
      { kind: "hook", name: "AfterAll", hook: "afterTea", error: "gone", count: 1 },
      { kind: "step", name: "AfterAll", error: "gone", count: 1 },
      // Nothing to count only when the smoke pass alone failed.
      { kind: "fixture", name: "session", scope: "vu", error: "gone", count: 0 },
      { kind: "hook", name: "AfterAll", error: "gone", count: 1, smokePass: false },
      { kind: "worker", error: "gone", count: 1 },
      { kind: "worker", worker: 2, error: "gone", count: 0 },
      { kind: "timeout", error: "still running", count: 1 },
      { kind: "timeout", graceMs: 30_000, error: "still running", count: 0 },
      { kind: "timeout", graceMs: 30_000, during: { kind: "step", name: "db" }, error: "still running", count: 1 },
      { kind: "timeout", graceMs: 30_000, during: { kind: "fixture" }, error: "still running", count: 1 },
    ];
    for (const failure of failures) {
      expect(validateRecord(schema, { ...LOAD_SUMMARY, teardownFailures: [failure] }), JSON.stringify(failure)).not.toEqual([]);
    }
  });

  it("rejects a load summary whose period is malformed", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    expect(
      validateRecord(schema, {
        ...LOAD_SUMMARY,
        periods: [
          { ...PERIODS[0], baseline: false, scenarios: [{ latency: HISTOGRAM, errors: 0 }], operations: [{ key: "createOrder", errors: 0 }] },
          { name: "busy", fromMs: -1, scenarios: [], steps: [{ definition: "x", latency: HISTOGRAM }], operations: [] },
        ],
        thresholds: [{ ...LOAD_SUMMARY.thresholds[0], period: 2 }],
      })
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/periods/0/baseline"),
        expect.stringContaining("/periods/0/scenarios/0"),
        expect.stringContaining("/periods/0/operations/0"),
        expect.stringContaining("/periods/1"),
        expect.stringContaining("/periods/1/fromMs"),
        expect.stringContaining("/periods/1/steps/0"),
        expect.stringContaining("/thresholds/0/period"),
      ])
    );
  });

  it("rejects a load summary whose histogram, model or threshold is malformed", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    expect(
      validateRecord(schema, {
        ...LOAD_SUMMARY,
        groups: [{ ...GROUP, model: { kind: "ramp" } }],
        scenarios: [{ ...LOAD_SUMMARY.scenarios[0], latency: { count: 1 } }],
        steps: [
          { ...LOAD_SUMMARY.steps[0], operations: [{ key: "createOrder" }] },
          { ...LOAD_SUMMARY.steps[0], index: 1, parts: { bars: [[-1]] }, bands: [{ band: "p40-p60", iterations: 0 }] },
        ],
        thresholds: [{ target: "suite", metric: "p95", bound: "< 1s", comparison: "<", figure: 1000, passed: true }],
        workers: 0,
        stoppedBy: { worker: "2" },
      })
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/workers"),
        expect.stringContaining("/stoppedBy"),
        expect.stringContaining("/groups/0/model"),
        expect.stringContaining("/scenarios/0/latency"),
        expect.stringContaining("/steps/0/operations/0"),
        expect.stringContaining("/steps/1/parts"),
        expect.stringContaining("/steps/1/bands/0"),
        expect.stringContaining("/thresholds/0/target"),
      ])
    );
    expect(validateRecord(schema, { version: 1 })).toContain("(record): must have required property 'environment' (environment)");
  });

  it("accepts a load's groups: each one's model, start, warm-up, span, scenarios and iterations (D-220)", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const record: LoadSummaryRecord = {
      ...LOAD_SUMMARY,
      groups: [
        { ...GROUP, name: "feed", startAtMs: 45_000, startMs: 60_000, endMs: 360_000 },
        { name: "search", model: CLOSED, startAtMs: 0, warmUpMs: 0, startMs: 0, endMs: 1000, scenarios: [], iterations: 0 },
      ],
    };
    expect(validateRecord(schema, JSON.parse(loadSummaryAttachment(record).body))).toEqual([]);
    expect(
      validateRecord(schema, {
        ...record,
        scenarios: [{ ...record.scenarios[0], group: 1 }],
        groups: [{ name: "feed", model: GROUP.model, startMs: -1, endMs: 1, scenarios: [1] }],
      })
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining("/scenarios/0/group"),
        expect.stringContaining("/groups/0/startMs"),
        expect.stringContaining("/groups/0/scenarios/0"),
        expect.stringContaining("startAtMs"),
        expect.stringContaining("warmUpMs"),
        expect.stringContaining("iterations"),
      ])
    );
  });

  it("accepts a load the duration limit stopped", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const record: LoadSummaryRecord = { ...LOAD_SUMMARY, stopped: true, stoppedBy: { limit: "duration", durationMs: 900_000 } };
    expect(validateRecord(schema, JSON.parse(loadSummaryAttachment(record).body))).toEqual([]);
    expect(validateRecord(schema, { ...record, stoppedBy: { limit: "rate", durationMs: 1 } })).not.toEqual([]);
  });

  it("requires the groups of a load, one at least, and each scenario's", () => {
    const schema = RECORD_SCHEMAS[LOAD_SUMMARY_MEDIA_TYPE]!;
    const { groups: _groups, ...without } = LOAD_SUMMARY;
    expect(validateRecord(schema, without)).toContain("(record): must have required property 'groups' (groups)");
    expect(validateRecord(schema, { ...LOAD_SUMMARY, groups: [] })).toEqual([expect.stringContaining("/groups")]);
    const { group: _group, ...ungrouped } = LOAD_SUMMARY.scenarios[0]!;
    expect(validateRecord(schema, { ...LOAD_SUMMARY, scenarios: [ungrouped] })).toEqual([expect.stringContaining("group")]);
  });

  it("lets a reader ignore fields it does not know", () => {
    expect(validateRecord(RECORD_SCHEMAS[ASSERTION_MEDIA_TYPE]!, { ...ASSERTION, addedInVersion1_1: true })).toEqual([]);
  });

  it("recognises Autometa media types, including ones added later", () => {
    expect(isAutometaMediaType("application/vnd.autometa.labels+json")).toBe(true);
    expect(isAutometaMediaType("application/json")).toBe(false);
  });
});
