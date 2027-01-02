// A stopped load's workers, bounded by the grace (D-228): the main process ends a worker still waiting on its
// iterations once the grace is over, counts what it had in flight as abandoned, and says its tear-down was skipped.
import { fork, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { runPooledLoad, WORKER_REPORT_MS, type LoadPoolOptions } from "./pool";
import type { LoadMainMessage, LoadWorkerMessage } from "./pool-protocol";
import type { LoadModel } from "./model";
import { TIMER_SLACK_MS } from "./__tests__/timing";

const nothing = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };

const GRACE_MS = 300;

type StandIn = EventEmitter & { exitCode: number | null; signalCode: NodeJS.Signals | null; killed: string[]; sent: LoadMainMessage[] };

/**
 * Workers that say they are ready, send a window with `inFlight` iterations on "start", and on "stop" do `onStop` for
 * their number (from 0). A stand-in that is killed ends with the signal, as a process does.
 */
const standIns = (
  inFlight: readonly number[],
  onStop: (worker: number, child: StandIn) => void,
  afterStart: (worker: number, child: StandIn) => void = () => undefined,
  setUpMs: readonly number[] = []
) => {
  const children: StandIn[] = [];
  let started = 0;
  const start = (): ChildProcess => {
    const worker = started++;
    const child: StandIn = Object.assign(new EventEmitter(), {
      connected: true,
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      killed: [] as string[],
      sent: [] as LoadMainMessage[],
      kill: (signal: NodeJS.Signals = "SIGTERM") => {
        child.killed.push(signal);
        setTimeout(() => {
          child.signalCode = signal;
          child.emit("exit", null, signal);
        }, 5);
        return true;
      },
      send: (message: LoadMainMessage) => {
        child.sent.push(message);
        if (message.type === "load") {
          // Ready once its set-up is done: at once, or after `setUpMs` for its number.
          const ready = (): void => void child.emit("message", { type: "ready", version: message.version });
          const after = setUpMs[worker] ?? 0;
          if (after > 0) setTimeout(ready, after);
          else queueMicrotask(ready);
        } else if (message.type === "start") {
          setTimeout(() => {
            say(child, window(inFlight[worker] ?? 0));
            afterStart(worker, child);
          }, 5);
        } else if (message.type === "stop") {
          setTimeout(() => onStop(worker, child), 5);
        }
      },
    });
    children.push(child);
    return child as unknown as ChildProcess;
  };
  return { start, children };
};

const say = (child: EventEmitter, message: LoadWorkerMessage): void => void child.emit("message", message);

const window = (inFlight: number): LoadWorkerMessage => ({ type: "window", figures: nothing, iterations: 1, series: [], inFlight });

const finish = (child: StandIn, abandoned?: number): void => {
  say(child, {
    type: "done",
    done: { figures: nothing, iterations: 0, series: [], groups: [], ...(abandoned ? { abandoned } : {}) },
  });
  say(child, { type: "torn-down", failures: [] });
  child.exitCode = 0;
  child.emit("exit", 0, null);
};

const open: LoadModel = { kind: "open", stages: [{ durationMs: 60_000, from: 5, to: 5 }], maxVus: 4 };

const poolOf = (start: () => ChildProcess, signal?: AbortSignal, onLost = vi.fn(), model = open): LoadPoolOptions => ({
  readRunFixture: async () => ({ value: "" }),
  workers: 2,
  init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
  model,
  seed: 1,
  graceMs: GRACE_MS,
  ...(signal ? { signal } : {}),
  start,
  onLost,
});

/** Stops the load once every worker has sent its first window. */
const stopAfterFirstWindows = (children: () => readonly EventEmitter[], stop: AbortController): void => {
  let windows = 0;
  const watch = setInterval(() => {
    for (const child of children()) {
      if (!(child as EventEmitter & { watched?: true }).watched) {
        (child as EventEmitter & { watched?: true }).watched = true;
        child.on("message", (message: LoadWorkerMessage) => {
          if (message.type === "window" && ++windows === children().length) stop.abort();
        });
      }
    }
    if (children().length === 2) clearInterval(watch);
  }, 1);
};

