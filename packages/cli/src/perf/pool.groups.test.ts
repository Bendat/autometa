// How a load with groups is shared between worker processes and added up (design performance-mode PF49). The workers
// here are stand-ins that answer as a worker does; no process starts.
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import { describe, expect, it } from "vitest";

import { LatencyHistogram } from "./histogram";
import type { LoadFigures } from "./measurements";
import { runPooledLoad, type PoolGroup } from "./pool";
import type { LoadMainMessage, LoadWorkerInit } from "./pool-protocol";
import { SeriesBuilder, type SeriesSecond } from "./series";

const groups: readonly PoolGroup[] = [
  {
    name: "feed",
    model: { kind: "open", stages: [{ durationMs: 1000, from: 20, to: 20 }], maxVus: 8 },
    startAtMs: 500,
    warmUpMs: 100,
    mix: [{ scenario: "Place an order", weight: 1 }],
  },
  {
    name: "search",
    model: { kind: "closed", vus: 1, durationMs: 1000 },
    startAtMs: 0,
    warmUpMs: 0,
    mix: [{ scenario: "Search the menu", weight: 2 }],
  },
];

/** A worker that says it is ready, and on "start" reports the spans `spansOf` gives it and ends. */
const standIns = (
  spansOf: (init: LoadWorkerInit) => readonly { name: string; startMs: number; endMs: number }[],
  runsForMs = 0,
  cut: (init: LoadWorkerInit) => boolean = () => false,
  measured: (init: LoadWorkerInit) => Partial<LoadFigures> = () => ({}),
  seconds: (init: LoadWorkerInit) => { window: SeriesSecond[]; done: SeriesSecond[] } = () => ({ window: [], done: [] })
) => {
  const inits: LoadWorkerInit[] = [];
  const start = (): ChildProcess => {
    let own: LoadWorkerInit | undefined;
    const child = Object.assign(new EventEmitter(), {
      connected: true,
      exitCode: null as number | null,
      signalCode: null,
      kill: () => true,
      send: (message: LoadMainMessage) => {
        if (message.type === "load") {
          own = message.init;
          inits.push(message.init);
          queueMicrotask(() => child.emit("message", { type: "ready", version: message.version }));
        } else if (message.type === "start") {
          setTimeout(() => {
            const figures = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0, ...measured(own as LoadWorkerInit) };
            const spans = spansOf(own as LoadWorkerInit).map((span) => ({ ...span, scenarios: [] }));
            const limited = cut(own as LoadWorkerInit) ? { cutAtLimit: true as const } : {};
            const series = seconds(own as LoadWorkerInit);
            const nothing = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };
            child.emit("message", { type: "window", figures: nothing, iterations: 0, series: series.window });
            child.emit("message", { type: "done", done: { figures, iterations: 1, series: series.done, groups: spans, ...limited } });
            child.emit("message", { type: "torn-down", failures: [] });
            child.exitCode = 0;
            child.emit("exit", 0);
          }, runsForMs);
        }
      },
    });
    return child as unknown as ChildProcess;
  };
  return { inits, start };
};

const readRunFixture = async () => ({ value: "" });
const init = { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] };

