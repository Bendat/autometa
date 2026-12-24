// A worker that goes wrong once its figures are in (performance-mode PF15): a failed tear-down, not a lost worker. The
// workers here are stand-ins that answer as a worker does; no process starts.
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import { describe, expect, it, vi } from "vitest";

import { runPooledLoad } from "./pool";
import type { LoadMainMessage, LoadWorkerMessage } from "./pool-protocol";

const nothing = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };
const done: LoadWorkerMessage = { type: "done", done: { figures: nothing, iterations: 6, series: [], groups: [] } };

/** Two workers: the first ends well, later; the second sends its figures and then does `then`. */
const standIns = (then: (child: EventEmitter & { exitCode: number | null }) => void) => {
  const sent: string[][] = [[], []];
  let started = 0;
  const start = (): ChildProcess => {
    const worker = started++;
    const child = Object.assign(new EventEmitter(), {
      connected: true,
      exitCode: null as number | null,
      signalCode: null,
      kill: () => true,
      send: (message: LoadMainMessage) => {
        sent[worker]?.push(message.type);
        if (message.type === "load") {
          queueMicrotask(() => child.emit("message", { type: "ready", version: message.version }));
        } else if (message.type === "start") {
          if (worker === 1) {
            setTimeout(() => {
              child.emit("message", done);
              then(child);
            }, 5);
          } else {
            setTimeout(() => {
              child.emit("message", done);
              child.emit("message", { type: "torn-down", failures: [] });
              child.exitCode = 0;
              child.emit("exit", 0);
            }, 40);
          }
        }
      },
    });
    return child as unknown as ChildProcess;
  };
  return { sent, start };
};

const load = async (then: Parameters<typeof standIns>[0]) => {
  const workers = standIns(then);
  const onLost = vi.fn();
  const outcome = await runPooledLoad({
    readRunFixture,
    workers: 2,
    init: { cwd: "/", configPath: "/autometa.config.ts", environment: "load", featureFiles: [], mix: [], warmUpMs: 0, beforeRun: [] },
    model: { kind: "closed", vus: 2, iterations: 6 },
    seed: 1,
    start: workers.start,
    onLost,
  });
  return { outcome, onLost, sent: workers.sent };
};

const exit = (code: number) => (child: EventEmitter & { exitCode: number | null }) => {
  child.exitCode = code;
  child.emit("exit", code);
};

const readRunFixture = async () => ({ value: "" });

describe("a worker that goes wrong after its figures are in", () => {
  it.each([
    ["dies", 3],
    ["exits cleanly without saying how its tear-down went", 0],
  ])("is a failed tear-down when it %s: the others carry on", async (_, code) => {
    const { outcome, onLost, sent } = await load(exit(code));
    expect(onLost).not.toHaveBeenCalled();
    expect(sent[0]).toEqual(["load", "start"]);
    expect(outcome.iterations).toBe(12);
    expect(outcome.teardownFailures).toStrictEqual([
      {
        kind: "worker",
        worker: 2,
        error: `AM3608: Worker 2 of the load ended while it tore down, after its figures were counted (exit code ${code}).`,
        count: 1,
      },
    ]);
  });

  it("is a failed tear-down when it says it failed", async () => {
    const { outcome, onLost, sent } = await load((child) => {
      child.emit("message", { type: "failed", error: { name: "Error", message: "the transport would not close" } });
      exit(1)(child);
    });
    expect(onLost).not.toHaveBeenCalled();
    expect(sent[0]).toEqual(["load", "start"]);
    expect(outcome.teardownFailures).toStrictEqual([
      { kind: "worker", worker: 2, error: "the transport would not close", count: 1 },
    ]);
  });
});
