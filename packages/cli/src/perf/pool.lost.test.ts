// What a load still knows of a worker that ended before its share was done, and what the main process says of itself.
// The workers here are stand-ins that answer as a worker does; no process starts.
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import { GeneratorHealth } from "./generator-health";
import type { LoadFigures } from "./measurements";

import { runPooledLoad } from "./pool";
import type { LoadMainMessage, LoadWorkerMessage } from "./pool-protocol";
import type { LoadModel } from "./run-load";

const nothing = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };

type StandIn = EventEmitter & { exitCode: number | null };

/** Workers that say they are ready and, on "start", do `then` for their number (from 0). */
const standIns = (then: (worker: number, child: StandIn) => void) => {
  let started = 0;
  return (): ChildProcess => {
    const worker = started++;
    const child = Object.assign(new EventEmitter(), {
      connected: true,
      exitCode: null as number | null,
      signalCode: null,
      kill: () => true,
      send: (message: LoadMainMessage) => {
        if (message.type === "load") {
          queueMicrotask(() => child.emit("message", { type: "ready", version: message.version }));
        } else if (message.type === "start") {
          setTimeout(() => then(worker, child), 5);
        }
      },
    });
    return child as unknown as ChildProcess;
  };
};

const say = (child: StandIn, message: LoadWorkerMessage): void => {
  child.emit("message", message);
};

const exit = (child: StandIn, code: number): void => {
  child.exitCode = code;
  child.emit("exit", code);
};

const window = (arrived: number, dropped: number, paced?: { arrived: number; dropped: number }): LoadWorkerMessage => ({
  type: "window",
  figures: nothing,
  iterations: arrived - dropped,
  series: [],
  arrivals: { arrived, dropped },
  ...(paced ? { paced } : {}),
});

const finish = (child: StandIn, arrived: number, dropped: number): void => {
  say(child, {
    type: "done",
    done: { figures: nothing, iterations: arrived - dropped, series: [], groups: [], arrivals: { arrived, dropped } },
  });
  say(child, { type: "torn-down", failures: [] });
  exit(child, 0);
};

const open: LoadModel = { kind: "open", stages: [{ durationMs: 1000, from: 20, to: 20 }], maxVus: 8 };

const run = (then: Parameters<typeof standIns>[0], health?: () => GeneratorHealth, model = open) =>
  runPooledLoad({
    ...(health ? { health } : {}),
    readRunFixture: async () => ({ value: "" }),
    workers: 2,
    init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
    model,
    seed: 1,
    start: standIns(then),
    onLost: vi.fn(),
  });

