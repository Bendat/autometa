import { describe, expect, it, vi } from "vitest";

import { LatencyHistogram } from "./histogram";
import type { LoadOutcome } from "./outcome";
import { AM3606, AM3609, stopsOnFail, checkThresholdNames, createStopCheck, evaluateThresholds, thresholdLines } from "./thresholds";

const histogram = (...values: number[]) => {
  const h = new LatencyHistogram();
  for (const value of values) h.record(value);
  return h.toJSON();
};

const ORDER = "Ordering › Order a drink";
const MENU = "Ordering › Read the menu";

/** 10 iterations in 2 s: 8 orders (2 failed), 2 menu reads; the order step is used in both. */
const outcome: Extract<LoadOutcome, { kind: "ran" }> = {
  kind: "ran",
  iterations: 10,
  wallMs: 2000,
  seed: 1,
  stopped: false,
  groups: [],
  arrivals: { arrived: 11, dropped: 1 },
  figures: {
    scenarios: [
      { scenario: ORDER, latency: histogram(100, 100, 100, 100, 100, 100, 400, 400), service: histogram(1), errors: 2, late: 0 },
      { scenario: MENU, latency: histogram(10, 10), service: histogram(1), errors: 0, late: 0 },
    ],
    steps: [
      { scenario: ORDER, index: 0, keyword: "When", text: 'I order an "espresso"', definition: "I order an {string}", setUp: false, latency: histogram(50, 50, 50, 50), errors: 1 },
      { scenario: MENU, index: 1, keyword: "When", text: 'I order an "latte"', definition: "I order an {string}", setUp: false, latency: histogram(50, 50, 50, 250), errors: 0 },
    ],
    operations: [{ key: "createOrder", latency: histogram(40, 40, 40, 40), outcomes: { "201": 3, "503": 1 } }],
    errors: {},
    unattributed: 0,
  },
};

const judged = (thresholds: Parameters<typeof evaluateThresholds>[0]) =>
  evaluateThresholds(thresholds, outcome).map((result) => [result.target, result.name, result.bound.text, result.passed, result.measured]);

