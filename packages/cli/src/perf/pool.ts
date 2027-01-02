/**
 * A load driven by worker processes (design performance-mode PF38, PF26). The main process has run the set-up and the
 * smoke gate; it starts one worker per share, starts them together once all are ready, adds up what each sends every
 * second, and judges the load on the sum: the live line, a threshold's `stopOnFail`. It stops them all on a stop, a
 * refused target, a worker that ended early, or Ctrl-C, and the load's figures are the sum of theirs.
 */
import { fork, type ChildProcess } from "node:child_process";

import { DiagnosticError } from "@autometa/errors";
import { runIdentity, runIdentityEnv } from "@autometa/env";
import type { LoadEndedWorker, LoadTeardownFailure } from "@autometa/messages";
import type { RunFixtureAddress } from "@autometa/suite-tree";

import { resolveWorkerEntry } from "../runtime/workers/entry-path";
import { reviveError, serializeError, type FixtureReply } from "../runtime/workers/protocol";
import type { OpenModelSummary } from "./driver";
import { GeneratorHealth, type GeneratorSummary } from "./generator-health";
import { FiguresAccumulator } from "./merge";
import {
  PERF_PROTOCOL_VERSION,
  PERF_WORKER_ENV_VAR,
  type LoadMainMessage,
  type LoadWorkerDone,
  type LoadWorkerGroup,
  type LoadWorkerInit,
  type LoadWorkerMessage,
} from "./pool-protocol";
import { lengthOf } from "./model";
import { workerTeardownFailure } from "./teardown";
import { addArrivals, DEFAULT_GROUP, LoadFailure, STOP_GRACE_MS } from "./run-load";
import type { GroupSpan, RanLoad } from "./outcome";
import type { LoadModel } from "./model";
import type { SeriesBuilder } from "./series";
import { splitGroup, splitModel } from "./split";

/** The code of a load's worker that ended before its share was done. */
export const AM3608 = "AM3608";

/** What every worker is given: the same project and load, each with its own share. */
export type LoadPoolInit = Omit<LoadWorkerInit, "number" | "model" | "loadGroups" | "seed">;

/**
 * How long past the grace the main process waits for a stopped worker to report, before it ends it (D-228): a worker
 * bounds its own iterations by the same grace, and then needs a moment to send its figures.
 */
export const WORKER_REPORT_MS = 1000;

/** A group of the whole load, as the pool shares it out. */
export type PoolGroup = LoadWorkerGroup;

export interface LoadPoolOptions {
  readonly workers: number;
  readonly init: LoadPoolInit;
  /** Answers a worker's read of a run fixture, which this process builds (D-221). */
  readonly readRunFixture: (fixture: RunFixtureAddress) => Promise<FixtureReply>;
  /** The load's one model; a load with `groups` has none. */
  readonly model?: LoadModel;
  /** The load's groups (PF49), instead of `model`: every worker carries a share of each. */
  readonly groups?: readonly PoolGroup[];
  readonly seed: number;
  /** Puts each worker's seconds into the load's series (PF57). */
  readonly series?: SeriesBuilder;
  readonly signal?: AbortSignal;
  /**
   * How long a stopped or failed load waits for the iterations running (D-228). Default: 30 s. Every worker bounds its
   * own by it; a worker still waiting once it, and the time to report, are over is ended, and its tear-down skipped.
   */
  readonly graceMs?: number;
  /** Called once a second with the sum so far. */
  readonly onTick?: (soFar: RanLoad) => void;
  readonly watch?: { readonly everyMs: number; readonly check: (soFar: RanLoad) => void };
  /** A worker's request to an origin the load does not list was refused: the pool stops the others. */
  readonly onRefused?: (error: Error) => void;
  /**
   * A request a worker's tear-down made was refused: its figures are in, and the other workers carry on, since it says
   * nothing about their iterations.
   */
  readonly onRefusedAtTearDown?: (error: Error) => void;
  /**
   * A worker ended before its share was done, or could not run it (D-214): the pool stops the others and returns what
   * was measured. Called once, for the first.
   */
  readonly onLost?: (worker: number, error: Error) => void;
  /** For tests: how this process measures itself. Default: its event loop's delay and its CPU. */
  readonly health?: () => GeneratorHealth;
  /** For tests: how a worker is started. Default: the package's worker entry, forked. */
  readonly start?: (number: number) => ChildProcess;
}

