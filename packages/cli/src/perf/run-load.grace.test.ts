// A load that is stopped, or whose iteration fails, waits for those running at most the grace (design performance-mode
// PF11, D-228): one that never ends is abandoned, and counted. On a fake clock; the load runtime only says what ran.
import { clearSecrets, registerSecrets } from "@autometa/env";
import { EventDispatcher } from "@autometa/events";
import { inTeardownOf } from "@autometa/suite-tree/internal";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GeneratorHealth } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import type { RanLoad } from "./outcome";
import { LoadFailure, runLoad, type RunLoadOptions } from "./run-load";
import { evaluateThresholds } from "./thresholds";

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

/**
 * Runs the load on the fake clock for long enough, and says when it settled, from its start. With `realTurns`, the
 * clock moves 100 ms at a time with a turn of the real event loop between, as Node reports a rejection nobody handled.
 */
const settled = async (options: Partial<RunLoadOptions> & Pick<RunLoadOptions, "load">, realTurns = false) => {
  const start = Date.now();
  let at: number | undefined;
  const running = runLoad({ clock, health, smoke: false, dispatcher: EventDispatcher.create(), mix, graceMs: 1000, ...options });
  const outcome = running.then(
    (value) => ({ value, at: (at = Date.now() - start) }),
    (error: unknown) => ({ error, at: (at = Date.now() - start) })
  );
  if (realTurns) {
    for (let step = 0; step < 100; step += 1) {
      // eslint-disable-next-line no-await-in-loop -- the clock and the real loop take turns
      await vi.advanceTimersByTimeAsync(100);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setImmediate(resolve));
    }
  } else {
    await vi.advanceTimersByTimeAsync(10_000);
  }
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
    expect(failure).toMatchObject({ message: "the till jammed", abandoned: 0, graceMs: 1000 });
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

describe("a load whose schedule ends", () => {
  it("waits for those running at most the grace from its planned end, and counts one that never ends abandoned", async () => {
    // One user for half a second: an iteration of 100 ms, then one that never ends.
    const { load } = fakeLoad([100, "hang"]);
    const result = await settled({ load, model: { kind: "closed", vus: 1, durationMs: 500 } });
    expect("value" in result && result.value).toMatchObject({ kind: "ran", stopped: false, abandoned: 1 });
    // The schedule was over at 500 ms; the grace of 1 s is from then.
    expect(result.at).toBeGreaterThanOrEqual(1500);
    expect(result.at).toBeLessThan(1600);
  });

  it("does the same on an open model, from the end of its last stage", async () => {
    const { load } = fakeLoad(["hang"]);
    const result = await settled({ load, model: { kind: "open", stages: [{ durationMs: 1000, from: 1, to: 1 }], maxVus: 2 } });
    expect("value" in result && result.value).toMatchObject({ kind: "ran", stopped: false, abandoned: 1 });
    expect(result.at).toBeGreaterThanOrEqual(2000);
    expect(result.at).toBeLessThan(2100);
  });

  it("takes a model of a count's end from the ceiling on its length", async () => {
    const { load } = fakeLoad(["hang"]);
    const result = await settled({ load, model: { kind: "closed", vus: 1, iterations: 5 }, limitMs: 500 });
    expect("value" in result && result.value).toMatchObject({ kind: "ran", abandoned: 1 });
    expect(result.at).toBeGreaterThanOrEqual(1500);
    expect(result.at).toBeLessThan(1600);
  });

  it("abandons nothing, and waits no grace, when every iteration ends with the schedule", async () => {
    const { load } = fakeLoad([100, 100, 100, 100, 100]);
    const result = await settled({ load, model: { kind: "closed", vus: 1, durationMs: 500 } });
    const value = (result as { value: { abandoned?: number } }).value;
    expect(value.abandoned).toBeUndefined();
    expect(result.at).toBeLessThan(700);
  });
});

describe("a load whose grace ran out", () => {
  /** A load whose iterations take 100 ms, and when each started, from the load's start. */
  const slowLoad = (): { load: LoadRuntime; startedAt: number[] } => {
    const startedAt: number[] = [];
    const began = Date.now();
    const { load } = fakeLoad(Array.from({ length: 50 }, () => 100));
    const iterate = load.iterate.bind(load);
    return {
      load: { ...load, iterate: (...args: Parameters<LoadRuntime["iterate"]>) => (startedAt.push(Date.now() - began), iterate(...args)) } as LoadRuntime,
      startedAt,
    };
  };

  it.each([
    ["closed", { kind: "closed", vus: 1, durationMs: 10 }],
    ["open", { kind: "open", stages: [{ durationMs: 10, from: 100, to: 100 }], maxVus: 2 }],
  ] as const)("starts nothing once it has returned, though a warm-up iteration outlived the grace: %s", async (_kind, model) => {
    // The warm-up's iteration takes 100 ms; the schedule ends at 20 ms and its grace of 10 ms at 30.
    const { load, startedAt } = slowLoad();
    const result = await settled({ load, model, warmUpMs: 10, graceMs: 10 });
    expect("value" in result && result.value).toMatchObject({ kind: "ran", abandoned: 1 });
    expect(result.at).toBeLessThan(100);
    expect(startedAt.length).toBeGreaterThan(0);
    expect(startedAt.filter((at) => at > result.at)).toEqual([]);
  });
});

