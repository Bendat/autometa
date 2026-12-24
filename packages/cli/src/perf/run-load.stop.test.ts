// A load judged while it runs (design performance-mode PF28, D-207): every bound `stopOnFail` accepts is judged on the
// figures so far, so none can wait silently until the end. On a fake clock; the load runtime only says what ran.
import { PERF_METRICS } from "@autometa/config";
import { EventDispatcher } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeneratorHealth } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import { runLoad, type RunLoadOptions } from "./run-load";
import type { RanLoad } from "./outcome";
import { createStopCheck, evaluateThresholds, type StoppingThreshold } from "./thresholds";

const scenario = (name: string): LoadScenario => ({ name, fullName: name, path: [], suites: [], tags: [], body: () => undefined });

/** Each iteration takes `ms` of the fake clock; every other one fails. */
const fakeLoad = (ms: number): LoadRuntime => {
  let ran = 0;
  return {
    scenarios: () => [],
    loadFailures: () => [],
    setUp: async () => undefined,
    tearDown: async () => [],
    iterate: async (run: LoadScenario, start: { vu: number; timed: boolean }) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      ran += 1;
      const iteration = { ...start, scenario: run.fullName };
      return ran % 2 === 0 ? { iteration, error: new Error("The espresso machine is busy") } : { iteration };
    },
  } as unknown as LoadRuntime;
};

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

const menu = [{ scenario: scenario("Search the menu"), weight: 1 }];
/** 10 arrivals a second for 4 s on one user: each iteration of 150 ms leaves the next arrival no user, so half drop. */
const overwhelmed = { kind: "open" as const, stages: [{ durationMs: 4000, from: 10, to: 10 }], maxVus: 1, maxQueued: 0 };

const run = async (options: Partial<RunLoadOptions>): Promise<RanLoad> => {
  const running = runLoad({ load: fakeLoad(150), clock, health, smoke: false, dispatcher: EventDispatcher.create(), ...options });
  await vi.advanceTimersByTimeAsync(6000);
  const outcome = await running;
  if (outcome.kind !== "ran") throw new Error("the load did not run");
  return outcome;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a load's figures so far (PF28)", () => {
  it("carries the arrivals and drops as they happen, not only once the model has ended", async () => {
    const seen: (RanLoad["arrivals"] | undefined)[] = [];
    const outcome = await run({ mix: menu, model: overwhelmed, watch: { everyMs: 1000, check: (soFar) => void seen.push(soFar.arrivals) } });
    const midway = seen[1];
    expect(midway?.dropped).toBeGreaterThan(0);
    expect(midway?.dropped).toBeLessThan(outcome.arrivals?.dropped ?? 0);
    expect(midway?.arrived).toBeLessThan(outcome.arrivals?.arrived ?? 0);
  });

  it("stops an open load part way once a dropped bound with stopOnFail has failed", async () => {
    const thresholds = { run: { dropped: { below: "1", stopOnFail: { delay: "1s", hold: "0s" } } } };
    const check = createStopCheck(thresholds);
    const controller = new AbortController();
    let stopped: StoppingThreshold | undefined;
    let stoppedAtMs: number | undefined;
    const outcome = await run({
      mix: menu,
      model: overwhelmed,
      signal: controller.signal,
      watch: {
        everyMs: 500,
        check: (soFar) => {
          if (stopped) return;
          stopped = check(soFar);
          if (stopped) {
            stoppedAtMs = soFar.wallMs;
            controller.abort();
          }
        },
      },
    });
    expect(stopped?.result.bound.metric).toBe("dropped");
    expect(stoppedAtMs).toBeLessThan(2000);
    // It stopped: fewer arrivals than the four seconds would have brought.
    expect(outcome.arrivals?.arrived ?? 0).toBeLessThan(30);
  });

  it("judges every metric a run or a scenario may bound on the figures so far", async () => {
    let midway: RanLoad | undefined;
    await run({ mix: menu, model: overwhelmed, watch: { everyMs: 1500, check: (soFar) => void (midway ??= soFar) } });
    if (!midway) throw new Error("no check ran");
    // A bound each metric fails on this load: it has latency, errors and drops by now.
    const failing = (metric: string): string =>
      metric === "rate" ? "> 1000" : metric === "errorRate" ? "< 1%" : metric === "errors" || metric === "dropped" ? "< 1" : "< 1ms";
    const bounds = (metrics: readonly string[]) => Object.fromEntries(metrics.map((metric) => [metric, failing(metric)]));
    const results = evaluateThresholds(
      { run: bounds(PERF_METRICS.run), scenarios: { "Search the menu": bounds(PERF_METRICS.scenarios) } },
      midway
    );
    const unjudged = results.filter((result) => result.measured === undefined || result.passed).map((result) => result.bound.metric);
    expect(unjudged).toEqual([]);
    expect(results).toHaveLength(PERF_METRICS.run.length + PERF_METRICS.scenarios.length);
  });
});
