// The load over time as the driver counts it (design performance-mode PF57), on a fake clock: the load runtime here
// only takes its time.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeneratorHealth } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import { runLoad, type RunGroup, type RunLoadOptions } from "./run-load";
import type { RanLoad } from "./outcome";
import { SeriesBuilder, seriesPlanOf, type SeriesSecond } from "./series";

const scenario = (name: string): LoadScenario => ({ name, fullName: name, path: [], suites: [], tags: [], body: () => undefined });

/** Each iteration takes 40 ms of the fake clock. */
const load = {
  scenarios: () => [],
  loadFailures: () => [],
  setUp: async () => undefined,
  tearDown: async () => [],
  iterate: async (run: LoadScenario, start: { vu: number; timed: boolean }) => {
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { iteration: { ...start, scenario: run.fullName }, outcome: "passed" };
  },
} as unknown as LoadRuntime;

const health = () =>
  ({
    tick: () => undefined,
    stop: () => undefined,
    summary: () => ({ windows: 0, loopDelayP99Ms: 0, overloadedWindows: 0, overloaded: false, cpuMs: 0 }),
  }) as unknown as GeneratorHealth;

const clock = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) };

const steady: RunGroup = {
  name: "search",
  model: { kind: "closed", vus: 2, durationMs: 3000, pacingMs: 100 },
  startAtMs: 0,
  warmUpMs: 0,
  mix: [{ scenario: scenario("search"), weight: 1 }],
};
const late: RunGroup = {
  name: "feed",
  model: { kind: "open", stages: [{ durationMs: 1000, from: 10, to: 10 }], maxVus: 2 },
  startAtMs: 1000,
  warmUpMs: 500,
  mix: [{ scenario: scenario("feed"), weight: 1 }],
};

const plan = seriesPlanOf(undefined, [{ fullName: "search" }, { fullName: "feed" }]);

const run = async (options: Partial<RunLoadOptions>): Promise<RanLoad> => {
  const running = runLoad({ load, clock, health, smoke: false, groups: [steady, late], ...options });
  await vi.advanceTimersByTimeAsync(10_000);
  const outcome = await running;
  if (outcome.kind !== "ran") throw new Error("the load did not run");
  return outcome;
};

describe("a load's series, as it is counted (PF57)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("holds each group's counts in each second of the load's clock, a late group's zero until it is measured", async () => {
    const outcome = await run({ series: { plan, builder: new SeriesBuilder(["search", "feed"], { limitMs: 60_000 }) } });
    const points = outcome.series?.points ?? [];
    expect(points.map((point) => point.t)).toEqual([0, 1000, 2000]);
    // Two users, an iteration every 100 ms each, over three seconds.
    expect(points.map((point) => point.groups[0]?.completed)).toEqual([20, 20, 20]);
    expect(points.map((point) => point.groups[0]?.activeUsers)).toEqual([2, 2, 2]);
    // Due at 1s, warmed up for half a second: measured from 1.5s for a second, 10 a second.
    expect(points.map((point) => point.groups[1]?.completed)).toEqual([0, 5, 5]);
    expect(points.map((point) => point.groups[1]?.arrivals)).toEqual([0, 5, 5]);
    expect(points[0]?.p95).toEqual({ "scenario:search": expect.any(Number) as number });
    expect((points[1]?.p95["scenario:feed"] as number) / 40).toBeCloseTo(1, 1);
  });

  it("tells onWindow how many iterations are in flight at its end, for a worker the grace ends (D-228)", async () => {
    // Two users whose iterations each take 1.5 s: both are in flight at the first window's end.
    const slow = {
      ...load,
      iterate: async (run: LoadScenario, start: { vu: number; timed: boolean }) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        return { iteration: { ...start, scenario: run.fullName }, outcome: "passed" };
      },
    } as unknown as LoadRuntime;
    const inFlight: number[] = [];
    await run({
      load: slow,
      groups: [{ ...steady, model: { kind: "closed", vus: 2, durationMs: 3000 } }],
      onWindow: (window) => void inFlight.push(window.inFlight),
    });
    expect(inFlight[0]).toBe(2);
  });

  it("hands a worker's seconds to onWindow, each once, and leaves the rest in the outcome", async () => {
    const sent: SeriesSecond[] = [];
    const outcome = await run({ series: { plan }, onWindow: (window) => sent.push(...window.series) });
    expect(outcome.series).toBeUndefined();
    const builder = new SeriesBuilder(["search", "feed"], { limitMs: 60_000 });
    builder.add(sent);
    builder.add(outcome.seriesSeconds ?? []);
    expect(builder.figures().points.map((point) => point.groups.map((group) => group.completed))).toEqual([
      [20, 0],
      [20, 5],
      [20, 5],
    ]);
  });

  it("keeps none when none is asked for", async () => {
    const outcome = await run({});
    expect([outcome.series, outcome.seriesSeconds]).toEqual([undefined, undefined]);
  });
});