describe("a load whose tear-down never ends", () => {
  const hung = (tearDown: () => Promise<never>): LoadRuntime => ({ ...fakeLoad([]).load, tearDown }) as unknown as LoadRuntime;
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  it("goes on once the grace is over, with a timeout that names the fixture it was still running", async () => {
    const load = hung(() => inTeardownOf({ kind: "fixture", name: "db" }, never));
    const result = await settled({ load, model: { kind: "closed", vus: 1, durationMs: 500 } });
    const value = (result as { value: RanLoad }).value;
    expect(value.teardownFailures).toEqual([
      {
        kind: "timeout",
        graceMs: 1000,
        during: { kind: "fixture", name: "db" },
        error: 'the tear-down was still running fixture "db" when the 1 s grace ran out',
        count: 1,
      },
    ]);
    // The schedule ended at 500 ms, with nothing running; the tear-down had the grace of 1 s from then.
    expect(result.at).toBeGreaterThanOrEqual(1500);
    expect(result.at).toBeLessThan(1600);
  });

  it("says no fixture or hook when the tear-down was inside neither", async () => {
    const result = await settled({ load: hung(never), model: { kind: "closed", vus: 1, durationMs: 500 } });
    expect((result as { value: RanLoad }).value.teardownFailures).toEqual([
      { kind: "timeout", graceMs: 1000, error: "the tear-down was still running when the 1 s grace ran out", count: 1 },
    ]);
  });

  it("still rejects with the load's failure when its tear-down then never ends", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    try {
      const load = { ...fakeLoad(["fail"]).load, tearDown: never } as unknown as LoadRuntime;
      const result = await settled({ load, model: { kind: "closed", vus: 1, iterations: 1 } });
      expect((result as { error: unknown }).error).toBeInstanceOf(LoadFailure);
      // Failed at 50 ms, nothing left running: the tear-down's grace is from then.
      expect(result.at).toBeGreaterThanOrEqual(1050);
      expect(result.at).toBeLessThan(1150);
      expect(String(warn.mock.calls[0]?.[0])).toContain("Teardown timed out after the 1 s grace");
    } finally {
      warn.mockRestore();
    }
  });

  it("masks what it warns of, as every line a load prints is", async () => {
    registerSecrets({ CAFE_TILL_CODE: "tillcode-4417" });
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    try {
      const tearDown = () => inTeardownOf({ kind: "fixture", name: "till tillcode-4417" }, never);
      const load = { ...fakeLoad(["fail"]).load, tearDown } as unknown as LoadRuntime;
      await settled({ load, model: { kind: "closed", vus: 1, iterations: 1 } });
      const warned = warn.mock.calls.map((call) => String(call[0])).join("\n");
      expect(warned).toContain('fixture "till ‹CAFE_TILL_CODE›"');
      expect(warned).not.toContain("tillcode-4417");
    } finally {
      warn.mockRestore();
      clearSecrets();
    }
  });
});

