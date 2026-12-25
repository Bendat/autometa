// The schedule of a load with groups (design performance-mode PF48-PF50), on a fake clock: the load runtime here only
// says which scenario ran, when, and whether it was timed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createPicker } from "./driver";
import type { GeneratorHealth } from "./generator-health";
import { groupSeed } from "./groups";
import { loadScenarioId, type LoadRuntime, type LoadScenario } from "./load-runtime";
import { runLoad, type RunGroup, type RunLoadOptions } from "./run-load";
import type { RanLoad } from "./outcome";

const scenario = (name: string): LoadScenario => ({
  name,
  fullName: name,
  path: [],
  suites: [],
  tags: [],
  body: () => undefined,
});

interface Ran {
  readonly name: string;
  readonly at: number;
  readonly timed: boolean;
}

/** Each iteration takes 10 ms of the fake clock. */
const fakeLoad = (log: Ran[]): LoadRuntime =>
  ({
    scenarios: () => [],
    loadFailures: () => [],
    setUp: async () => undefined,
    tearDown: async () => [],
    iterate: async (run: LoadScenario, start: { vu: number; timed: boolean }) => {
      log.push({ name: run.name, at: Date.now(), timed: start.timed });
      await new Promise((resolve) => setTimeout(resolve, 10));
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

const steady: RunGroup = {
  name: "steady",
  model: { kind: "closed", vus: 1, durationMs: 2000, pacingMs: 100 },
  startAtMs: 0,
  warmUpMs: 0,
  mix: [{ scenario: scenario("search"), weight: 1 }],
};
const late: RunGroup = {
  name: "late",
  model: { kind: "open", stages: [{ durationMs: 1000, from: 10, to: 10 }], maxVus: 2 },
  startAtMs: 500,
  warmUpMs: 300,
  mix: [{ scenario: scenario("feed"), weight: 1 }],
};

const run = async (options: Partial<RunLoadOptions>, log: Ran[], forMs = 5000): Promise<RanLoad> => {
  const running = runLoad({ load: fakeLoad(log), clock, health, smoke: false, ...options });
  await vi.advanceTimersByTimeAsync(forMs);
  const outcome = await running;
  if (outcome.kind !== "ran") throw new Error("the load did not run");
  return outcome;
};

const iterationsOf = (outcome: RanLoad, name: string): number =>
  outcome.figures.scenarios.find((each) => each.scenario === name)?.latency.count ?? 0;

describe("the schedule of a load with groups (PF48)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("says in each window which of its arrivals were paced slots, for a worker that may be lost (PF26)", async () => {
    const windows: Parameters<NonNullable<RunLoadOptions["onWindow"]>>[0][] = [];
    await run({ groups: [steady, late], onWindow: (window) => void windows.push(window) }, []);
    // The first second: ten of the search's slots and two of the feed's arrivals, at 800 and 900 ms.
    expect(windows[0]).toMatchObject({ arrivals: { arrived: 12, dropped: 0 }, paced: { arrived: 10, dropped: 0 } });
  });

  it("starts each group at its start, warms it up untimed there, then measures it on its own schedule", async () => {
    const log: Ran[] = [];
    const outcome = await run({ groups: [steady, late] }, log);
    const feed = log.filter((each) => each.name === "feed");
    // 300 ms of the model at 10 a second from 500 ms: three warm-up arrivals, then the measured schedule from 800 ms.
    expect(feed.filter((each) => !each.timed).map((each) => each.at)).toEqual([500, 600, 700]);
    expect(feed.filter((each) => each.timed).map((each) => each.at)).toEqual([800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700]);
    expect(log.filter((each) => each.name === "search").map((each) => each.at).slice(0, 3)).toEqual([0, 100, 200]);
    expect(iterationsOf(outcome, "feed")).toBe(10);
    expect(iterationsOf(outcome, "search")).toBe(20);
    expect(outcome.iterations).toBe(30);
    // The feed's ten arrivals and the search's twenty paced slots, none dropped.
    expect(outcome.arrivals).toEqual({ arrived: 30, dropped: 0 });
    expect(outcome.paced).toEqual({ arrived: 20, dropped: 0 });
    // Due and started together: the feed's latency is its own 10 ms, never the 500 ms it waited to start.
    expect(outcome.figures.scenarios.find((each) => each.scenario === "feed")?.latency.max).toBeLessThan(20);
    expect(outcome.groups).toEqual([
      { name: "steady", scenarios: [loadScenarioId({ fullName: "search" })], startMs: 0, endMs: 2000 },
      // The feed's schedule is a second long from 800 ms: it is measured to 1800, though its last arrival ends at 1710.
      { name: "late", scenarios: [loadScenarioId({ fullName: "feed" })], startMs: 800, endMs: 1800 },
    ]);
    // The load ends when the last group ends.
    expect(outcome.wallMs).toBe(2000);
  });

  it("measures the load from the first group to start being measured", async () => {
    const outcome = await run({ groups: [late] }, []);
    expect(outcome.wallMs).toBe(1000);
    expect(outcome.groups?.[0]).toMatchObject({ startMs: 800, endMs: 1800 });
  });

  it("does not wait out a group's start once the load is stopped", async () => {
    const log: Ran[] = [];
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 250);
    const outcome = await run({ groups: [steady, { ...late, startAtMs: 60_000 }], signal: stop.signal }, log, 1000);
    expect(log.some((each) => each.name === "feed")).toBe(false);
    expect(outcome.stopped).toBe(true);
    expect(outcome.groups?.[1]).toMatchObject({ startMs: 60_300, endMs: 60_300 });
  });

  it("runs a worker's share that carries no group, and ends with nothing measured", async () => {
    const outcome = await run({ groups: [] }, []);
    expect(outcome).toMatchObject({ iterations: 0, groups: [] });
  });

  it("starts a worker's share of a group later by its stagger", async () => {
    const log: Ran[] = [];
    await run({ groups: [{ ...late, offsetMs: 50 }] }, log);
    expect(log[0]?.at).toBe(550);
    expect(log.find((each) => each.timed)?.at).toBe(850);
  });

  it("picks each group from a stream of its own, so changing one group never changes another's sequence (PF50)", async () => {
    const mix = ["a", "b", "c"].map((name) => ({ scenario: scenario(name), weight: 1 }));
    const picker: RunGroup = { name: "picker", model: { kind: "closed", vus: 1, iterations: 12 }, startAtMs: 0, warmUpMs: 0, mix };
    const picked = async (other: RunGroup): Promise<string[]> => {
      const log: Ran[] = [];
      await run({ groups: [picker, other], seed: 7 }, log);
      return log.filter((each) => ["a", "b", "c"].includes(each.name)).map((each) => each.name);
    };
    const beside = await picked(steady);
    expect(beside).toHaveLength(12);
    expect(await picked(late)).toEqual(beside);
    const expected = createPicker(mix.map((each) => ({ item: each.scenario.name, weight: 1 })), groupSeed(7, "picker"));
    expect(beside).toEqual(Array.from({ length: 12 }, expected));
  });

  it("measures a load with one model as one group, named default, from the end of its warm-up", async () => {
    const log: Ran[] = [];
    const mix = [{ scenario: scenario("search"), weight: 1 }];
    const model = { kind: "closed", vus: 1, durationMs: 1000, pacingMs: 100 } as const;
    const outcome = await run({ mix, model, warmUpMs: 300 }, log);
    expect(outcome.groups).toEqual([{ name: "default", scenarios: ["search"], startMs: expect.any(Number), endMs: expect.any(Number) }]);
    const [span] = outcome.groups;
    expect(span?.startMs).toBe(300);
    expect((span?.endMs ?? 0) - (span?.startMs ?? 0)).toBe(outcome.wallMs);
    // The picks are those of the plain seed, as a load with one model has always made them.
    expect(log.filter((each) => each.timed)[0]?.at).toBe(300);
  });

  it("waits out a load's whole warm-up when its last warm-up arrival is done early", async () => {
    const log: Ran[] = [];
    const mix = [{ scenario: scenario("search"), weight: 1 }];
    // Two a second: the warm-up's 300 ms holds one arrival, at 0, which ends at once.
    const model = { kind: "open", maxVus: 1, stages: [{ durationMs: 1000, from: 2, to: 2 }] } as const;
    const outcome = await run({ mix, model, warmUpMs: 300 }, log);
    expect(outcome.groups[0]?.startMs).toBe(300);
    expect(log.filter((each) => !each.timed).map((each) => each.at)).toEqual([0]);
    expect(log.filter((each) => each.timed)[0]?.at).toBe(300);
  });

  it("measures an open load to the end of its schedule, though its last arrival is done early", async () => {
    const mix = [{ scenario: scenario("search"), weight: 1 }];
    // Two a second for a second: the last arrival is due at 500 ms and done at 510.
    const model = { kind: "open", maxVus: 1, stages: [{ durationMs: 1000, from: 2, to: 2 }] } as const;
    const outcome = await run({ mix, model }, []);
    expect(outcome.groups[0]).toMatchObject({ startMs: 0, endMs: 1000 });
    expect(outcome.wallMs).toBe(1000);
  });

  it("gives onTick and the checks the second just sent to onWindow, not the empty figures after it", async () => {
    const mix = [{ scenario: scenario("search"), weight: 1 }];
    const model = { kind: "closed", vus: 1, durationMs: 2500, pacingMs: 100 } as const;
    const sent: number[] = [];
    const ticked: number[] = [];
    const checked: number[] = [];
    await run(
      {
        mix,
        model,
        onWindow: (window) => void sent.push(window.figures.scenarios[0]?.latency.count ?? 0),
        onTick: (soFar) => void ticked.push(soFar.figures.scenarios[0]?.latency.count ?? 0),
        watch: { everyMs: 1000, check: (soFar) => void checked.push(soFar.figures.scenarios[0]?.latency.count ?? 0) },
      },
      []
    );
    expect(sent).toEqual([10, 10]);
    expect(ticked).toEqual(sent);
    expect(checked).toEqual(sent);
  });
});