describe("a load with groups over workers (PF49)", () => {
  it("gives every worker its share of each group, one user to each of the first workers of a small closed group", async () => {
    const workers = standIns(() => []);
    await runPooledLoad({ readRunFixture, workers: 2, init, groups, seed: 3, start: workers.start });
    expect(workers.inits.map((each) => each.seed)).toEqual([3, 4]);
    expect(workers.inits.map((each) => each.model)).toEqual([undefined, undefined]);
    // 20 a second in all: each worker keeps the whole schedule and sends every other arrival; the search's one user is
    // the first's.
    expect(workers.inits[0]?.loadGroups).toEqual([
      {
        ...groups[0],
        model: { kind: "open", stages: [{ durationMs: 1000, from: 20, to: 20 }], maxVus: 4, share: { of: 2, index: 0 } },
        offsetMs: 0,
      },
      { ...groups[1], offsetMs: 0 },
    ]);
    expect(workers.inits[1]?.loadGroups).toEqual([
      {
        ...groups[0],
        model: { kind: "open", stages: [{ durationMs: 1000, from: 20, to: 20 }], maxVus: 4, share: { of: 2, index: 1 } },
        offsetMs: 0,
      },
    ]);
  });

  it("measures each group from its earliest worker to its latest, and the load over them all", async () => {
    const workers = standIns((own) =>
      own.number === 1
        ? [
            { name: "feed", startMs: 610, endMs: 1600 },
            { name: "search", startMs: 2, endMs: 1002 },
          ]
        : [{ name: "feed", startMs: 650, endMs: 1700 }]
    );
    const outcome = await runPooledLoad({ readRunFixture, workers: 2, init, groups, seed: 1, start: workers.start });
    expect(outcome.groups).toEqual([
      { name: "feed", scenarios: ["Place an order"], startMs: 610, endMs: 1700 },
      { name: "search", scenarios: ["Search the menu"], startMs: 2, endMs: 1002 },
    ]);
    expect(outcome.wallMs).toBe(1698);
    expect(outcome.iterations).toBe(2);
  });

  it("says a group no worker measured started when it was due and took no time", async () => {
    const workers = standIns(() => [{ name: "feed", startMs: 600, endMs: 600 }]);
    const outcome = await runPooledLoad({ readRunFixture, workers: 1, init, groups, seed: 1, start: workers.start });
    expect(outcome.groups?.map((group) => [group.startMs, group.endMs])).toEqual([
      [600, 600],
      [0, 0],
    ]);
    expect(outcome.wallMs).toBe(0);
  });

  it("ends a group's time so far where its schedule does, while other groups go on", async () => {
    const workers = standIns(() => [], 150);
    const short = { name: "search", startAtMs: 0, warmUpMs: 0, mix: [{ scenario: "Search the menu", weight: 1 }], model: { kind: "closed" as const, vus: 1, durationMs: 20 } };
    const ends: (number | undefined)[] = [];
    // A scenario's rate is judged over its group's time: a finished group's must not grow and its rate decay.
    const check = (soFar: { groups?: readonly { endMs: number }[] }) => ends.push(soFar.groups?.[0]?.endMs);
    await runPooledLoad({ readRunFixture, workers: 1, init, groups: [short], seed: 1, start: workers.start, watch: { everyMs: 50, check } });
    expect(ends.length).toBeGreaterThan(0);
    expect(ends.at(-1)).toBe(20);
  });

  it("measures a load with one model from the end of its warm-up, as one group", async () => {
    const workers = standIns((own) => [{ name: "default", startMs: own.number === 1 ? 1002 : 1010, endMs: own.number === 1 ? 6000 : 6002 }]);
    const model = { kind: "closed" as const, vus: 2, durationMs: 5000 };
    const mix = [{ scenario: "Search the menu", weight: 1 }];
    const outcome = await runPooledLoad({ readRunFixture, workers: 2, init: { ...init, mix, warmUpMs: 1000 }, model, seed: 1, start: workers.start });
    expect(workers.inits.map((each) => each.loadGroups)).toEqual([undefined, undefined]);
    expect(outcome.groups).toEqual([{ name: "default", scenarios: ["Search the menu"], startMs: 1002, endMs: 6002 }]);
    // Not the second the warm-up took: a rate is of what was measured, and the report's "of 5s" holds.
    expect(outcome.wallMs).toBe(5000);
  });

  it("hands every worker the duration limit, and says when one of them was stopped by it", async () => {
    const workers = standIns(() => [], 0, (own) => own.number === 2);
    const model = { kind: "closed" as const, vus: 2, iterations: 1000 };
    const outcome = await runPooledLoad({ readRunFixture, workers: 2, init: { ...init, limitMs: 1000 }, model, seed: 1, start: workers.start });
    expect(workers.inits.map((each) => each.limitMs)).toEqual([1000, 1000]);
    expect(outcome.cutAtLimit).toBe(true);
    const whole = standIns(() => []);
    expect(await runPooledLoad({ readRunFixture, workers: 1, init, model, seed: 1, start: whole.start })).not.toHaveProperty("cutAtLimit");
  });
});

