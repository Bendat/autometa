import { describe, expect, it } from "vitest";

import { AM3611, periodAt, periodHeaderLine, periodPlanOf, resolveLoadPeriods } from "./periods";

const declared = {
  "API alone": { from: "0s", to: "1m", baseline: true as const },
  "API under the feed": { from: "1m30s", to: "6m" },
};

const refusalOf = (run: () => unknown): { code?: string; exitCode?: number; message: string } => {
  try {
    run();
  } catch (error) {
    return error as { code?: string; exitCode?: number; message: string };
  }
  throw new Error("nothing was refused");
};

describe("a load's periods (PF53)", () => {
  it("reads them in the order config declares them, with the baseline marked", () => {
    expect(resolveLoadPeriods(declared, 360_000)).toEqual([
      { name: "API alone", fromMs: 0, toMs: 60_000, baseline: true },
      { name: "API under the feed", fromMs: 90_000, toMs: 360_000 },
    ]);
    expect(resolveLoadPeriods(undefined, 1000)).toEqual([]);
  });

  it("lets one close on the second the next opens on, and leaves a period past the duration limit when no end is known", () => {
    expect(() => resolveLoadPeriods({ a: { from: "0s", to: "1m" }, b: { from: "1m", to: "2h" } })).not.toThrow();
  });

  it.each([
    [
      "two that overlap, naming both",
      { a: { from: "0s", to: "1m" }, b: { from: "30s", to: "2m" } },
      'perf.periods "a" (0:00-1:00) and "b" (0:30-2:00) overlap',
    ],
    ["two that overlap when the later is declared first", { b: { from: "30s", to: "2m" }, a: { from: "0s", to: "31s" } }, "overlap"],
    ["one that closes as it opens", { a: { from: "1m", to: "60s" } }, 'perf.periods "a" opens at 1:00 and closes at 1:00'],
    ["one that closes before it opens", { a: { from: "2m", to: "1m" } }, 'perf.periods "a" opens at 2:00 and closes at 1:00'],
    [
      "two baselines",
      { a: { from: "0s", to: "1m", baseline: true as const }, b: { from: "1m", to: "2m", baseline: true as const } },
      'perf.periods "a" and "b" are both the baseline',
    ],
    ["a time that is not a whole second", { a: { from: 1500, to: "1m" } }, 'perf.periods "a" has a time that is not a whole second'],
  ])("refuses %s (AM3611)", (_, periods, message) => {
    const refusal = refusalOf(() => resolveLoadPeriods(periods));
    expect(refusal).toMatchObject({ code: AM3611, exitCode: 2 });
    expect(refusal.message).toContain(message);
  });

  it("refuses one that closes after the load's planned end (AM3611)", () => {
    const refusal = refusalOf(() => resolveLoadPeriods(declared, 315_000));
    expect(refusal).toMatchObject({ code: AM3611, exitCode: 2 });
    expect(refusal.message).toContain('perf.periods "API under the feed" closes at 6m, after the load\'s planned end, 5m 15s');
  });

  it("puts a moment in the period it is due in: from its first millisecond, and not at its last", () => {
    const periods = resolveLoadPeriods(declared);
    expect([0, 59_999.9, 60_000, 89_999, 90_000, 359_999, 360_000].map((at) => periodAt(periods, at))).toEqual([
      "API alone",
      "API alone",
      undefined,
      undefined,
      "API under the feed",
      "API under the feed",
      undefined,
    ]);
  });

  it("says them in one line of the header, the baseline marked", () => {
    expect(periodHeaderLine(resolveLoadPeriods(declared))).toBe(
      "Periods: API alone 0:00-1:00 (baseline) · API under the feed 1:30-6:00"
    );
  });

  it("keeps the steps and operations any threshold names, the periods' own included", () => {
    const plan = periodPlanOf({
      periods: declared,
      thresholds: {
        steps: { "I read the menu": { p95: "< 1s" } },
        operations: { readMenu: { p95: "< 1s" } },
        periods: {
          "API under the feed": { steps: { "I search the menu": { p95: "< 1s" } }, operations: { searchMenu: { p95: "< 500ms" } } },
        },
      },
    });
    expect([...(plan?.steps ?? [])].sort()).toEqual(["I read the menu", "I search the menu"]);
    expect([...(plan?.operations ?? [])].sort()).toEqual(["readMenu", "searchMenu"]);
    expect(periodPlanOf({})).toBeUndefined();
    expect(periodPlanOf({ periods: {} })).toBeUndefined();
  });
});