describe("a worker lost before its share is done", () => {
  it("keeps the arrivals and drops its windows had said", async () => {
    const outcome = await run((worker, child) => {
      if (worker === 0) {
        say(child, window(5, 1));
        say(child, window(4, 2));
        exit(child, 3);
      } else {
        setTimeout(() => finish(child, 10, 0), 10);
      }
    });
    expect(outcome.arrivals).toEqual({ arrived: 19, dropped: 3 });
    expect(outcome.iterations).toBe(16);
  });

  it("splits them as its windows did when its share was of an open group and a paced one", async () => {
    const group = (name: string, model: LoadModel) => ({ name, model, startAtMs: 0, warmUpMs: 0, mix: [] });
    const outcome = await runPooledLoad({
      readRunFixture: async () => ({ value: "" }),
      workers: 2,
      init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
      groups: [group("feed", open), group("search", { kind: "closed", vus: 2, pacingMs: 100, durationMs: 1000 })],
      seed: 1,
      start: standIns((worker, child) => {
        if (worker === 0) {
          say(child, window(9, 3, { arrived: 4, dropped: 2 }));
          say(child, window(6, 0, { arrived: 1, dropped: 0 }));
          exit(child, 3);
        } else {
          setTimeout(() => {
            const arrivals = { arrived: 20, dropped: 1 };
            const paced = { arrived: 8, dropped: 1 };
            say(child, window(3, 0, { arrived: 2, dropped: 0 }));
            say(child, { type: "done", done: { figures: nothing, iterations: 19, series: [], groups: [], arrivals, paced } });
            say(child, { type: "torn-down", failures: [] });
            exit(child, 0);
          }, 10);
        }
      }),
    });
    // The lost worker's windows, and what the other said it ran in all, which stands for its windows.
    expect(outcome.arrivals).toEqual({ arrived: 35, dropped: 4 });
    expect(outcome.paced).toEqual({ arrived: 13, dropped: 3 });
  });

  it("keeps them as paced slots when its windows said all of them were", async () => {
    const paced: LoadModel = { kind: "closed", vus: 2, pacingMs: 100, durationMs: 1000 };
    const outcome = await run(
      (worker, child) => {
        if (worker === 0) {
          say(child, window(5, 2, { arrived: 5, dropped: 2 }));
          exit(child, 3);
        } else {
          setTimeout(() => {
            const slots = { arrived: 10, dropped: 1 };
            say(child, { type: "done", done: { figures: nothing, iterations: 9, series: [], groups: [], arrivals: slots, paced: slots } });
            say(child, { type: "torn-down", failures: [] });
            exit(child, 0);
          }, 10);
        }
      },
      undefined,
      paced
    );
    expect(outcome.arrivals).toEqual({ arrived: 15, dropped: 3 });
    expect(outcome.paced).toEqual({ arrived: 15, dropped: 3 });
  });
});

describe("the main process of a pooled load", () => {
  it("measures its own event loop, and keeps it apart from the processes that ran iterations", async () => {
    vi.useFakeTimers();
    try {
      const monitor = { enable: vi.fn(), disable: vi.fn(), reset: vi.fn(), percentile: () => 60e6 };
      const worker = { windows: 6, loopDelayP99Ms: 2, overloadedWindows: 0, overloaded: false, cpuMs: 100 };
      const running = run(
        (_, child) => {
          setTimeout(() => {
            say(child, { type: "done", done: { figures: nothing, iterations: 1, series: [], groups: [], generator: worker } });
            say(child, { type: "torn-down", failures: [] });
            exit(child, 0);
          }, 5500);
        },
        () => new GeneratorHealth({ monitor, cpuUsage: () => ({ user: 7000, system: 0 }) })
      );
      await vi.advanceTimersByTimeAsync(6000);
      const outcome = await running;
      expect(outcome.generator).toEqual({
        ...worker,
        cpuMs: 207,
        mainProcess: { loopDelayP99Ms: 60, overloadedWindows: 5, overloaded: true },
      });
      expect(monitor.disable).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a pooled load's figures so far", () => {
  it("are one object a tick, for the live line and the checks alike", async () => {
    vi.useFakeTimers();
    try {
      const workers: StandIn[] = [];
      const ticked: LoadFigures[] = [];
      const checked: LoadFigures[] = [];
      const running = runPooledLoad({
        readRunFixture: async () => ({ value: "" }),
        workers: 1,
        init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
        model: open,
        seed: 1,
        start: standIns((_, child) => {
          workers.push(child);
          setTimeout(() => finish(child, 4, 0), 3500);
        }),
        // A worker's window that lands between the two readers of a tick.
        onTick: (soFar) => {
          ticked.push(soFar.figures);
          say(workers[0] as StandIn, window(1, 0));
        },
        watch: { everyMs: 1000, check: (soFar) => void checked.push(soFar.figures) },
      });
      await vi.advanceTimersByTimeAsync(4000);
      await running;
      expect(ticked.length).toBeGreaterThanOrEqual(3);
      expect(checked).toHaveLength(ticked.length);
      checked.forEach((figures, at) => expect(figures).toBe(ticked[at]));
    } finally {
      vi.useRealTimers();
    }
  });
});