describe("a load's periods over workers (PF54)", () => {
  const latency = (ms: number) => {
    const histogram = new LatencyHistogram();
    histogram.record(ms);
    return histogram.toJSON();
  };

  it("adds each worker's figures period by period", async () => {
    const workers = standIns(() => [], 0, () => false, (own) => ({
      periods: [
        {
          name: "quiet",
          scenarios: [{ scenario: "Search the menu", latency: latency(own.number * 100), errors: own.number - 1 }],
          steps: [],
          operations: [{ key: "searchMenu", latency: latency(own.number * 10), errors: 0 }],
          dropped: own.number,
        },
      ],
    }));
    const outcome = await runPooledLoad({ readRunFixture, workers: 2, init, groups, seed: 1, start: workers.start });
    const [quiet] = outcome.figures.periods ?? [];
    expect(quiet?.scenarios).toHaveLength(1);
    expect(quiet?.scenarios[0]).toMatchObject({ errors: 1, latency: { count: 2, min: 100, max: 200 } });
    expect(quiet?.operations[0]).toMatchObject({ key: "searchMenu", latency: { count: 2, sum: 30 } });
    expect(quiet?.dropped).toBe(3);
  });

  it("says how far the load's clock has got, so a period's bounds are checked while it is open", async () => {
    const workers = standIns(() => [], 150);
    const seen: (number | undefined)[] = [];
    const check = (soFar: { clockMs?: number }) => seen.push(soFar.clockMs);
    await runPooledLoad({ readRunFixture, workers: 1, init, groups, seed: 1, start: workers.start, watch: { everyMs: 50, check } });
    expect(seen.length).toBeGreaterThan(0);
    // From the start, not from when measuring began.
    expect(seen[0]).toBeGreaterThan(20);
    expect(seen).toEqual([...seen].sort((a, b) => (a as number) - (b as number)));
  });
});

describe("a load's series over workers (PF57)", () => {
  /** A second of one group: `completed` iterations of `ms` each, by `users`. */
  const second = (at: number, completed: number, users: number, ms: number): SeriesSecond => {
    const latency = new LatencyHistogram();
    for (let n = 0; n < completed; n += 1) latency.record(ms);
    return {
      second: at,
      groups: { search: { arrivals: completed, completed, errors: 0, dropped: 0, activeUsers: users } },
      latency: { "operation:searchMenu": latency.toJSON() },
    };
  };

  it("adds what each worker sends, window by window, and reads each p95 from the two histograms as one", async () => {
    // The first worker has 10 slow calls in second 0, the second 90 quick ones: the p95 of the 100 is a slow one.
    const workers = standIns(
      () => [],
      0,
      () => false,
      () => ({}),
      (own) =>
        own.number === 1
          ? { window: [second(0, 10, 3, 100)], done: [second(1, 1, 3, 100)] }
          : { window: [second(0, 90, 2, 10)], done: [] }
    );
    const series = new SeriesBuilder(["feed", "search"], { limitMs: 60_000 });
    const outcome = await runPooledLoad({ readRunFixture, workers: 2, init, groups, seed: 1, series, start: workers.start });
    const [first, after] = outcome.series?.points ?? [];
    expect(first?.groups[1]).toEqual({ arrivals: 100, completed: 100, errors: 0, dropped: 0, activeUsers: 5 });
    expect((first?.p95["operation:searchMenu"] as number) / 100).toBeCloseTo(1, 1);
    expect(after?.groups[1]).toMatchObject({ completed: 1, activeUsers: 3 });
  });
});
