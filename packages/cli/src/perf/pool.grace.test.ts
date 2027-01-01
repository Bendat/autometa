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

const nothing = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };

const GRACE_MS = 300;

type StandIn = EventEmitter & { exitCode: number | null; signalCode: NodeJS.Signals | null; killed: string[]; sent: LoadMainMessage[] };

/**
 * Workers that say they are ready, send a window with `inFlight` iterations on "start", and on "stop" do `onStop` for
 * their number (from 0). A stand-in that is killed ends with the signal, as a process does.
 */
const standIns = (inFlight: readonly number[], onStop: (worker: number, child: StandIn) => void) => {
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
          queueMicrotask(() => child.emit("message", { type: "ready", version: message.version }));
        } else if (message.type === "start") {
          setTimeout(() => say(child, window(inFlight[worker] ?? 0)), 5);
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

const poolOf = (start: () => ChildProcess, signal: AbortSignal, onLost = vi.fn()): LoadPoolOptions => ({
  readRunFixture: async () => ({ value: "" }),
  workers: 2,
  init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
  model: open,
  seed: 1,
  graceMs: GRACE_MS,
  signal,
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
    expect(pooled.skippedTeardowns).toEqual([2]);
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
    expect(took).toBeGreaterThanOrEqual(GRACE_MS);
    expect(took).toBeLessThan(GRACE_MS + WORKER_REPORT_MS + 500);
    expect(pooled.abandoned).toBe(4);
    expect(pooled.skippedTeardowns).toEqual([1, 2]);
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
    expect(pooled.skippedTeardowns).toBeUndefined();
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
      expect(pooled.skippedTeardowns).toEqual([1, 2]);
    } finally {
      // A failed run of this test leaves no spinning process behind it either.
      for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await rm(dir, { recursive: true, force: true });
    }
  });
});
