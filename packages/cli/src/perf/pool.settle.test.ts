// How a pooled load settles, whatever its workers do: each worker is settled once, on the first sign that it has gone,
// what the pool's callers throw fails the load rather than the process, and a group cut short by a worker that
// reported no span runs until the measured load ended, not until the pool did. No process starts.
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import { runPooledLoad, WORKER_REPORT_MS, type LoadPoolOptions } from "./pool";
import { PERF_PROTOCOL_VERSION, type LoadMainMessage, type LoadWorkerMessage } from "./pool-protocol";
import type { LoadModel } from "./model";
import { TIMER_SLACK_MS } from "./__tests__/timing";

const nothing = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };

const GRACE_MS = 200;

type StandIn = EventEmitter & {
  connected: boolean;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  sent: LoadMainMessage[];
};

interface Behaviour {
  /** On "start", for this worker (from 0). */
  readonly onStart?: (child: StandIn) => void;
  /** On "stop". */
  readonly onStop?: (child: StandIn) => void;
  /** Instead of becoming ready: what happens once it is started. */
  readonly onSpawn?: (child: StandIn) => void;
}

/** Stand-ins that are ready at once unless `onSpawn` says otherwise. A killed one ends with the signal. */
const standIns = (behaviours: readonly Behaviour[]) => {
  const children: StandIn[] = [];
  const start = (): ChildProcess => {
    const behaviour = behaviours[children.length] ?? {};
    const child: StandIn = Object.assign(new EventEmitter(), {
      connected: true,
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      sent: [] as LoadMainMessage[],
      kill: (signal: NodeJS.Signals = "SIGTERM") => {
        if (child.exitCode !== null || child.signalCode !== null) return false;
        setTimeout(() => {
          child.signalCode = signal;
          child.connected = false;
          child.emit("exit", null, signal);
          child.emit("close", null, signal);
        }, 5);
        return true;
      },
      send: (message: LoadMainMessage) => {
        child.sent.push(message);
        if (message.type === "load") {
          if (behaviour.onSpawn) queueMicrotask(() => behaviour.onSpawn?.(child));
          else queueMicrotask(() => child.emit("message", { type: "ready", version: message.version }));
        } else if (message.type === "start") {
          setTimeout(() => behaviour.onStart?.(child), 5);
        } else if (message.type === "stop") {
          setTimeout(() => behaviour.onStop?.(child), 5);
        }
        return true;
      },
    });
    children.push(child);
    return child as unknown as ChildProcess;
  };
  return { start, children };
};

const say = (child: StandIn, message: LoadWorkerMessage): void => void child.emit("message", message);

const ends = (child: StandIn, code: number): void => {
  child.exitCode = code;
  child.connected = false;
  child.emit("exit", code, null);
  child.emit("close", code, null);
};

/** Its figures, with the spans it ran, then its tear-down, then its end. */
const finish = (child: StandIn, spans: readonly { name: string; startMs: number; endMs: number }[] = [], iterations = 0): void => {
  say(child, {
    type: "done",
    done: { figures: nothing, iterations, series: [], groups: spans.map((span) => ({ ...span, scenarios: [] })) },
  });
  say(child, { type: "torn-down", failures: [] });
  ends(child, 0);
};

const closed: LoadModel = { kind: "closed", vus: 2, durationMs: 60_000 };

const poolOf = (start: () => ChildProcess, more: Partial<LoadPoolOptions> = {}): LoadPoolOptions => ({
  readRunFixture: async () => ({ value: "" }),
  workers: 2,
  init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
  model: closed,
  seed: 1,
  graceMs: GRACE_MS,
  start,
  onLost: vi.fn(),
  ...more,
});

/** Fails the test if the run takes longer than `ms`, rather than hanging it. */
const within = async <T>(ms: number, run: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([run, late]);
  } finally {
    clearTimeout(timer);
  }
};

/** Runs `body` with an `uncaughtException` listener, and says whether it was called. */
const catchingUncaught = async (body: () => Promise<void>): Promise<ReturnType<typeof vi.fn>> => {
  const uncaught = vi.fn();
  process.on("uncaughtException", uncaught);
  try {
    await body();
  } finally {
    process.off("uncaughtException", uncaught);
  }
  return uncaught;
};

// A tear-down that outlasts the measured load by far; a group due between the two never started.
const TEARDOWN_MS = 1000;
const LATER_MS = 500;

const BOUND_MS = GRACE_MS + WORKER_REPORT_MS + TEARDOWN_MS + 1500;

