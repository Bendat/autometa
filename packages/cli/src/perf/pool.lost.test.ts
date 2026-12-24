// What a load still knows of a worker that ended before its share was done.
// The workers here are stand-ins that answer as a worker does; no process starts.
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";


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

const window = (arrived: number, dropped: number): LoadWorkerMessage => ({
  type: "window",
  figures: nothing,
  iterations: arrived - dropped,
  series: [],
  arrivals: { arrived, dropped },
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

const run = (then: Parameters<typeof standIns>[0], model = open) =>
  runPooledLoad({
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

  it("keeps them as paced slots when its share was of a paced closed model alone", async () => {
    const paced: LoadModel = { kind: "closed", vus: 2, pacingMs: 100, durationMs: 1000 };
    const outcome = await run(
      (worker, child) => {
        if (worker === 0) {
          say(child, window(5, 2));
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
      paced
    );
    expect(outcome.arrivals).toEqual({ arrived: 15, dropped: 3 });
    expect(outcome.paced).toEqual({ arrived: 15, dropped: 3 });
  });
});