describe("a load's thresholds", () => {
  it("default to the run's error rate below 1% when none is declared", () => {
    expect(judged(undefined)).toEqual([["run", undefined, "< 1%", false, 0.2]]);
  });

  it("judge the dropped arrivals of a load in which no iteration completed", () => {
    // Every arrival dropped for want of a user: nothing completed, and what was dropped is still counted.
    const starved: Extract<LoadOutcome, { kind: "ran" }> = {
      ...outcome,
      iterations: 0,
      arrivals: { arrived: 4, dropped: 4 },
      figures: { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 },
    };
    const [dropped] = evaluateThresholds({ run: { dropped: "= 0" } }, starved);
    expect(dropped).toMatchObject({ target: "run", passed: false, measured: 4 });
  });

  it("judge the run, a scenario, a step pooled by its definition and an operation", () => {
    const results = judged({
      run: { rate: ">= 5", dropped: "= 0", p50: "< 200ms" },
      scenarios: { [ORDER]: { p99: "< 300ms", errors: "<= 2" } },
      steps: { "I order an {string}": { errorRate: "< 20%", max: "< 200" } },
      operations: { createOrder: { errorRate: "< 30%" } },
    });
    expect(results.map(([target, name, text, passed]) => [target, name, text, passed])).toEqual([
      ["run", undefined, ">= 5", true],
      ["run", undefined, "= 0", false],
      ["run", undefined, "< 200ms", true],
      ["scenario", ORDER, "< 300ms", false],
      ["scenario", ORDER, "<= 2", true],
      ["step", "I order an {string}", "< 20%", true],
      ["step", "I order an {string}", "< 200", false],
      ["operation", "createOrder", "< 30%", true],
    ]);
    // The step's error rate is pooled over both scenarios: 1 of 8.
    expect(results[5]?.[4]).toBeCloseTo(0.125);
    expect(results[7]?.[4]).toBeCloseTo(0.25);
  });

  it("fail a bound on an operation no call reached", () => {
    const [result] = evaluateThresholds({ operations: { cancelOrder: { p95: "< 1s" } } }, outcome);
    expect(result).toMatchObject({ passed: false });
    expect(result?.measured).toBeUndefined();
  });

  it("refuse a scenario or a step that is not in the load before it starts (AM3606)", () => {
    const names = { scenarios: [{ fullName: ORDER }, { fullName: MENU }], steps: ["I order an {string}", "I read the menu"] };
    expect(() => checkThresholdNames({ scenarios: { [ORDER]: { p95: "< 1s" } } }, names)).not.toThrow();
    let thrown: unknown;
    try {
      checkThresholdNames({ scenarios: { "Ordering › Order drinks": { p95: "< 1s" } } }, names);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      code: AM3606,
      exitCode: 2,
      message:
        `AM3606: perf.thresholds.scenarios names "Ordering › Order drinks", which is not a scenario of the load. ` +
        `Name one as the summary shows it: "${ORDER}", "${MENU}".`,
    });
    expect(() => checkThresholdNames({ steps: { "I order a {string}": { p95: "< 1s" } } }, names)).toThrow(
      'perf.thresholds.steps names "I order a {string}", which is not the expression of a step definition the load uses.'
    );
  });

  describe("a scenario name two features share (AM3609)", () => {
    const COFFEE = "Order a coffee";
    const twins = {
      scenarios: [
        { fullName: COFFEE, uri: "features/orders.feature" },
        { fullName: COFFEE, uri: "features/kiosk.feature" },
        { fullName: MENU, uri: "features/menu.feature" },
      ],
      steps: [],
    };
    const twinOutcome: Extract<LoadOutcome, { kind: "ran" }> = {
      ...outcome,
      figures: {
        ...outcome.figures,
        scenarios: [
          { scenario: COFFEE, uri: "features/orders.feature", latency: histogram(100, 100), service: histogram(1), errors: 0, late: 0 },
          { scenario: COFFEE, uri: "features/kiosk.feature", latency: histogram(900, 900), service: histogram(1), errors: 0, late: 0 },
        ],
      },
    };

    it("refuses the bare name before the load starts, naming both files and the qualified form", () => {
      let thrown: unknown;
      try {
        checkThresholdNames({ scenarios: { [COFFEE]: { p95: "< 1s" } } }, twins);
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toMatchObject({
        code: AM3609,
        exitCode: 2,
        message:
          `AM3609: perf.thresholds.scenarios names "${COFFEE}", which two features have: features/orders.feature and ` +
          `features/kiosk.feature. Say which, as "<file>: <full name>": "features/orders.feature: ${COFFEE}", ` +
          `"features/kiosk.feature: ${COFFEE}".`,
      });
    });

    it("accepts the qualified form, and a full name only one feature has", () => {
      expect(() =>
        checkThresholdNames({ scenarios: { [`features/kiosk.feature: ${COFFEE}`]: { p95: "< 1s" }, [MENU]: { p95: "< 1s" } } }, twins)
      ).not.toThrow();
    });

    it("judges the one the qualified form names, and keeps its file on the result", () => {
      const [kiosk] = evaluateThresholds({ scenarios: { [`features/kiosk.feature: ${COFFEE}`]: { p95: "< 1s" } } }, twinOutcome);
      expect(kiosk).toMatchObject({ target: "scenario", name: COFFEE, uri: "features/kiosk.feature", passed: true });
      expect(kiosk?.measured).toBeGreaterThan(800);
      const [orders] = evaluateThresholds({ scenarios: { [`features/orders.feature: ${COFFEE}`]: { p95: "< 1s" } } }, twinOutcome);
      expect(orders).toMatchObject({ uri: "features/orders.feature" });
      expect(orders?.measured).toBeLessThan(200);
    });
  });

  it("print a line each, failed ones marked, and a count of the failed", () => {
    const lines = thresholdLines(evaluateThresholds({ run: { errorRate: "< 25%", p99: "< 300ms" }, operations: { cancelOrder: { p95: "< 1s" } } }, outcome));
    expect(lines[0]).toBe("Thresholds");
    expect(lines[1]).toBe("  ✓ run errorRate < 25%  (20.0%)");
    expect(lines[2]).toMatch(/^ {2}✗ run p99 < 300ms {2}\(\d+ ms\)$/u);
    expect(lines[3]).toBe('  ✗ operation "cancelOrder" p95 < 1s  (nothing was measured)');
    expect(lines.at(-1)).toBe("2 of 3 thresholds failed.");
  });
});