describe("a group cut short by a worker that reported no span", () => {
  it("runs until the measured load ended, not through the others' tear-down", async () => {
    const { start } = standIns([
      // Lost at 10 ms.
      { onStart: (child) => setTimeout(() => ends(child, 3), 10) },
      // Its figures in at 20 ms, then a second of tear-down.
      {
        onStart: (child) =>
          setTimeout(() => {
            say(child, {
              type: "done",
              done: { figures: nothing, iterations: 1, series: [], groups: [{ name: "default", scenarios: [], startMs: 0, endMs: 20 }] },
            });
            setTimeout(() => {
              say(child, { type: "torn-down", failures: [] });
              ends(child, 0);
            }, TEARDOWN_MS);
          }, 20),
      },
    ]);
    const pooled = await within(BOUND_MS, runPooledLoad(poolOf(start)));
    const [span] = pooled.groups ?? [];
    expect(span?.startMs).toBe(0);
    expect(span?.endMs).toBeGreaterThanOrEqual(20 - TIMER_SLACK_MS);
    // Well short of the tear-down's end, whatever the machine's timers slip.
    expect(span?.endMs).toBeLessThan(TEARDOWN_MS / 2);
    expect(pooled.wallMs).toBeLessThan(TEARDOWN_MS / 2);
  });

  it("gives a group whose time had not come by then no span, though the pool ran on past it", async () => {
    const group = (name: string, startAtMs: number) => ({ name, model: closed, startAtMs, warmUpMs: 0, mix: [] });
    const { start } = standIns([
      { onStart: (child) => setTimeout(() => ends(child, 3), 10) },
      {
        onStart: (child) =>
          setTimeout(() => {
            say(child, {
              type: "done",
              done: {
                figures: nothing,
                iterations: 1,
                series: [],
                groups: [
                  { name: "now", scenarios: [], startMs: 0, endMs: 20 },
                  { name: "later", scenarios: [], startMs: LATER_MS, endMs: LATER_MS },
                ],
              },
            });
            setTimeout(() => {
              say(child, { type: "torn-down", failures: [] });
              ends(child, 0);
            }, TEARDOWN_MS);
          }, 20),
      },
    ]);
    const { model: _, ...rest } = poolOf(start);
    const pooled = await within(BOUND_MS, runPooledLoad({ ...rest, groups: [group("now", 0), group("later", LATER_MS)] }));
    const later = pooled.groups?.find((span) => span.name === "later");
    expect(later).toMatchObject({ startMs: LATER_MS, endMs: LATER_MS });
  });
});

describe("a worker that could not be started", () => {
  it("is lost, and the load ends within its bound, with nothing more sent to it", async () => {
    const onLost = vi.fn();
    // As Node says a spawn that failed (EAGAIN): an error and a close, and no exit.
    const spawnFailed = (child: StandIn): void => {
      child.exitCode = -11;
      child.emit("error", Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN" }));
      child.emit("close", -11, null);
    };
    const { start, children } = standIns([{ onSpawn: spawnFailed }, { onStop: (child) => finish(child) }]);
    const uncaught = await catchingUncaught(async () => {
      await within(BOUND_MS, runPooledLoad(poolOf(start, { onLost })));
    });
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onLost.mock.calls[0]?.[0]).toBe(1);
    expect(children[0]?.sent.map((message) => message.type)).toEqual(["load"]);
    expect(uncaught).not.toHaveBeenCalled();
  });

  it("is lost when starting it throws, and the others are stopped", async () => {
    const onLost = vi.fn();
    const { start: startStandIn, children } = standIns([{}, { onStop: (child) => finish(child) }]);
    let calls = 0;
    const start = (): ChildProcess => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("spawn EPERM"), { code: "EPERM" });
      return startStandIn();
    };
    await within(BOUND_MS, runPooledLoad(poolOf(start, { onLost })));
    expect(onLost.mock.calls.map(([worker, error]) => [worker, (error as Error).message])).toEqual([[1, "spawn EPERM"]]);
    expect(children[0]?.sent.map((message) => message.type)).toEqual(["load", "stop"]);
  });
});

describe("a worker that says it has gone more than once", () => {
  it("is counted once when its close follows its exit, so the pool waits for the others", async () => {
    const { start } = standIns([
      // Ends at once, with an exit and then a close.
      { onStart: (child) => finish(child) },
      // Its figures come 150 ms later.
      { onStart: (child) => setTimeout(() => finish(child, [], 7), 150) },
    ]);
    const pooled = await within(BOUND_MS, runPooledLoad(poolOf(start)));
    expect(pooled.iterations).toBe(7);
  });
});