describe("the duration ceiling on a load that counts iterations (PF36)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const mix = [{ scenario: scenario("search"), weight: 1 }];
  const counted = { kind: "closed", vus: 2, iterations: 1000 } as const;

  it("starts no iteration at or after the limit, and keeps what ran", async () => {
    const log: Ran[] = [];
    const outcome = await run({ mix, model: counted, limitMs: 100 }, log);
    expect(outcome).toMatchObject({ cutAtLimit: true, stopped: true, iterations: 20, wallMs: 100 });
    expect(iterationsOf(outcome, "search")).toBe(20);
    expect(Math.max(...log.map((each) => each.at))).toBe(90);
  });

  it("counts the warm-up toward the limit", async () => {
    const log: Ran[] = [];
    const outcome = await run({ mix, model: counted, warmUpMs: 50, limitMs: 100 }, log);
    expect(outcome).toMatchObject({ cutAtLimit: true, iterations: 10, wallMs: 50 });
  });

  it("does not wait for a paced slot past the limit", async () => {
    const log: Ran[] = [];
    const outcome = await run({ mix, model: { ...counted, pacingMs: 60_000 }, limitMs: 100 }, log);
    expect(outcome).toMatchObject({ cutAtLimit: true, iterations: 2, wallMs: 10 });
  });

  it("says nothing of a load that ran its iterations, or that has a length of its own", async () => {
    const inTime = await run({ mix, model: { kind: "closed", vus: 1, iterations: 3 }, limitMs: 100 }, []);
    expect(inTime).toMatchObject({ iterations: 3, stopped: false });
    expect(inTime).not.toHaveProperty("cutAtLimit");
    // Its own duration ends it at the limit: that is the load running its course.
    const timed = await run({ mix, model: { kind: "closed", vus: 1, durationMs: 100, iterations: 1000 }, limitMs: 100 }, []);
    expect(timed).toMatchObject({ iterations: 10, stopped: false });
    expect(timed).not.toHaveProperty("cutAtLimit");
  });

  it("stops a group that counts iterations at the limit, and lets the others run their course", async () => {
    const counting: RunGroup = { ...steady, name: "counting", model: counted, mix: [{ scenario: scenario("feed"), weight: 1 }] };
    const outcome = await run({ groups: [{ ...steady, model: { kind: "closed", vus: 1, durationMs: 150, pacingMs: 50 } }, counting], limitMs: 200 }, []);
    expect(outcome).toMatchObject({ cutAtLimit: true, stopped: true });
    expect([iterationsOf(outcome, "search"), iterationsOf(outcome, "feed")]).toEqual([3, 40]);
    expect(outcome.groups.map((group) => group.endMs)).toEqual([150, 200]);
  });
});