describe("the figures a bound reads", () => {
  it("takes a max and a mean without working out every percentile", () => {
    const summary = vi.spyOn(LatencyHistogram.prototype, "summary");
    const results = evaluateThresholds({ run: { max: "< 1h", mean: "< 1h" } }, outcome);
    expect(results.every((result) => result.passed && result.measured !== undefined)).toBe(true);
    expect(summary).not.toHaveBeenCalled();
    summary.mockRestore();
  });
});

describe("stopOnFail (D-207)", () => {
  /** The figures at `wallMs` with `errors` failed iterations of 100. */
  const at = (wallMs: number, errors: number): typeof outcome => ({
    ...outcome,
    wallMs,
    iterations: 100,
    figures: { ...outcome.figures, scenarios: [{ scenario: ORDER, latency: histogram(...Array.from({ length: 100 }, () => 10)), service: histogram(1), errors, late: 0 }] },
  });
  const thresholds = { run: { errorRate: { below: "5%", stopOnFail: { delay: "2s", hold: "3s" } } } };
  /** Checks once a second from 1 s, the error count each second as given; the second it stopped at, if it did. */
  const stopsAt = (errors: readonly number[]): number | undefined => {
    const watch = createStopCheck(thresholds);
    for (const [index, count] of errors.entries()) {
      const stopped = watch(at((index + 1) * 1000, count));
      if (stopped) return index + 1;
    }
    return undefined;
  };

  it("does not stop on one bad second, or on a failure before the delay", () => {
    expect(stopsAt([50, 0, 0, 0, 0, 0, 0])).toBeUndefined();
    expect(stopsAt([0, 0, 50, 0, 0, 0, 0])).toBeUndefined();
  });

  it("stops once the bound has failed on every check for the hold", () => {
    // Failing from the check at 2 s: 2, 3, 4, 5 s, so the hold of 3 s is reached at 5 s.
    expect(stopsAt([50, 50, 50, 50, 50, 50, 50])).toBe(5);
  });

  it("starts the count again when a check passes inside the hold", () => {
    expect(stopsAt([0, 50, 50, 0, 50, 50, 50, 50, 50])).toBe(8);
  });

  it("says which bound and how long it had been failing", () => {
    const watch = createStopCheck(thresholds);
    let stopped: ReturnType<typeof watch>;
    for (let second = 1; second <= 6 && !stopped; second += 1) stopped = watch(at(second * 1000, 50));
    expect(stopped?.result.bound.text).toBe("< 5%");
    expect(stopped?.failingMs).toBe(3000);
  });

  it("is watched for when a bound says it, as true or as { delay, hold }", () => {
    expect(stopsOnFail(thresholds)).toBe(true);
    expect(stopsOnFail({ steps: { "I order an {string}": { p99: { below: "1s", stopOnFail: true } } } })).toBe(true);
    expect(stopsOnFail({ run: { errorRate: { below: "5%", stopOnFail: false }, p99: "< 1s" } })).toBe(false);
  });

  it("takes a 30 s delay and a 10 s hold for stopOnFail: true", () => {
    const watch = createStopCheck({ run: { errorRate: { below: "5%", stopOnFail: true } } });
    const seconds = Array.from({ length: 45 }, (_, index) => index + 1);
    expect(seconds.find((second) => watch(at(second * 1000, 50)) !== undefined)).toBe(40);
  });
});

