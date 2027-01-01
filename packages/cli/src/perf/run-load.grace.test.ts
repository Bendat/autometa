// A load that is stopped, or whose iteration fails, waits for those running at most the grace (design performance-mode
// PF11, D-228): one that never ends is abandoned, and counted. On a fake clock; the load runtime only says what ran.
import { EventDispatcher } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeneratorHealth } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import { LoadFailure, runLoad, type RunLoadOptions } from "./run-load";

const scenario = (name: string): LoadScenario => ({ name, fullName: name, path: [], suites: [], tags: [], body: () => undefined });

type Turn = "hang" | "fail" | number;

/** The load's iterations in the order they start: one that never ends, one that throws after 50 ms, or one of `n` ms. */
const fakeLoad = (turns: readonly Turn[]): { load: LoadRuntime; started: () => number } => {
  let started = 0;
  const load = {
    scenarios: () => [],
    loadFailures: () => [],
    setUp: async () => undefined,
    tearDown: async () => [],
    iterate: async (run: LoadScenario, start: { vu: number; timed: boolean }) => {
      const turn = turns[started] ?? 10;
      started += 1;
      if (turn === "hang") return new Promise(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, turn === "fail" ? 50 : turn));
      if (turn === "fail") throw new Error("the till jammed");
      return { iteration: { ...start, scenario: run.fullName } };
    },
  } as unknown as LoadRuntime;
  return { load, started: () => started };
};

const health = () =>
  ({
    tick: () => undefined,
    stop: () => undefined,
    summary: () => ({ windows: 0, loopDelayP99Ms: 0, overloadedWindows: 0, overloaded: false, cpuMs: 0 }),
  }) as unknown as GeneratorHealth;

const clock = {
  now: () => Date.now(),
  sleep: (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
    }),
};

const mix = [{ scenario: scenario("Order a coffee"), weight: 1 }];

/** Runs the load on the fake clock for long enough, and says when it settled, from its start. */
const settled = async (options: Partial<RunLoadOptions> & Pick<RunLoadOptions, "load">) => {
  const start = Date.now();
  let at: number | undefined;
  const running = runLoad({ clock, health, smoke: false, dispatcher: EventDispatcher.create(), mix, graceMs: 1000, ...options });
  const outcome = running.then(
    (value) => ({ value, at: (at = Date.now() - start) }),
    (error: unknown) => ({ error, at: (at = Date.now() - start) })
  );
  await vi.advanceTimersByTimeAsync(10_000);
  expect(at).toBeDefined();
  return outcome;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a load whose iteration fails", () => {
  it("starts no more, waits for those running to end, and rejects with the first failure", async () => {
    // Two users: the first's iteration serves for 300 ms, the second's throws at 50 ms.
    const { load, started } = fakeLoad([300, "fail"]);
    const result = await settled({ load, model: { kind: "closed", vus: 2, iterations: 3 } });
    expect("error" in result && result.error).toBeInstanceOf(LoadFailure);
    const failure = (result as { error: LoadFailure }).error;
    expect(failure).toMatchObject({ message: "the till jammed", abandoned: 0 });
    expect((failure.cause as Error).message).toBe("the till jammed");
    expect(started()).toBe(2);
    expect(result.at).toBeGreaterThanOrEqual(300);
    expect(result.at).toBeLessThan(1000);
  });

  it("rejects once the grace is over though one still running never ends, and counts it abandoned", async () => {
    const { load } = fakeLoad(["hang", "fail"]);
    const result = await settled({ load, model: { kind: "closed", vus: 2, iterations: 1 } });
    const failure = (result as { error: LoadFailure }).error;
    expect(failure).toBeInstanceOf(LoadFailure);
    expect(failure).toMatchObject({ message: "the till jammed, 1 iteration abandoned after the grace", abandoned: 1 });
    // Failed at 50 ms; the grace of 1 s is from then.
    expect(result.at).toBeGreaterThanOrEqual(1050);
    expect(result.at).toBeLessThan(1100);
  });

  it("does the same on an open model, whose driver would wait for the one that never ends", async () => {
    // Two a second: the arrival at 0 never ends, the one at 500 ms throws at 550 ms.
    const { load } = fakeLoad(["hang", "fail"]);
    const result = await settled({
      load,
      model: { kind: "open", stages: [{ durationMs: 2000, from: 2, to: 2 }], maxVus: 4 },
    });
    const failure = (result as { error: LoadFailure }).error;
    expect(failure).toMatchObject({ abandoned: 1 });
    expect(result.at).toBeGreaterThanOrEqual(1550);
    expect(result.at).toBeLessThan(1600);
  });
});

describe("a load that is stopped", () => {
  it("returns once the grace is over though one still running never ends, and counts it abandoned", async () => {
    const { load } = fakeLoad(["hang"]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const result = await settled({ load, signal: controller.signal, model: { kind: "closed", vus: 1, durationMs: 5000 } });
    expect("value" in result && result.value).toMatchObject({ kind: "ran", stopped: true, abandoned: 1 });
    expect(result.at).toBeGreaterThanOrEqual(1100);
    expect(result.at).toBeLessThan(1150);
  });

  it("abandons nothing when every iteration ends within the grace", async () => {
    const { load } = fakeLoad([300]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const result = await settled({ load, signal: controller.signal, model: { kind: "closed", vus: 1, durationMs: 5000 } });
    const value = (result as { value: { abandoned?: number } }).value;
    expect(value).toMatchObject({ kind: "ran", stopped: true });
    expect(value.abandoned).toBeUndefined();
    expect(result.at).toBeLessThan(400);
  });
});