/** What the workers ran, added up. */
export type PooledLoad = Omit<RanLoad, "kind" | "seed" | "stopped">;

/** Worker `k`'s part of the load: its share of the model, or of each group it carries any of. */
function shareFor(options: LoadPoolOptions, k: number): Pick<LoadWorkerInit, "model" | "loadGroups"> {
  if (options.groups) {
    const groups = options.groups.flatMap((group) => {
      const share = splitGroup(group.model, options.workers, k);
      return share ? [{ ...group, model: share }] : [];
    });
    return { loadGroups: groups };
  }
  return { model: splitModel(options.model as LoadModel, options.workers, k) };
}

/** When a group's measured schedule is due to begin, on the load's clock. */
const dueFrom = (group: PoolGroup): number => group.startAtMs + group.warmUpMs;

/**
 * A group over every worker that ran it: from the first to start measuring it to the last to finish it. `cutAt` is
 * when the load ended, when a worker that carried some of the group was lost or ended before its figures were in.
 */
function spanOf(group: PoolGroup, reported: readonly GroupSpan[], cutAt: number | undefined): GroupSpan {
  const named = { name: group.name, scenarios: group.mix.map(({ scenario }) => scenario) };
  const due = dueFrom(group);
  // A worker the load was stopped in before the group's turn reports it as taking no time.
  const ran = reported.filter((span) => span.name === group.name && span.endMs > span.startMs);
  // A worker that was lost, or ended before its figures were in, reports no span: its part of the group ran, if its
  // time had come, until the load ended, however soon the others were done with theirs.
  const cut = cutAt !== undefined && cutAt > due ? [{ startMs: due, endMs: cutAt }] : [];
  const spans = [...ran, ...cut];
  if (spans.length === 0) return { ...named, startMs: due, endMs: due };
  return { ...named, startMs: Math.min(...spans.map((span) => span.startMs)), endMs: Math.max(...spans.map((span) => span.endMs)) };
}

/**
 * When a load's schedule is planned to end, from its start: the last group's end, a group with no length of its own
 * ending at the ceiling. None when a group has neither.
 */
function plannedEndOf(groups: readonly PoolGroup[], limitMs: number | undefined): number | undefined {
  const ends = groups.map((group) => {
    const length = lengthOf(group.model);
    if (length !== undefined) return dueFrom(group) + length;
    return limitMs;
  });
  return ends.every((end) => end !== undefined) ? Math.max(...(ends as number[])) : undefined;
}

/** The generator's health over every process that ran iterations: the worst window of any, and the CPU of all. */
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

/** How often the live line is given the figures so far. */
const TICK_MS = 1000;

/**
 * The load's generator: the workers' health, and beside it the main process's, which runs no iteration (its CPU is
 * the load's all the same). Nothing when no worker said its own.
 */
function generatorOf(workers: readonly GeneratorSummary[], main: GeneratorSummary | undefined): GeneratorSummary | undefined {
  const ran = combineGenerators(workers);
  if (!ran || !main) return ran;
  const { loopDelayP99Ms, overloadedWindows, overloaded } = main;
  return { ...ran, cpuMs: ran.cpuMs + main.cpuMs, mainProcess: { loopDelayP99Ms, overloadedWindows, overloaded } };
}

const forkWorker = (number: number): ChildProcess =>
  fork(resolveWorkerEntry(), [], {
    env: { ...process.env, [PERF_WORKER_ENV_VAR]: "1", ...runIdentityEnv({ id: runIdentity().id, worker: number }) },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });

