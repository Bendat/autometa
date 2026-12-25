// A load that is stopped (design performance-mode PF5): nothing sleeps out a wait it no longer needs, nothing is set up or
// measured after the stop, and no timer is left behind. On fake timers, with the load's own clock.
import { EventDispatcher } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeneratorHealth } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import { runLoad, type LoadPhase, type RunLoadOptions } from "./run-load";
import type { LoadOutcome, RanLoad } from "./outcome";

const scenario = (name: string): LoadScenario => ({ name, fullName: name, path: [], suites: [], tags: [], body: () => undefined });
const menu = [{ scenario: scenario("Search the menu"), weight: 1 }];

const fakeLoad = () => ({
  scenarios: () => [],
  loadFailures: () => [],
  setUp: vi.fn(async () => undefined),
  tearDown: vi.fn(async () => []),
  iterate: vi.fn(async (run: LoadScenario, start: { vu: number; timed: boolean }) => ({
    iteration: { ...start, scenario: run.fullName },
  })),
});

const health = () =>
  ({
    tick: () => undefined,
    stop: () => undefined,
    summary: () => ({ windows: 0, loopDelayP99Ms: 0, overloadedWindows: 0, overloaded: false, cpuMs: 0 }),
  }) as unknown as GeneratorHealth;

/** Starts a load, saying whether it has ended. */
const start = (options: Partial<RunLoadOptions>) => {
  const state: { outcome?: LoadOutcome } = {};
  const running = runLoad({
    load: fakeLoad() as unknown as LoadRuntime,
    mix: menu,
    health,
    smoke: false,
    dispatcher: EventDispatcher.create(),
    ...options,
  }).then((outcome) => (state.outcome = outcome));
  return { state, running };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a stopped load's waits", () => {
  it.each([
    ["a paced user's next slot", { model: { kind: "closed", vus: 2, iterations: 3, pacingMs: 60_000 } }],
    ["a slow open stage's next arrival", { model: { kind: "open", maxVus: 1, stages: [{ durationMs: 600_000, from: 0.01, to: 0.01 }] } }],
  ] as const)("does not sleep out %s", async (_, options) => {
    const controller = new AbortController();
    const { state } = start({ ...options, signal: controller.signal });
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.outcome).toBeUndefined();
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.outcome).toMatchObject({ kind: "ran", stopped: true });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer of its one-a-second windows or checks behind when the load ends", async () => {
    const { state } = start({ model: { kind: "closed", vus: 1, iterations: 1 }, watch: { everyMs: 5000, check: () => undefined } });
    await vi.advanceTimersByTimeAsync(0);
    expect(state.outcome).toMatchObject({ kind: "ran" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a load stopped before it starts", () => {
  it("sets nothing up, runs nothing and so tears nothing down", async () => {
    const load = fakeLoad();
    const controller = new AbortController();
    controller.abort();
    const { state } = start({
      load: load as unknown as LoadRuntime,
      smoke: true,
      model: { kind: "closed", vus: 1, iterations: 1 },
      signal: controller.signal,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(load.setUp).not.toHaveBeenCalled();
    expect(load.iterate).not.toHaveBeenCalled();
    expect(load.tearDown).not.toHaveBeenCalled();
    expect(state.outcome).toMatchObject({ kind: "ran", iterations: 0, stopped: true });
  });

  it("still tears down what a set-up hook that threw had set up, though the load was stopped while it ran", async () => {
    const load = fakeLoad();
    const controller = new AbortController();
    load.setUp.mockImplementation(async () => {
      controller.abort();
      throw new Error("the oven would not light");
    });
    await expect(
      runLoad({
        load: load as unknown as LoadRuntime,
        mix: menu,
        model: { kind: "closed", vus: 1, iterations: 1 },
        signal: controller.signal,
        health,
        dispatcher: EventDispatcher.create(),
      })
    ).rejects.toThrow("the oven would not light");
    expect(load.tearDown).toHaveBeenCalledTimes(1);
  });

  it("does not start measuring when it is stopped during the warm-up", async () => {
    const phases: LoadPhase[] = [];
    const controller = new AbortController();
    const { state } = start({
      model: { kind: "closed", vus: 1, durationMs: 5000, pacingMs: 100 },
      warmUpMs: 2000,
      signal: controller.signal,
      onPhase: (phase) => void phases.push(phase),
    });
    await vi.advanceTimersByTimeAsync(500);
    controller.abort();
    await vi.advanceTimersByTimeAsync(200);
    expect(phases).toEqual(["set-up", "warm-up", "tear-down"]);
    expect(state.outcome).toMatchObject({ kind: "ran", iterations: 0, wallMs: 0, stopped: true });
  });
});

describe("a load stopped while it gets ready", () => {
  const twoScenarios = [
    { scenario: scenario("Search the menu"), weight: 1 },
    { scenario: scenario("Order a drink"), weight: 1 },
  ];

  it("runs no smoke pass and starts no load when it is stopped during the set-up", async () => {
    const load = fakeLoad();
    const controller = new AbortController();
    load.setUp.mockImplementation(async () => controller.abort());
    const drive = vi.fn();
    const phases: LoadPhase[] = [];
    const { state } = start({
      load: load as unknown as LoadRuntime,
      mix: twoScenarios,
      model: { kind: "closed", vus: 1, iterations: 1 },
      smoke: true,
      drive,
      signal: controller.signal,
      onPhase: (phase) => void phases.push(phase),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(load.iterate).not.toHaveBeenCalled();
    expect(drive).not.toHaveBeenCalled();
    expect(phases).toEqual(["set-up", "tear-down"]);
    expect(load.tearDown).toHaveBeenCalledTimes(1);
    expect(state.outcome).toMatchObject({ kind: "ran", iterations: 0, stopped: true });
  });

  it("runs no more of the smoke pass and starts no load when it is stopped during it", async () => {
    const load = fakeLoad();
    const controller = new AbortController();
    load.iterate.mockImplementation(async (run: LoadScenario, begun: { vu: number; timed: boolean }) => {
      controller.abort();
      return { iteration: { ...begun, scenario: run.fullName } };
    });
    const drive = vi.fn();
    const phases: LoadPhase[] = [];
    const { state } = start({
      load: load as unknown as LoadRuntime,
      mix: twoScenarios,
      model: { kind: "closed", vus: 1, iterations: 1 },
      smoke: true,
      drive,
      signal: controller.signal,
      onPhase: (phase) => void phases.push(phase),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(load.iterate).toHaveBeenCalledTimes(1);
    expect(drive).not.toHaveBeenCalled();
    expect(phases).toEqual(["set-up", "smoke", "tear-down"]);
    expect(state.outcome).toMatchObject({ kind: "ran", iterations: 0, stopped: true });
  });
});

describe("a load's figures so far", () => {
  it("are worked out once a second, for the live line and the checks alike", async () => {
    const ticked: RanLoad[] = [];
    const checked: RanLoad[] = [];
    const { running } = start({
      model: { kind: "closed", vus: 1, durationMs: 3500, pacingMs: 100 },
      onTick: (soFar) => void ticked.push(soFar),
      watch: { everyMs: 1000, check: (soFar) => void checked.push(soFar) },
    });
    await vi.advanceTimersByTimeAsync(4000);
    await running;
    expect(ticked.length).toBeGreaterThanOrEqual(3);
    expect(checked).toHaveLength(ticked.length);
    checked.forEach((soFar, at) => expect(soFar.figures).toBe(ticked[at]?.figures));
  });
});
