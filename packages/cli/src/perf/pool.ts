/**
 * A load driven by worker processes (design performance-mode PF38, PF26). The main process has run the set-up and the
 * smoke gate; it starts one worker per share, starts them together once all are ready, adds up what each sends every
 * second, and judges the load on the sum: the live line, a threshold's `stopOnFail`. It stops them all on a stop, a
 * refused target, a worker that ended early, or Ctrl-C, and the load's figures are the sum of theirs.
 */
import { fork, type ChildProcess } from "node:child_process";

import { DiagnosticError } from "@autometa/errors";
import { runIdentity, runIdentityEnv } from "@autometa/env";

import { resolveWorkerEntry } from "../runtime/workers/entry-path";
import { reviveError } from "../runtime/workers/protocol";
import type { OpenModelSummary } from "./driver";
import type { GeneratorSummary } from "./generator-health";
import type { LoadFigures } from "./measurements";
import { EMPTY_FIGURES, mergeFigures } from "./merge";
import {
  PERF_PROTOCOL_VERSION,
  PERF_WORKER_ENV_VAR,
  type LoadMainMessage,
  type LoadWorkerDone,
  type LoadWorkerInit,
  type LoadWorkerMessage,
} from "./pool-protocol";
import type { LoadModel, RanLoad } from "./run-load";
import { splitModel } from "./split";

/** The code of a load's worker that ended before its share was done. */
export const AM3608 = "AM3608";

/** What every worker is given: the same project and load, each with its own share. */
export type LoadPoolInit = Omit<LoadWorkerInit, "number" | "model" | "offsetMs" | "seed">;

export interface LoadPoolOptions {
  readonly workers: number;
  readonly init: LoadPoolInit;
  readonly model: LoadModel;
  readonly seed: number;
  readonly signal?: AbortSignal;
  /** Called once a second with the sum so far. */
  readonly onTick?: (soFar: RanLoad) => void;
  readonly watch?: { readonly everyMs: number; readonly check: (soFar: RanLoad) => void };
  /** A worker's request to an origin the load does not list was refused: the pool stops the others. */
  readonly onRefused?: (error: Error) => void;
  /**
   * A worker ended before its share was done, or could not run it (D-214): the pool stops the others and returns what
   * was measured. Called once, for the first.
   */
  readonly onLost?: (worker: number, error: Error) => void;
  /** For tests: how a worker is started. Default: the package's worker entry, forked. */
  readonly start?: (number: number) => ChildProcess;
}

/** What the workers ran, added up. */
export type PooledLoad = Omit<RanLoad, "kind" | "seed" | "stopped">;

/** The generator's health over every worker: the worst window of any, and the CPU of all. */
export function combineGenerators(summaries: readonly GeneratorSummary[]): GeneratorSummary | undefined {
  if (summaries.length === 0) return undefined;
  return {
    windows: Math.max(...summaries.map((each) => each.windows)),
    loopDelayP99Ms: Math.max(...summaries.map((each) => each.loopDelayP99Ms)),
    overloadedWindows: Math.max(...summaries.map((each) => each.overloadedWindows)),
    overloaded: summaries.some((each) => each.overloaded),
    cpuMs: summaries.reduce((sum, each) => sum + each.cpuMs, 0),
  };
}

const forkWorker = (number: number): ChildProcess =>
  fork(resolveWorkerEntry(), [], {
    env: { ...process.env, [PERF_WORKER_ENV_VAR]: "1", ...runIdentityEnv({ id: runIdentity().id, worker: number }) },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });

export async function runPooledLoad(options: LoadPoolOptions): Promise<PooledLoad> {
  const { workers } = options;
  const start = options.start ?? forkWorker;
  let figures: LoadFigures = EMPTY_FIGURES;
  let iterations = 0;
  const done: LoadWorkerDone[] = [];
  const children: ChildProcess[] = [];
  const send = (message: LoadMainMessage): void => {
    for (const child of children) if (child.connected) child.send(message);
  };
  let lost = false;
  let began = 0;
  const now = () => performance.now();
  const soFar = (): RanLoad => ({ kind: "ran", figures, wallMs: began === 0 ? 0 : now() - began, iterations, seed: options.seed, stopped: false });

  const onStop = () => send({ type: "stop" });
  options.signal?.addEventListener("abort", onStop, { once: true });
  const timers: ReturnType<typeof setInterval>[] = [];
  try {
    await new Promise<void>((resolve) => {
      let ready = 0;
      let ended = 0;
      const lose = (number: number, error: Error): void => {
        if (!lost) {
          lost = true;
          options.onLost?.(number, error);
        }
        send({ type: "stop" });
      };
      for (let k = 0; k < workers; k += 1) {
        const number = k + 1;
        const share = splitModel(options.model, workers, k);
        const child = start(number);
        children.push(child);
        let finished = false;
        child.on("message", (raw: unknown) => {
          const message = raw as LoadWorkerMessage;
          switch (message.type) {
            case "ready":
              ready += 1;
              if (ready === workers && !options.signal?.aborted) {
                began = now();
                send({ type: "start" });
                if (options.onTick) {
                  const tick = options.onTick;
                  timers.push(setInterval(() => tick(soFar()), 1000));
                }
                if (options.watch) {
                  const { everyMs, check } = options.watch;
                  timers.push(setInterval(() => check(soFar()), everyMs));
                }
              } else if (ready === workers) {
                send({ type: "stop" });
              }
              break;
            case "window":
              figures = mergeFigures(figures, message.figures);
              iterations += message.iterations;
              break;
            case "done":
              finished = true;
              done.push(message.done);
              figures = mergeFigures(figures, message.done.figures);
              iterations += message.done.iterations;
              break;
            case "refused":
              options.onRefused?.(reviveError(message.error));
              send({ type: "stop" });
              break;
            case "failed":
              finished = true;
              lose(number, reviveError(message.error));
              break;
          }
        });
        child.on("exit", (code) => {
          if (!finished) {
            lose(
              number,
              new DiagnosticError(AM3608, `Worker ${number} of the load ended before its share was done (exit code ${String(code)}).`, {
                exitCode: 1,
              })
            );
          }
          ended += 1;
          if (ended === workers) resolve();
        });
        child.on("error", (error) => lose(number, error));
        const init: LoadWorkerInit = { ...options.init, number, model: share.model, offsetMs: share.offsetMs, seed: options.seed + k };
        child.send({ type: "load", version: PERF_PROTOCOL_VERSION, init } satisfies LoadMainMessage);
      }
    });
  } finally {
    for (const timer of timers) clearInterval(timer);
    options.signal?.removeEventListener("abort", onStop);
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  const arrivals = done.reduce<OpenModelSummary | undefined>(
    (sum, each) => (each.arrivals ? { arrived: (sum?.arrived ?? 0) + each.arrivals.arrived, dropped: (sum?.dropped ?? 0) + each.arrivals.dropped } : sum),
    undefined
  );
  const generator = combineGenerators(done.flatMap((each) => (each.generator ? [each.generator] : [])));
  return {
    figures,
    wallMs: began === 0 ? 0 : now() - began,
    iterations,
    ...(arrivals ? { arrivals } : {}),
    ...(generator ? { generator } : {}),
  };
}
