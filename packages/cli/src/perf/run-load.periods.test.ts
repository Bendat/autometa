// What a load keeps by period (design performance-mode PF54), on a fake clock: an iteration is counted in the period the
// time it was due falls in, however late it ran. The load runtime here only says which scenario ran.
import { EventDispatcher } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeneratorHealth } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import type { PeriodPlan } from "./periods";
import { runLoad, type RunGroup, type RunLoadOptions } from "./run-load";
import type { RanLoad } from "./outcome";

const scenario = (name: string): LoadScenario => ({ name, fullName: name, path: [], suites: [], tags: [], body: () => undefined });

/** Each iteration takes `ms` of the fake clock. */
const fakeLoad = (ms: number): LoadRuntime =>
  ({
    scenarios: () => [],
    loadFailures: () => [],
    setUp: async () => undefined,
    tearDown: async () => [],
    iterate: async (run: LoadScenario, start: { vu: number; timed: boolean; period?: string }) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return { iteration: { ...start, scenario: run.fullName }, outcome: "passed" };
    },
  }) as unknown as LoadRuntime;

const health = () =>
  ({
    tick: () => undefined,
    stop: () => undefined,
    summary: () => ({ windows: 0, loopDelayP99Ms: 0, overloadedWindows: 0, overloaded: false, cpuMs: 0 }),
  }) as unknown as GeneratorHealth;

const clock = {
  now: () => Date.now(),
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};

const plan = (...windows: readonly [string, number, number][]): PeriodPlan => ({
  periods: windows.map(([name, fromMs, toMs]) => ({ name, fromMs, toMs })),
  steps: new Set(),
  operations: new Set(),
});

const run = async (options: Partial<RunLoadOptions>, takesMs = 10, forMs = 10_000): Promise<RanLoad> => {
  const running = runLoad({ load: fakeLoad(takesMs), clock, health, smoke: false, dispatcher: EventDispatcher.create(), ...options });
  await vi.advanceTimersByTimeAsync(forMs);
  const outcome = await running;
  if (outcome.kind !== "ran") throw new Error("the load did not run");
  return outcome;
};

/** How many iterations of each scenario each period counted. */
const counted = (outcome: RanLoad) =>
  (outcome.figures.periods ?? []).map((period) => [
    period.name,
    Object.fromEntries(period.scenarios.map((each) => [each.scenario, each.latency.count])),
    period.dropped,
  ]);

const menu = [{ scenario: scenario("menu"), weight: 1 }];
const open = (durationMs: number, maxVus: number, maxQueued?: number) => ({
  kind: "open" as const,
  stages: [{ durationMs, from: 10, to: 10 }],
  maxVus,
  ...(maxQueued !== undefined ? { maxQueued } : {}),
});

describe("what a load keeps by period (PF54)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts an arrival due on a period's first millisecond in it, and one due at its end in the next", async () => {
    const outcome = await run({
      mix: menu,
      model: open(3000, 5),
      periods: plan(["first", 0, 1000], ["second", 1000, 2000], ["after a gap", 2500, 3000]),
    });
    // Arrivals every 100 ms from 0: 0..900, 1000..1900, then 2500..2900 of the last second.
    expect(counted(outcome)).toEqual([
      ["first", { menu: 10 }, 0],
      ["second", { menu: 10 }, 0],
      ["after a gap", { menu: 5 }, 0],
    ]);
    // Every iteration still counts for the load.
    expect(outcome.iterations).toBe(30);
  });

  it("counts a late iteration where it was due, not where it ran (PF7)", async () => {
    // One user and 300 ms an iteration: the arrivals due in the first second run until three seconds in.
    const outcome = await run(
      { mix: menu, model: open(1000, 1, 20), periods: plan(["due", 0, 1000], ["ran", 1000, 4000]) },
      300
    );
    expect(counted(outcome)).toEqual([
      ["due", { menu: 10 }, 0],
      ["ran", {}, 0],
    ]);
    // From when each was due: the last, due at 900 ms, ends at 3000 ms.
    expect(outcome.figures.periods?.[0]?.scenarios[0]?.latency.max).toBe(2100);
  });

  it("counts a dropped arrival in the period it was due", async () => {
    const outcome = await run(
      { mix: menu, model: open(2000, 1, 0), periods: plan(["first", 0, 1000], ["second", 1000, 2000]) },
      150
    );
    // Each iteration outlasts one arrival: every other one finds no user free.
    expect(counted(outcome)).toEqual([
      ["first", { menu: 5 }, 5],
      ["second", { menu: 5 }, 5],
    ]);
  });

  it("is on the load's clock: a warm-up's time is in it, and what ran unmeasured in it is not counted", async () => {
    const outcome = await run({
      mix: menu,
      model: { kind: "closed", vus: 1, durationMs: 1000, pacingMs: 100 },
      warmUpMs: 1000,
      periods: plan(["warming", 0, 1000], ["measured", 1000, 1500]),
    });
    expect(counted(outcome)).toEqual([
      ["warming", {}, 0],
      ["measured", { menu: 5 }, 0],
    ]);
  });

  it("is on the load's clock for every group, whenever the group starts", async () => {
    const feed: RunGroup = {
      name: "feed",
      model: open(1000, 2),
      startAtMs: 500,
      warmUpMs: 500,
      mix: [{ scenario: scenario("feed"), weight: 1 }],
    };
    const search: RunGroup = {
      name: "search",
      model: { kind: "closed", vus: 1, durationMs: 2000, pacingMs: 500 },
      startAtMs: 0,
      warmUpMs: 0,
      mix: [{ scenario: scenario("search"), weight: 1 }],
    };
    const outcome = await run({ groups: [search, feed], periods: plan(["alone", 0, 1000], ["under the feed", 1000, 2000]) });
    expect(counted(outcome)).toEqual([
      ["alone", { search: 2 }, 0],
      ["under the feed", { search: 2, feed: 10 }, 0],
    ]);
  });

  it("says how far the load's clock has got, so a period's bounds are checked while it is open", async () => {
    const seen: (number | undefined)[] = [];
    const watch = { everyMs: 500, check: (soFar: RanLoad) => void seen.push(soFar.clockMs) };
    await run({ mix: menu, model: { kind: "closed", vus: 1, durationMs: 1000, pacingMs: 100 }, warmUpMs: 1000, watch });
    // Checked while measuring, on the clock that ran through the warm-up: half a second measured is 1.5 s in.
    expect(seen).toEqual([1500, 2000]);
  });

  it("keeps no periods when the load declares none", async () => {
    const outcome = await run({ mix: menu, model: open(500, 2) });
    expect(outcome.figures).not.toHaveProperty("periods");
  });
});