describe("a stopped load's workers, past the grace (D-228)", () => {
  it("ends a worker still waiting, counts its last window's in-flight as abandoned, and skips its tear-down", async () => {
    const stop = new AbortController();
    // Worker 1 settles within its own grace, one iteration abandoned; worker 2 never answers the stop.
    const { start, children } = standIns([1, 3], (worker, child) => (worker === 0 ? finish(child, 1) : undefined));
    stopAfterFirstWindows(() => children, stop);
    const onLost = vi.fn();
    const pooled = await runPooledLoad(poolOf(start, stop.signal, onLost));
    expect(children[1]?.killed).toEqual(["SIGKILL"]);
    expect(children[0]?.killed).toEqual([]);
    // At least what it had in flight: 3, beside worker 1's own count.
    expect(pooled.abandoned).toBe(4);
    expect(pooled.endedWorkers).toEqual([{ worker: 2, during: "load" }]);
    // Ended by the grace, not lost: nothing failed in its tear-down, which never ran.
    expect(pooled.teardownFailures).toBeUndefined();
    expect(onLost).not.toHaveBeenCalled();
  });

  it("returns within the grace, and the report time after it, from the stop", async () => {
    const stop = new AbortController();
    const { start, children } = standIns([2, 2], () => undefined);
    stopAfterFirstWindows(() => children, stop);
    let stoppedAt = 0;
    stop.signal.addEventListener("abort", () => (stoppedAt = performance.now()));
    const pooled = await runPooledLoad(poolOf(start, stop.signal));
    const took = performance.now() - stoppedAt;
    expect(took).toBeGreaterThanOrEqual(GRACE_MS - TIMER_SLACK_MS);
    expect(took).toBeLessThan(GRACE_MS + WORKER_REPORT_MS + 500);
    expect(pooled.abandoned).toBe(4);
    expect(pooled.endedWorkers).toEqual([{ worker: 1, during: "load" }, { worker: 2, during: "load" }]);
  });

  it("tells every worker the grace, so a worker's own bound is the load's", async () => {
    const stop = new AbortController();
    const { start, children } = standIns([0, 0], (_, child) => finish(child));
    stopAfterFirstWindows(() => children, stop);
    await runPooledLoad(poolOf(start, stop.signal));
    const inits = children.map((child) => child.sent.find((message) => message.type === "load"));
    expect(inits.map((message) => (message?.type === "load" ? message.init.graceMs : undefined))).toEqual([GRACE_MS, GRACE_MS]);
  });

  it("adds the iterations a failed worker's own grace abandoned", async () => {
    const stop = new AbortController();
    const { start, children } = standIns([0, 0], (worker, child) => {
      if (worker === 0) return finish(child);
      say(child, { type: "failed", error: { name: "Error", message: "the till broke" }, abandoned: 2 });
      child.exitCode = 1;
      child.emit("exit", 1, null);
    });
    stopAfterFirstWindows(() => children, stop);
    const pooled = await runPooledLoad(poolOf(start, stop.signal));
    expect(pooled.abandoned).toBe(2);
    expect(pooled.endedWorkers).toBeUndefined();
  });

  it("ends a worker hung in its tear-down once its figures are in and the grace is over, and lists it", async () => {
    // Nothing stops the load: worker 1 sends its figures and never ends its tear-down; worker 2 ends as it should.
    const doneAt: number[] = [];
    const { start, children } = standIns([0, 0], () => undefined, (worker, child) => {
      if (worker === 1) return finish(child);
      say(child, { type: "done", done: { figures: nothing, iterations: 1, series: [], groups: [] } });
      doneAt.push(performance.now());
    });
    const onLost = vi.fn();
    const pooled = await runPooledLoad(poolOf(start, undefined, onLost));
    const took = performance.now() - (doneAt[0] as number);
    expect(children[0]?.killed).toEqual(["SIGKILL"]);
    expect(pooled.endedWorkers).toEqual([{ worker: 1, during: "teardown" }]);
    // Its figures were in: nothing of it is abandoned, and its tear-down is not a failure.
    expect(pooled.abandoned).toBeUndefined();
    expect(pooled.teardownFailures).toBeUndefined();
    expect(onLost).not.toHaveBeenCalled();
    expect(took).toBeGreaterThanOrEqual(GRACE_MS - TIMER_SLACK_MS);
    expect(took).toBeLessThan(GRACE_MS + WORKER_REPORT_MS + 500);
  });

  it("ends a worker whose tear-down is over but whose process never exits, and lists it not", async () => {
    // Worker 1 has said all it has to say, then holds its process open: a request its client cannot close, say.
    const doneAt: number[] = [];
    const { start, children } = standIns([0, 0], () => undefined, (worker, child) => {
      if (worker === 1) return finish(child);
      say(child, { type: "done", done: { figures: nothing, iterations: 1, series: [], groups: [] } });
      say(child, { type: "torn-down", failures: [] });
      doneAt.push(performance.now());
    });
    const pooled = await runPooledLoad(poolOf(start, undefined, vi.fn()));
    const took = performance.now() - (doneAt[0] as number);
    expect(children[0]?.killed).toEqual(["SIGKILL"]);
    // Its tear-down ran: it is not one whose tear-down did not, and nothing of it failed.
    expect(pooled.endedWorkers).toBeUndefined();
    expect(pooled.teardownFailures).toBeUndefined();
    expect(took).toBeGreaterThanOrEqual(GRACE_MS - TIMER_SLACK_MS);
    expect(took).toBeLessThan(GRACE_MS + WORKER_REPORT_MS + 500);
  });

  it("ends a worker still waiting once the schedule's planned end and the grace are over, with no stop", async () => {
    const short: LoadModel = { kind: "open", stages: [{ durationMs: 200, from: 5, to: 5 }], maxVus: 4 };
    // Worker 1 ends with its share; worker 2 never sends its figures.
    const { start, children } = standIns([0, 2], () => undefined, (worker, child) => (worker === 0 ? void setTimeout(() => finish(child), 200) : undefined));
    const began = performance.now();
    const pooled = await runPooledLoad(poolOf(start, undefined, vi.fn(), short));
    const took = performance.now() - began;
    expect(children[1]?.killed).toEqual(["SIGKILL"]);
    expect(pooled.endedWorkers).toEqual([{ worker: 2, during: "load" }]);
    expect(pooled.abandoned).toBe(2);
    expect(took).toBeGreaterThanOrEqual(200 + GRACE_MS - TIMER_SLACK_MS);
    expect(took).toBeLessThan(200 + GRACE_MS + WORKER_REPORT_MS + 500);
  });

  it("leaves no worker process running: one whose event loop is blocked is gone once the load returns", { timeout: 30_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "autometa-pool-grace-"));
    const started: ChildProcess[] = [];
    try {
      // A worker that starts an iteration that never yields: it cannot hear the stop.
      const script = join(dir, "hung-worker.cjs");
      await writeFile(
        script,
        `process.on("message", (message) => {
  if (message.type === "load") process.send({ type: "ready", version: message.version });
  if (message.type === "start") {
    process.send({ type: "window", figures: ${JSON.stringify(nothing)}, iterations: 0, series: [], inFlight: 1 });
    setTimeout(() => { for (;;) {} }, 20);
  }
});
`
      );
      const pids: number[] = [];
      const start = (): ChildProcess => {
        const child = fork(script, [], { stdio: ["ignore", "ignore", "ignore", "ipc"] });
        if (child.pid !== undefined) pids.push(child.pid);
        started.push(child);
        return child;
      };
      const stop = new AbortController();
      stopAfterFirstWindows(() => started, stop);
      const pooled = await runPooledLoad(poolOf(start, stop.signal));
      expect(pids).toHaveLength(2);
      for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      expect(pooled.abandoned).toBe(2);
      expect(pooled.endedWorkers).toEqual([{ worker: 1, during: "load" }, { worker: 2, during: "load" }]);
    } finally {
      // A failed run of this test leaves no spinning process behind it either.
      for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the groups of a load whose workers the grace ended", () => {
  it("runs every group to the load's end when every worker was ended, so its time and rates are not zero", async () => {
    const stop = new AbortController();
    const { start, children } = standIns([2, 2], () => undefined);
    stopAfterFirstWindows(() => children, stop);
    const pooled = await runPooledLoad(poolOf(start, stop.signal));
    expect(pooled.endedWorkers).toEqual([{ worker: 1, during: "load" }, { worker: 2, during: "load" }]);
    expect(pooled.iterations).toBe(2);
    const [span] = pooled.groups ?? [];
    expect(span?.endMs).toBeGreaterThan(span?.startMs ?? Infinity);
    expect(pooled.wallMs).toBeGreaterThanOrEqual(GRACE_MS - TIMER_SLACK_MS);
    expect(pooled.iterations / (pooled.wallMs / 1000)).toBeGreaterThan(0);
  });

  it("runs a group to the load's end when one of its workers was ended, past the span another reported", async () => {
    const stop = new AbortController();
    // Worker 1 stops as it should and reports 50 ms of the group; worker 2 never answers the stop.
    const { start, children } = standIns([0, 2], (worker, child) => {
      if (worker !== 0) return;
      say(child, {
        type: "done",
        done: { figures: nothing, iterations: 0, series: [], groups: [{ name: "default", scenarios: [], startMs: 0, endMs: 50 }] },
      });
      say(child, { type: "torn-down", failures: [] });
      child.exitCode = 0;
      child.emit("exit", 0, null);
    });
    stopAfterFirstWindows(() => children, stop);
    const pooled = await runPooledLoad(poolOf(start, stop.signal));
    expect(pooled.endedWorkers).toEqual([{ worker: 2, during: "load" }]);
    expect(pooled.groups?.[0]).toMatchObject({ startMs: 0 });
    expect(pooled.groups?.[0]?.endMs).toBeGreaterThanOrEqual(GRACE_MS - TIMER_SLACK_MS);
    expect(pooled.wallMs).toBe(pooled.groups?.[0]?.endMs);
  });
});

describe("a pooled load whose live line or check throws", () => {
  const failing = (): never => {
    throw new Error("the board fell over");
  };
  it.each([
    ["the live line", { onTick: failing }],
    ["a check on the live line's beat", { onTick: () => undefined, watch: { everyMs: 1000, check: failing } }],
    ["a check on a beat of its own", { watch: { everyMs: 50, check: failing } }],
  ] as const)("rejects when %s throws, with its workers stopped and nothing uncaught", async (_, callbacks) => {
    const uncaught = vi.fn();
    process.on("uncaughtException", uncaught);
    try {
      const { start, children } = standIns([0, 0], (_worker, child) => finish(child));
      const run = runPooledLoad({ ...poolOf(start), ...callbacks });
      await expect(run).rejects.toMatchObject({ cause: { message: "the board fell over" } });
      expect(children.map((child) => child.sent.some((message) => message.type === "stop"))).toEqual([true, true]);
      expect(children.every((child) => child.exitCode !== null || child.signalCode !== null)).toBe(true);
      expect(uncaught).not.toHaveBeenCalled();
    } finally {
      process.off("uncaughtException", uncaught);
    }
  });
});

describe("a load's workers whose set-up takes a while", () => {
  it("starts every worker together once all are set up, and ends none for the time set-up took", async () => {
    const model: LoadModel = { kind: "closed", vus: 2, durationMs: 1000 };
    const startedAt: number[] = [];
    const began = performance.now();
    // Worker 1 sets up in 100 ms, worker 2 in 3 s: the 1 s model and its 1 s grace are counted from the start.
    const { start, children } = standIns(
      [0, 0],
      () => undefined,
      (_worker, child) => {
        startedAt.push(performance.now() - began);
        setTimeout(() => finish(child), 1000);
      },
      [100, 3000]
    );
    const pooled = await runPooledLoad({ ...poolOf(start, undefined, vi.fn(), model), graceMs: 1000 });
    expect(children.map((child) => child.killed)).toEqual([[], []]);
    expect(pooled.endedWorkers).toBeUndefined();
    // Both started once the slower was ready, together.
    expect(startedAt).toHaveLength(2);
    for (const at of startedAt) expect(at).toBeGreaterThanOrEqual(3000 - TIMER_SLACK_MS);
    expect(Math.abs((startedAt[0] as number) - (startedAt[1] as number))).toBeLessThan(50);
  });
});