describe("a load whose own callbacks fail", () => {
  const spies = () => {
    const stopped = { health: 0, holding: 0 };
    return {
      stopped,
      health: () =>
        ({
          tick: () => undefined,
          stop: () => void (stopped.health += 1),
          summary: () => ({ windows: 0, loopDelayP99Ms: 0, overloadedWindows: 0, overloaded: false, cpuMs: 0 }),
        }) as unknown as GeneratorHealth,
      exemplars: {
        listen: () => () => void (stopped.holding += 1),
        record: () => undefined,
        candidates: () => [],
      } as unknown as NonNullable<RunLoadOptions["exemplars"]>,
    };
  };

  it.each([
    ["a check on its own beat", { watch: { everyMs: 500, check: () => { throw new Error("the check broke"); } } }],
    ["a check on the live line's beat", { watch: { everyMs: 1000, check: () => { throw new Error("the check broke"); } } }],
    ["the live line", { onTick: () => { throw new Error("the check broke"); } }],
  ] as const)("halts when %s throws, rejects with a LoadFailure, and still cleans up", async (_name, callbacks) => {
    // The real event loop turns between the fake clock's steps: setImmediate is left real.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { load, started } = fakeLoad([]);
      const { stopped, health: own, exemplars } = spies();
      const result = await settled(
        { load, health: own, exemplars, model: { kind: "closed", vus: 1, durationMs: 5000 }, ...callbacks },
        true
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
      const failure = (result as { error: LoadFailure }).error;
      expect(failure).toBeInstanceOf(LoadFailure);
      expect((failure.cause as Error).message).toBe("the check broke");
      // It halted: no iteration started long after the throw, at 0.5 s or 1 s.
      expect(started()).toBeLessThan(150);
      expect(stopped).toEqual({ health: 1, holding: 1 });
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("a load whose open driver is abandoned", () => {
  it("keeps the arrivals it dropped, so a dropped bound still fails", async () => {
    // One user, no queue, ten a second: the first arrival never ends, so each after it is dropped until the stop.
    const { load } = fakeLoad(["hang"]);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 450);
    const result = await settled({
      load,
      signal: controller.signal,
      model: { kind: "open", stages: [{ durationMs: 2000, from: 10, to: 10 }], maxVus: 1, maxQueued: 0 },
    });
    const outcome = (result as { value: RanLoad }).value;
    expect(outcome).toMatchObject({ kind: "ran", stopped: true, abandoned: 1, arrivals: { arrived: 5, dropped: 4 } });
    const [dropped] = evaluateThresholds({ run: { dropped: "= 0" } }, outcome);
    expect(dropped).toMatchObject({ passed: false, measured: 4 });
  });
});

describe("a load stopped before it starts (D-228)", () => {
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  it("abandons a set-up that never ends once the grace from the stop is over, and tears down", async () => {
    const stop = new AbortController();
    let tornDown = 0;
    const { load } = fakeLoad([]);
    const tearDown = async (): Promise<[]> => {
      tornDown += 1;
      return [];
    };
    const hung = { ...load, setUp: never, tearDown } as unknown as LoadRuntime;
    setTimeout(() => stop.abort(), 300);
    const { value, at } = await settled({ load: hung, smoke: true, signal: stop.signal, model: { kind: "closed", vus: 1, durationMs: 5000 } });
    expect(value).toEqual({ kind: "cut-short", phase: "set-up", graceMs: 1000 });
    expect(at).toBeGreaterThanOrEqual(1300);
    expect(at).toBeLessThan(1500);
    expect(tornDown).toBe(1);
  });

  it("goes on as a share stopped before it started, in a worker, with nothing measured", async () => {
    const stop = new AbortController();
    const { load, started } = fakeLoad([]);
    const hung = { ...load, setUp: never } as unknown as LoadRuntime;
    setTimeout(() => stop.abort(), 300);
    const { value, at } = await settled({ load: hung, signal: stop.signal, model: { kind: "closed", vus: 1, durationMs: 5000 } });
    expect(value).toMatchObject({ kind: "ran", stopped: true, iterations: 0 });
    expect(at).toBeLessThan(1500);
    expect(started()).toBe(0);
  });

  it("abandons a smoke iteration that never ends once the grace from the stop is over, and runs no more", async () => {
    const stop = new AbortController();
    const { load, started } = fakeLoad(["hang", 10]);
    const two = [...mix, { scenario: scenario("Pay for it"), weight: 1 }];
    setTimeout(() => stop.abort(), 300);
    const { value, at } = await settled({ load, mix: two, smoke: true, signal: stop.signal, model: { kind: "closed", vus: 1, durationMs: 5000 } });
    expect(value).toEqual({ kind: "cut-short", phase: "smoke", scenario: "Order a coffee", graceMs: 1000 });
    expect(at).toBeGreaterThanOrEqual(1300);
    expect(at).toBeLessThan(1500);
    expect(started()).toBe(1);
  });

  it("waits for a slow set-up that ends within the grace, then starts no load", async () => {
    const stop = new AbortController();
    const { load, started } = fakeLoad([]);
    const slow = { ...load, setUp: () => new Promise((resolve) => setTimeout(resolve, 500)) } as unknown as LoadRuntime;
    setTimeout(() => stop.abort(), 300);
    const { value } = await settled({ load: slow, signal: stop.signal, model: { kind: "closed", vus: 1, durationMs: 5000 } });
    expect(value).toMatchObject({ kind: "ran", stopped: true, iterations: 0 });
    expect(started()).toBe(0);
  });
});