/**
 * The café over two seconds, in a quiet first second and a busy second: the load's own figures hold both, and each
 * period its own.
 */
const overPeriods: typeof outcome = {
  ...outcome,
  groups: [{ name: "default", scenarios: [ORDER, MENU], startMs: 0, endMs: 2000 }],
  figures: {
    ...outcome.figures,
    periods: [
      {
        name: "quiet",
        scenarios: [{ scenario: ORDER, latency: histogram(100, 100, 100, 100), errors: 0 }],
        steps: [],
        operations: [],
        dropped: 0,
      },
      {
        name: "busy",
        scenarios: [
          { scenario: ORDER, latency: histogram(400, 400), errors: 2 },
          { scenario: MENU, latency: histogram(10, 10), errors: 0 },
        ],
        steps: [{ definition: "I order an {string}", latency: histogram(50, 250), errors: 1 }],
        operations: [{ key: "createOrder", latency: histogram(40, 40, 40, 40), errors: 1 }],
        dropped: 1,
      },
    ],
  },
};
const windows = [
  { name: "quiet", fromMs: 0, toMs: 1000, baseline: true as const },
  { name: "busy", fromMs: 1000, toMs: 2000 },
  { name: "never", fromMs: 5000, toMs: 6000 },
];
const inPeriods = (thresholds: Parameters<typeof evaluateThresholds>[0], of = overPeriods, periods = windows) =>
  evaluateThresholds(thresholds, of, periods).map((result) => [
    result.period,
    result.target,
    result.bound.metric,
    result.passed,
    result.measured,
  ]);