describe("a worker whose channel closed while it ran", () => {
  it("stops the load, and the grace ends it, though it never exits of itself", async () => {
    const { start, children } = standIns([
      { onStart: (child) => setTimeout(() => ((child.connected = false), child.emit("disconnect")), 10) },
      { onStop: (child) => finish(child) },
    ]);
    const pooled = await within(BOUND_MS, runPooledLoad(poolOf(start)));
    expect(children[1]?.sent.map((message) => message.type)).toContain("stop");
    expect(pooled.endedWorkers).toEqual([{ worker: 1, during: "load" }]);
  });
});

describe("what the pool's callers throw", () => {
  it("fails the load when onLost throws, with the others stopped and nothing uncaught", async () => {
    const { start, children } = standIns([
      { onStart: (child) => setTimeout(() => ends(child, 3), 10) },
      { onStop: (child) => finish(child) },
    ]);
    const onLost = (): never => {
      throw new Error("the board fell over");
    };
    const uncaught = await catchingUncaught(async () => {
      await expect(within(BOUND_MS, runPooledLoad(poolOf(start, { onLost })))).rejects.toMatchObject({
        cause: { message: "the board fell over" },
      });
    });
    expect(children[1]?.sent.map((message) => message.type)).toContain("stop");
    expect(uncaught).not.toHaveBeenCalled();
  });

  it("answers a worker's run-fixture read with the error when reading it rejects", async () => {
    const { start, children } = standIns([
      {
        onStart: (child) => {
          say(child, { type: "fixture-read", id: 4, fixture: { name: "menu" } as never });
          setTimeout(() => finish(child), 50);
        },
      },
      { onStart: (child) => setTimeout(() => finish(child), 50) },
    ]);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      await within(
        BOUND_MS,
        runPooledLoad(poolOf(start, { readRunFixture: () => Promise.reject(new Error("the menu would not print")) }))
      );
    } finally {
      process.off("unhandledRejection", unhandled);
    }
    const answer = children[0]?.sent.find((message) => message.type === "fixture");
    expect(answer).toMatchObject({ type: "fixture", id: 4, error: { message: "the menu would not print" } });
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe("the figures so far, once every worker's figures are in", () => {
  it("stop growing: a check during a long tear-down reads the measured rate, not one the tear-down dilutes", async () => {
    const checks: { iterations: number; wallMs: number }[] = [];
    const figuresAt = (child: StandIn, iterations: number): void =>
      say(child, {
        type: "done",
        done: { figures: nothing, iterations, series: [], groups: [{ name: "default", scenarios: [], startMs: 0, endMs: 500 }] },
      });
    // 100 iterations each in the first half second, said in a window, then 1.5 s of tear-down.
    const tearsDownSlowly = (child: StandIn): void => {
      setTimeout(() => say(child, { type: "window", figures: nothing, iterations: 100, series: [], inFlight: 0 }), 200);
      setTimeout(() => {
        figuresAt(child, 0);
        setTimeout(() => {
          say(child, { type: "torn-down", failures: [] });
          ends(child, 0);
        }, 1500);
      }, 500);
    };
    const { start } = standIns([{ onStart: tearsDownSlowly }, { onStart: tearsDownSlowly }]);
    const watch = { everyMs: 50, check: (soFar: { iterations: number; wallMs: number }) => void checks.push({ ...soFar }) };
    await within(BOUND_MS + 2000, runPooledLoad(poolOf(start, { watch })));
    const last = checks.at(-1);
    expect(last?.iterations).toBe(200);
    // About half a second measured: not the two seconds the pool ran for.
    expect(last?.wallMs).toBeLessThan(1000);
    expect((last?.iterations ?? 0) / ((last?.wallMs ?? Infinity) / 1000)).toBeGreaterThan(200);
  });
});

describe("a pooled load stopped before it began", () => {
  it("stops every worker as it starts and tells none to start, though the stop came before it was called", async () => {
    const stop = new AbortController();
    stop.abort();
    // Worker 1 takes a second to set up: the stop reaches it before then, not once every worker is ready.
    const slowToSetUp = (child: StandIn): void =>
      void setTimeout(() => child.emit("message", { type: "ready", version: PERF_PROTOCOL_VERSION }), 1000);
    const { start, children } = standIns([
      { onSpawn: slowToSetUp, onStop: (child) => finish(child) },
      { onStop: (child) => finish(child) },
    ]);
    const began = performance.now();
    await within(BOUND_MS, runPooledLoad(poolOf(start, { signal: stop.signal })));
    expect(performance.now() - began).toBeLessThan(500);
    expect(children.map((child) => child.sent.map((message) => message.type))).toEqual([
      ["load", "stop"],
      ["load", "stop"],
    ]);
  });
});