export async function runPooledLoad(options: LoadPoolOptions): Promise<PooledLoad> {
  const { workers } = options;
  const start = options.start ?? forkWorker;
  const totals = new FiguresAccumulator();
  let iterations = 0;
  // Each worker's arrivals and drops so far, by its number: its windows' sum, and what it had not sent yet once it is done.
  const liveArrivals = new Map<number, OpenModelSummary>();
  const done: LoadWorkerDone[] = [];
  // Of each worker's arrivals, the paced slots, kept the same way: a lost worker's are told apart by its windows.
  const livePaced = new Map<number, OpenModelSummary>();
  const teardownFailures: LoadTeardownFailure[] = [];
  const children: ChildProcess[] = [];
  // The workers that have gone: nothing more is sent to them, though a failed spawn can leave a channel open.
  const gone = new Set<ChildProcess>();
  const reachable = (child: ChildProcess): boolean => child.connected && !gone.has(child);
  const send = (message: LoadMainMessage): void => {
    for (const child of children) if (reachable(child)) child.send(message);
  };
  const graceMs = options.graceMs ?? STOP_GRACE_MS;
  // Each worker as the grace sees it: whether its figures are in, and what it last had in flight.
  const waiting = new Map<number, { child: ChildProcess; finished: boolean; inFlight: number; ended: boolean }>();
  // The iterations abandoned: what each worker's own grace counted, and what a worker the grace ended had in flight.
  let abandoned = 0;
  const endedWorkers: LoadEndedWorker[] = [];
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  // The grace's other bounds: from the schedule's planned end, and from each worker's figures to its tear-down's end.
  const bounds: ReturnType<typeof setTimeout>[] = [];
  const alive = (child: ChildProcess): boolean => child.exitCode === null && child.signalCode === null;
  /**
   * Ends a worker the grace is over for, and lists it: one still waiting on its iterations abandons at least what it had
   * in flight; one in its tear-down has its figures in. Either way its tear-down did not run to its end.
   */
  const endWorker = (number: number, worker: { child: ChildProcess; finished: boolean; inFlight: number; ended: boolean }): void => {
    worker.ended = true;
    if (!worker.finished) {
      abandoned += worker.inFlight;
      // Its figures since its last window are lost, and its spans with them: as for a lost worker.
      cutShort(number);
    }
    endedWorkers.push({ worker: number, during: worker.finished ? "teardown" : "load" });
    // Its event loop may be held by an iteration that never yields: only a kill it cannot handle ends it.
    worker.child.kill("SIGKILL");
  };
  /** Ends every worker still waiting on its iterations. */
  const endWaiting = (): void => {
    for (const [number, worker] of waiting) if (!worker.finished && !worker.ended && alive(worker.child)) endWorker(number, worker);
  };
  // Once set, a worker started after it is stopped as it is started, and none is told to start.
  let stopping = false;
  /** Tells every worker to stop; from the first stop, the grace runs. */
  const stopAll = (): void => {
    stopping = true;
    send({ type: "stop" });
    graceTimer ??= setTimeout(() => guarded(endWaiting)(), graceMs + WORKER_REPORT_MS);
  };
  let lost = false;
  /** The groups each worker's share carries some of. */
  const carried = new Map<number, readonly string[]>();
  // The groups a worker carried some of that reported no span, being lost or ended before its figures were in: those
  // run on, for the time they were running, until the load ended.
  const cutGroups = new Set<string>();
  const cutShort = (number: number): void => {
    for (const name of carried.get(number) ?? []) cutGroups.add(name);
  };
  let began = 0;
  const now = () => performance.now();
  // A load with one model is one group of the whole mix, warming up as `init` says.
  const groups: readonly PoolGroup[] = options.groups ?? [
    { name: DEFAULT_GROUP, model: options.model as LoadModel, startAtMs: 0, warmUpMs: options.init.warmUpMs, mix: options.init.mix },
  ];
  // The load is measured from the first group's measured schedule, as in one process.
  const measuredFrom = groups.length > 0 ? Math.min(...groups.map(dueFrom)) : 0;
  const elapsed = () => (began === 0 ? 0 : now() - began);
  // The figures so far are of the measured load: once every worker's are in, its time stops, as its counts have.
  const measuredSoFar = () => measuredEndAt ?? elapsed();
  const arrivalsSoFar = (): { arrivals?: OpenModelSummary } => {
    const sum = [...liveArrivals.values()].reduce<OpenModelSummary | undefined>(addArrivals, undefined);
    return sum ? { arrivals: sum } : {};
  };
  const soFar = (): RanLoad => ({
    kind: "ran",
    figures: totals.figures(),
    wallMs: Math.max(0, measuredSoFar() - measuredFrom),
    iterations,
    seed: options.seed,
    stopped: false,
    clockMs: measuredSoFar(),
    groups: groups.map((group) => ({
      name: group.name,
      scenarios: group.mix.map(({ scenario }) => scenario),
      startMs: dueFrom(group),
      // Until its schedule is over: a finished group's rate is not of the time the others go on for.
      endMs: Math.min(Math.max(dueFrom(group), measuredSoFar()), dueFrom(group) + (lengthOf(group.model) ?? Infinity)),
    })),
    ...arrivalsSoFar(),
  });

  const onStop = (): void => stopAll();
  options.signal?.addEventListener("abort", onStop, { once: true });
  // A stop that came before the pool did is not an event it will hear: each worker is stopped as it starts.
  if (options.signal?.aborted) stopAll();
  const timers: ReturnType<typeof setInterval>[] = [];
  // What this process threw, in a timer or in answer to a worker, with a caller's callback: the workers are stopped,
  // and the load rejects with it once they have ended, as a throw from a callback fails a load in one process (D-228).
  let failure: { readonly error: unknown } | undefined;
  /** `run`, with what it throws failing the load rather than the process: every timer and listener runs inside one. */
  const guarded =
    <A extends unknown[]>(run: (...args: A) => void) =>
    (...args: A): void => {
      try {
        run(...args);
      } catch (error) {
        failure ??= { error };
        stopAll();
      }
    };
  /** Runs `beat` every `everyMs` until the load is over, guarded; none runs once the load has failed. */
  const every = (everyMs: number, beat: () => void): ReturnType<typeof setInterval> => {
    const timer = setInterval(
      guarded(() => {
        if (!failure) beat();
      }),
      everyMs
    );
    timers.push(timer);
    return timer;
  };
  // This process measures itself too (PF25), a window a second as each worker does, from the start until every
  // worker's figures are in: kept apart from theirs, since it runs no iteration.
  let health: GeneratorHealth | undefined;
  let healthTimer: ReturnType<typeof setInterval> | undefined;
  let own: GeneratorSummary | undefined;
  const measureSelf = (): void => {
    const measured = (options.health ?? (() => new GeneratorHealth()))();
    health = measured;
    healthTimer = every(1000, () => measured.tick());
  };
  const stopMeasuringSelf = (): void => {
    if (!health) return;
    clearInterval(healthTimer);
    own = health.summary();
    health.stop();
    health = undefined;
  };
  const figuresIn = new Set<number>();
  // When the last worker's figures were in: the measured load's end, which a group cut short runs to. The pool ends
  // later, once every tear-down is over.
  let measuredEndAt: number | undefined;
  const settle = (number: number): void => {
    figuresIn.add(number);
    if (figuresIn.size === workers && measuredEndAt === undefined) {
      measuredEndAt = elapsed();
      // Nothing more is measured: the live line, the checks and this process's own health stop here, not after the
      // tear-downs.
      for (const timer of timers) clearInterval(timer);
      stopMeasuringSelf();
    }
  };
  try {
    await new Promise<void>((resolve) => {
      let ready = 0;
      // The workers that have gone, each counted once, on the first sign of it.
      const over = new Set<number>();
      const settleWorker = (number: number): void => {
        settle(number);
        if (over.has(number)) return;
        over.add(number);
        if (over.size === workers) resolve();
      };
      const lose = (number: number, error: Error): void => {
        cutShort(number);
        if (!lost) {
          lost = true;
          options.onLost?.(number, error);
        }
        stopAll();
      };
      for (let k = 0; k < workers; k += 1) {
        const number = k + 1;
        const share = shareFor(options, k);
        carried.set(number, share.loadGroups ? share.loadGroups.map((group) => group.name) : share.model ? [DEFAULT_GROUP] : []);
        let child: ChildProcess;
        try {
          child = start(number);
        } catch (error) {
          // It never started: lost, and gone already.
          guarded(() => lose(number, error instanceof Error ? error : new Error(String(error))))();
          settleWorker(number);
          continue;
        }
        children.push(child);
        const state = { child, finished: false, inFlight: 0, ended: false };
        waiting.set(number, state);
        // `finished`: its figures are in, or it has said why it has none. `tornDown`: it has nothing left to say.
        let finished = false;
        let tornDown = false;
        /** Answers the worker, unless it has gone: its end is handled when it is seen. */
        const answer = (message: LoadMainMessage): void => {
          if (reachable(child)) child.send(message, () => undefined);
        };
        child.on("message", guarded((raw: unknown) => {
          const message = raw as LoadWorkerMessage;
          switch (message.type) {
            case "ready":
              ready += 1;
              if (ready === workers && !stopping && !options.signal?.aborted) {
                began = now();
                send({ type: "start" });
                measureSelf();
                // Nothing stops the load: from its planned end, its workers have the grace, as after a stop.
                const end = plannedEndOf(groups, options.init.limitMs);
                if (end !== undefined) bounds.push(setTimeout(() => guarded(endWaiting)(), end + graceMs + WORKER_REPORT_MS));
                const { onTick: tick, watch } = options;
                // A check on the same beat as the live line reads the same figures: writing them out reads every histogram.
                const alongside = tick && watch?.everyMs === TICK_MS ? watch : undefined;
                if (tick) {
                  every(TICK_MS, () => {
                    const current = soFar();
                    tick(current);
                    alongside?.check(current);
                  });
                }
                if (watch && !alongside) every(watch.everyMs, () => watch.check(soFar()));
              } else if (ready === workers) {
                stopAll();
              }
              break;
            case "fixture-read":
              void options.readRunFixture(message.fixture).then(
                (reply) => answer({ type: "fixture", id: message.id, ...reply }),
                // A read that rejects fails the worker's read, as a fixture that fails to build does: it is not left waiting.
                (error: unknown) => answer({ type: "fixture", id: message.id, error: serializeError(error) })
              );
              break;
            case "window":
              totals.add(message.figures);
              iterations += message.iterations;
              options.series?.add(message.series);
              if (message.arrivals) liveArrivals.set(number, addArrivals(liveArrivals.get(number), message.arrivals) as OpenModelSummary);
              if (message.paced) livePaced.set(number, addArrivals(livePaced.get(number), message.paced) as OpenModelSummary);
              state.inFlight = message.inFlight;
              break;
            case "done":
              finished = true;
              state.finished = true;
              abandoned += message.done.abandoned ?? 0;
              done.push(message.done);
              // A done worker's counts are those after its last window, as its figures are.
              if (message.done.arrivals) liveArrivals.set(number, addArrivals(liveArrivals.get(number), message.done.arrivals) as OpenModelSummary);
              if (message.done.paced) livePaced.set(number, addArrivals(livePaced.get(number), message.done.paced) as OpenModelSummary);
              totals.add(message.done.figures);
              iterations += message.done.iterations;
              options.series?.add(message.done.series ?? []);
              settle(number);
              // Its tear-down has the grace too: a worker hung in it is ended, its figures counted. One whose tear-down
              // is over but whose process is still held open, by a request it cannot close, is ended as well; it is not
              // listed, as its tear-down ran.
              bounds.push(
                setTimeout(
                  guarded(() => {
                    if (state.ended || !alive(child)) return;
                    if (tornDown) child.kill("SIGKILL");
                    else endWorker(number, state);
                  }),
                  graceMs + WORKER_REPORT_MS
                )
              );
              break;
            case "torn-down":
              tornDown = true;
              teardownFailures.push(...message.failures);
              break;
            case "refused":
              if (finished) {
                options.onRefusedAtTearDown?.(reviveError(message.error));
                break;
              }
              options.onRefused?.(reviveError(message.error));
              stopAll();
              break;
            case "failed":
              tornDown = true;
              // Once its figures are in, what fails is its tear-down, and the others carry on.
              if (finished) {
                teardownFailures.push(workerTeardownFailure(number, message.error.message));
                break;
              }
              finished = true;
              state.finished = true;
              abandoned += message.abandoned ?? 0;
              settle(number);
              lose(number, reviveError(message.error));
              break;
          }
        }));
        /**
         * The first sign the worker has gone: its exit, its close (a spawn that failed has no exit), or an error that
         * says it never ran. Counted once; `cause` is why, when it never ran.
         */
        const departed = (code: number | null, cause?: Error): void => {
          if (over.has(number)) return;
          gone.add(child);
          // Ended by the grace: what it had in flight is counted, and its tear-down, which never ran, is not a failure.
          guarded(() => {
            if (tornDown || state.ended) return;
            const when = finished ? "while it tore down, after its figures were counted" : "before its share was done";
            const error =
              cause ??
              new DiagnosticError(AM3608, `Worker ${number} of the load ended ${when} (exit code ${String(code)}).`, { exitCode: 1 });
            if (finished) {
              teardownFailures.push(workerTeardownFailure(number, error.message));
            } else {
              lose(number, error);
            }
          })();
          settleWorker(number);
        };
        child.on("exit", (code: number | null) => departed(code));
        child.on("close", (code: number | null) => departed(code));
        child.on(
          "error",
          guarded((error: Error) => {
            // A spawn that failed has an exit code and no process: it has gone.
            if (!alive(child)) departed(child.exitCode, error);
            // Once its figures are in, its exit says what there is to say.
            else if (!finished) lose(number, error);
          })
        );
        // A channel that closed before its figures were in: it can say no more, so the load stops, and the grace ends it
        // if it does not end of itself.
        child.on(
          "disconnect",
          guarded(() => {
            if (!finished && !state.ended) stopAll();
          })
        );
        const init: LoadWorkerInit = { ...options.init, ...share, number, seed: options.seed + k, graceMs };
        child.send({ type: "load", version: PERF_PROTOCOL_VERSION, init } satisfies LoadMainMessage);
        // A stop before it was started (a worker before it lost, a stopped load) is its too.
        if (stopping && reachable(child)) child.send({ type: "stop" });
      }
    });
  } finally {
    clearTimeout(graceTimer);
    for (const bound of bounds) clearTimeout(bound);
    stopMeasuringSelf();
    for (const timer of timers) clearInterval(timer);
    options.signal?.removeEventListener("abort", onStop);
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  if (failure) throw new LoadFailure(failure.error, abandoned, graceMs);
  // A worker that was lost said no totals: what its windows said stands for it.
  const { arrivals } = arrivalsSoFar();
  const paced = [...livePaced.values()].reduce<OpenModelSummary | undefined>(addArrivals, undefined);
  const generator = generatorOf(done.flatMap((each) => (each.generator ? [each.generator] : [])), own);
  const reported = done.flatMap((each) => each.groups ?? []);
  const endedAt = elapsed();
  // A group cut short runs to the measured load's end, not through the tear-downs after it.
  const cutAt = measuredEndAt ?? endedAt;
  const spans = groups.map((group) => spanOf(group, reported, cutGroups.has(group.name) ? cutAt : undefined));
  const measured = spans.filter((span) => span.endMs > span.startMs);
  const exemplars = done.flatMap((each) => each.exemplars ?? []);
  const wallMs =
    measured.length > 0 ? Math.max(...measured.map((span) => span.endMs)) - Math.min(...measured.map((span) => span.startMs)) : 0;
  return {
    figures: totals.figures(),
    wallMs,
    iterations,
    ...(options.series ? { series: options.series.figures() } : {}),
    ...(arrivals ? { arrivals } : {}),
    ...(paced ? { paced } : {}),
    ...(generator ? { generator } : {}),
    groups: spans,
    ...(done.some((each) => each.cutAtLimit) ? { cutAtLimit: true as const } : {}),
    ...(exemplars.length > 0 ? { exemplars } : {}),
    ...(teardownFailures.length > 0 ? { teardownFailures } : {}),
    ...(abandoned > 0 ? { abandoned } : {}),
    ...(endedWorkers.length > 0 ? { endedWorkers: endedWorkers.sort((a, b) => a.worker - b.worker) } : {}),
  };
}