describe("a period's thresholds (PF55)", () => {
  it("are judged on the period's figures only, after the load's own", () => {
    const judged = inPeriods({
      run: { errorRate: "< 25%" },
      periods: {
        quiet: { scenarios: { [ORDER]: { p95: "< 300ms" } } },
        busy: {
          run: { errorRate: "< 10%", rate: ">= 5", dropped: "= 0" },
          scenarios: { [ORDER]: { p95: "< 300ms" } },
          steps: { "I order an {string}": { errorRate: "< 60%", max: "< 200" } },
          operations: { createOrder: { errorRate: "< 30%", errors: "< 1" } },
        },
      },
    });
    expect(judged.map(([period, target, metric, passed]) => [period, target, metric, passed])).toEqual([
      [undefined, "run", "errorRate", true],
      ["quiet", "scenario", "p95", true],
      ["busy", "run", "errorRate", false],
      ["busy", "run", "rate", false],
      ["busy", "run", "dropped", false],
      ["busy", "scenario", "p95", false],
      ["busy", "step", "errorRate", true],
      ["busy", "step", "max", false],
      ["busy", "operation", "errorRate", true],
      ["busy", "operation", "errors", false],
    ]);
    const measured = judged.map((each) => each[4] as number);
    expect(measured[0]).toBeCloseTo(0.2);
    // The busy second: two of its four iterations failed, four in one second, one arrival dropped.
    expect(measured.slice(2, 5)).toEqual([0.5, 4, 1]);
    expect(measured[5]).toBeGreaterThan(390);
    expect(measured[1]).toBeLessThan(110);
    expect(measured[8]).toBeCloseTo(0.25);
  });

  it("take a rate over the part of the period its scenario's group was measured in", () => {
    const groups = [{ name: "default", scenarios: [ORDER, MENU], startMs: 0, endMs: 1500 }];
    const [run, scenario] = inPeriods(
      { periods: { busy: { run: { rate: ">= 1" }, scenarios: { [ORDER]: { rate: ">= 1" } } } } },
      { ...overPeriods, groups }
    );
    // Half a second of the period was measured: four iterations, two of them orders.
    expect([run?.[4], scenario?.[4]]).toEqual([8, 4]);
  });

  it("fail, not measured, for a period that never opened", () => {
    const results = evaluateThresholds(
      { periods: { never: { run: { p95: "< 1h", dropped: "= 0" }, operations: { createOrder: { p95: "< 1h" } } } } },
      overPeriods,
      windows
    );
    expect(results.map((result) => [result.period, result.passed, result.measured])).toEqual([
      ["never", false, undefined],
      ["never", false, undefined],
      ["never", false, undefined],
    ]);
  });

  it("leave a period the load stopped before unmeasured, though the load kept an empty entry for it", () => {
    // The load keeps an entry for every declared period from the start: one it never reached holds nothing, drops included.
    const untouched = { name: "never", scenarios: [], steps: [], operations: [], dropped: 0 };
    const stoppedEarly = { ...overPeriods, figures: { ...overPeriods.figures, periods: [...(overPeriods.figures.periods ?? []), untouched] } };
    const [never] = evaluateThresholds({ periods: { never: { run: { dropped: "= 0" } } } }, stoppedEarly, windows);
    expect(never).toMatchObject({ period: "never", passed: false });
    expect(never?.measured).toBeUndefined();
  });

  describe("over the time the load's groups were measured, not the hull of their spans", () => {
    // Group A measured from 0 to 100 s, when the load was stopped; group B, due at 5 min, was never reached, so its
    // span is empty at its planned start.
    const stopped = (periods: { name: string; count: number }[]) => ({
      ...overPeriods,
      wallMs: 100_000,
      groups: [
        { name: "a", scenarios: [ORDER], startMs: 0, endMs: 100_000 },
        { name: "b", scenarios: [MENU], startMs: 300_000, endMs: 300_000 },
      ],
      figures: {
        ...overPeriods.figures,
        periods: periods.map(({ name, count }) => ({
          name,
          scenarios: count > 0 ? [{ scenario: ORDER, latency: histogram(...Array.from({ length: count }, () => 100)), errors: 0 }] : [],
          steps: [],
          operations: [],
          dropped: 0,
        })),
      },
    });
    const spans = [
      { name: "partly", fromMs: 60_000, toMs: 200_000 },
      { name: "after", fromMs: 200_000, toMs: 260_000 },
    ];

    it("count a period's rate over the part of it that was measured", () => {
      const [rate] = evaluateThresholds({ periods: { partly: { run: { rate: ">= 1" } } } }, stopped([{ name: "partly", count: 40 }]), spans);
      // Forty iterations in the 40 s of the period before the stop: one a second, not forty over 140 s.
      expect(rate).toMatchObject({ passed: true, measured: 1 });
    });

    it("leave the drops of a period after the stop unmeasured, though a group not reached is due later", () => {
      const [dropped] = evaluateThresholds({ periods: { after: { run: { dropped: "= 0" } } } }, stopped([{ name: "after", count: 0 }]), spans);
      expect(dropped).toMatchObject({ passed: false });
      expect(dropped?.measured).toBeUndefined();
    });

    it("leave the drops of a period between two groups unmeasured", () => {
      const between = {
        ...stopped([{ name: "gap", count: 0 }]),
        wallMs: 60_000,
        groups: [
          { name: "a", scenarios: [ORDER], startMs: 0, endMs: 10_000 },
          { name: "b", scenarios: [MENU], startMs: 50_000, endMs: 60_000 },
        ],
      };
      const [dropped] = evaluateThresholds({ periods: { gap: { run: { dropped: "= 0" } } } }, between, [{ name: "gap", fromMs: 20_000, toMs: 30_000 }]);
      expect(dropped).toMatchObject({ passed: false });
      expect(dropped?.measured).toBeUndefined();
    });
  });

  it("judge the drops of a period the load reached, though no iteration in it completed", () => {
    const starved = { name: "busy", scenarios: [], steps: [], operations: [], dropped: 3 };
    const [busy] = evaluateThresholds(
      { periods: { busy: { run: { dropped: "= 0" } } } },
      { ...overPeriods, figures: { ...overPeriods.figures, periods: [starved] } },
      windows
    );
    expect(busy).toMatchObject({ period: "busy", passed: false, measured: 3 });
  });

  it("say their period in the summary's line", () => {
    const lines = thresholdLines(
      evaluateThresholds(
        { periods: { busy: { operations: { createOrder: { p95: "< 10ms" } } }, never: { run: { p95: "< 1s" } } } },
        overPeriods,
        windows
      )
    );
    expect(lines[1]).toMatch(/^ {2}✗ operation "createOrder" p95 < 10ms in busy {2}\([\d.]+ ms\)$/u);
    expect(lines[2]).toBe("  ✗ run p95 < 1s in never  (nothing was measured)");
  });

  it("check stopOnFail only while the period is open", () => {
    const thresholds = { periods: { busy: { run: { errorRate: { below: "5%", stopOnFail: { delay: "1ms", hold: "1s" } } } } } };
    expect(stopsOnFail(thresholds)).toBe(true);
    /** The load's clock and the measured time at `ms`: the same here, with no warm-up. */
    const at = (ms: number): typeof outcome => ({ ...overPeriods, wallMs: ms, clockMs: ms });
    const open = (ms: number) => [{ name: "busy", fromMs: 1000, toMs: ms }];
    const stopping = (toMs: number, checks: readonly number[]) => {
      const watch = createStopCheck(thresholds, open(toMs));
      return checks.map((ms) => watch(at(ms))?.result.period);
    };
    // Failing from the first check inside the period: the hold is reached a second on, while it is still open.
    expect(stopping(4000, [500, 1200, 2200])).toEqual([undefined, undefined, "busy"]);
    // Before it opens nothing is counted, and once it has closed nothing is checked, though the figures still fail.
    expect(stopping(2000, [500, 1200, 2000, 3000])).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("count a stopOnFail delay from the period's start", () => {
    const thresholds = { periods: { busy: { run: { errorRate: { below: "5%", stopOnFail: { delay: "30s", hold: "0s" } } } } } };
    const watch = createStopCheck(thresholds, [{ name: "busy", fromMs: 60_000, toMs: 180_000 }]);
    const at = (ms: number): typeof outcome => ({ ...overPeriods, wallMs: ms, clockMs: ms });
    expect(watch(at(65_000))).toBeUndefined();
    expect(watch(at(89_000))).toBeUndefined();
    expect(watch(at(90_000))?.result.period).toBe("busy");
  });

  it("refuse a period that is not declared, and a name the load does not have in one that is (AM3606)", () => {
    const names = { scenarios: [{ fullName: ORDER }], steps: ["I order an {string}"], periods: ["quiet", "busy"] };
    expect(() => checkThresholdNames({ periods: { busy: { scenarios: { [ORDER]: { p95: "< 1s" } } } } }, names)).not.toThrow();
    expect(() => checkThresholdNames({ periods: { lunch: { run: { p95: "< 1s" } } } }, names)).toThrow(
      'AM3606: perf.thresholds.periods names "lunch", which is not a period of perf.periods. Name one it declares: "quiet", "busy".'
    );
    expect(() => checkThresholdNames({ periods: { lunch: {} } }, { scenarios: [], steps: [] })).toThrow(
      "and perf.periods declares none"
    );
    expect(() => checkThresholdNames({ periods: { busy: { scenarios: { Brunch: { p95: "< 1s" } } } } }, names)).toThrow(
      'perf.thresholds.periods.busy.scenarios names "Brunch", which is not a scenario of the load.'
    );
    expect(() => checkThresholdNames({ periods: { busy: { steps: { "I brunch": { p95: "< 1s" } } } } }, names)).toThrow(
      'perf.thresholds.periods.busy.steps names "I brunch"'
    );
  });
});
