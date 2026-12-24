/**
 * A load driven by worker processes (design performance-mode PF38, PF26). The main process has run the set-up and the
 * smoke gate; it starts one worker per share, starts them together once all are ready, adds up what each sends every
 * second, and judges the load on the sum: the live line, a threshold's `stopOnFail`. It stops them all on a stop, a
 * refused target, a worker that ended early, or Ctrl-C, and the load's figures are the sum of theirs.
 */
import { fork, type ChildProcess } from "node:child_process";

import { DiagnosticError } from "@autometa/errors";
import { runIdentity, runIdentityEnv } from "@autometa/env";
import type { LoadTeardownFailure } from "@autometa/messages";
import type { RunFixtureAddress } from "@autometa/suite-tree";

import { resolveWorkerEntry } from "../runtime/workers/entry-path";
import { reviveError, type FixtureReply } from "../runtime/workers/protocol";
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
import { addArrivals, DEFAULT_GROUP, type GroupSpan, type LoadModel, type RanLoad } from "./run-load";
import type { SeriesBuilder } from "./series";
import { splitGroup, splitModel } from "./split";

/** The code of a load's worker that ended before its share was done. */
export const AM3608 = "AM3608";

/** What every worker is given: the same project and load, each with its own share. */
export type LoadPoolInit = Omit<LoadWorkerInit, "number" | "model" | "loadGroups" | "offsetMs" | "seed">;

/** A group of the whole load, as the pool shares it out. */
export type PoolGroup = Omit<LoadWorkerGroup, "offsetMs">;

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
function shareFor(options: LoadPoolOptions, k: number): Pick<LoadWorkerInit, "model" | "loadGroups" | "offsetMs"> {
  if (options.groups) {
    const groups = options.groups.flatMap((group) => {
      const share = splitGroup(group.model, options.workers, k);
      return share ? [{ ...group, model: share.model, offsetMs: share.offsetMs }] : [];
    });
    return { loadGroups: groups, offsetMs: 0 };
  }
  const share = splitModel(options.model as LoadModel, options.workers, k);
  return { model: share.model, offsetMs: share.offsetMs };
}

/** When a group's measured schedule is due to begin, on the load's clock. */
const dueFrom = (group: PoolGroup): number => group.startAtMs + group.warmUpMs;

/** A group over every worker that reported it: from the first to start measuring it to the last to finish it. */
function spanOf(group: PoolGroup, reported: readonly GroupSpan[], lostAt: number | undefined): GroupSpan {
  const named = { name: group.name, scenarios: group.mix.map(({ scenario }) => scenario) };
  // A worker the load was stopped in before the group's turn reports it as taking no time.
  const ran = reported.filter((span) => span.name === group.name && span.endMs > span.startMs);
  if (ran.length > 0) {
    return { ...named, startMs: Math.min(...ran.map((span) => span.startMs)), endMs: Math.max(...ran.map((span) => span.endMs)) };
  }
  // A worker that was lost reports no span: its group ran, if its time had come, until the load ended.
  const startMs = dueFrom(group);
  return { ...named, startMs, endMs: Math.max(startMs, lostAt ?? startMs) };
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
  // Each worker's arrivals and drops so far, by its number: its windows' sum, then what it says it ran once it is done.
  const liveArrivals = new Map<number, OpenModelSummary>();
  const done: LoadWorkerDone[] = [];
  // The workers that have not said what they ran in all, and whose arrivals can only be paced slots.
  const pacedAlone = new Set<number>();
  const teardownFailures: LoadTeardownFailure[] = [];
  const children: ChildProcess[] = [];
  const send = (message: LoadMainMessage): void => {
    for (const child of children) if (child.connected) child.send(message);
  };
  let lost = false;
  let began = 0;
  const now = () => performance.now();
  // A load with one model is one group of the whole mix, warming up as `init` says.
  const groups: readonly PoolGroup[] = options.groups ?? [
    { name: DEFAULT_GROUP, model: options.model as LoadModel, startAtMs: 0, warmUpMs: options.init.warmUpMs, mix: options.init.mix },
  ];
  // The load is measured from the first group's measured schedule, as in one process.
  const measuredFrom = groups.length > 0 ? Math.min(...groups.map(dueFrom)) : 0;
  const elapsed = () => (began === 0 ? 0 : now() - began);
  const arrivalsSoFar = (): { arrivals?: OpenModelSummary } => {
    const sum = [...liveArrivals.values()].reduce<OpenModelSummary | undefined>(addArrivals, undefined);
    return sum ? { arrivals: sum } : {};
  };
  const soFar = (): RanLoad => ({
    kind: "ran",
    figures: totals.figures(),
    wallMs: Math.max(0, elapsed() - measuredFrom),
    iterations,
    seed: options.seed,
    stopped: false,
    clockMs: elapsed(),
    groups: groups.map((group) => ({
      name: group.name,
      scenarios: group.mix.map(({ scenario }) => scenario),
      startMs: dueFrom(group),
      // Until its schedule is over: a finished group's rate is not of the time the others go on for.
      endMs: Math.min(Math.max(dueFrom(group), elapsed()), dueFrom(group) + (lengthOf(group.model) ?? Infinity)),
    })),
    ...arrivalsSoFar(),
  });

  const onStop = () => send({ type: "stop" });
  options.signal?.addEventListener("abort", onStop, { once: true });
  const timers: ReturnType<typeof setInterval>[] = [];
  // This process measures itself too (PF25), a window a second as each worker does, from the start until every
  // worker's figures are in: kept apart from theirs, since it runs no iteration.
  let health: GeneratorHealth | undefined;
  let healthTimer: ReturnType<typeof setInterval> | undefined;
  let own: GeneratorSummary | undefined;
  const measureSelf = (): void => {
    const measured = (options.health ?? (() => new GeneratorHealth()))();
    health = measured;
    healthTimer = setInterval(() => measured.tick(), 1000);
  };
  const stopMeasuringSelf = (): void => {
    if (!health) return;
    clearInterval(healthTimer);
    own = health.summary();
    health.stop();
    health = undefined;
  };
  const figuresIn = new Set<number>();
  const settle = (number: number): void => {
    figuresIn.add(number);
    if (figuresIn.size === workers) stopMeasuringSelf();
  };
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
        const share = shareFor(options, k);
        const models = share.loadGroups?.map((group) => group.model) ?? (share.model ? [share.model] : []);
        if (models.every((model) => model.kind === "closed")) pacedAlone.add(number);
        const child = start(number);
        children.push(child);
        // `finished`: its figures are in, or it has said why it has none. `tornDown`: it has nothing left to say.
        let finished = false;
        let tornDown = false;
        child.on("message", (raw: unknown) => {
          const message = raw as LoadWorkerMessage;
          switch (message.type) {
            case "ready":
              ready += 1;
              if (ready === workers && !options.signal?.aborted) {
                began = now();
                send({ type: "start" });
                measureSelf();
                const { onTick: tick, watch } = options;
                // A check on the same beat as the live line reads the same figures: writing them out reads every histogram.
                const alongside = tick && watch?.everyMs === TICK_MS ? watch : undefined;
                if (tick) {
                  timers.push(
                    setInterval(() => {
                      const current = soFar();
                      tick(current);
                      alongside?.check(current);
                    }, TICK_MS)
                  );
                }
                if (watch && !alongside) {
                  timers.push(setInterval(() => watch.check(soFar()), watch.everyMs));
                }
              } else if (ready === workers) {
                send({ type: "stop" });
              }
              break;
            case "fixture-read":
              void options.readRunFixture(message.fixture).then((reply) => {
                const answer: LoadMainMessage = { type: "fixture", id: message.id, ...reply };
                // A worker that has gone is no longer waiting: its end is handled when it is seen.
                if (child.connected) child.send(answer, () => undefined);
              });
              break;
            case "window":
              totals.add(message.figures);
              iterations += message.iterations;
              options.series?.add(message.series);
              if (message.arrivals) liveArrivals.set(number, addArrivals(liveArrivals.get(number), message.arrivals) as OpenModelSummary);
              break;
            case "done":
              finished = true;
              done.push(message.done);
              pacedAlone.delete(number);
              if (message.done.arrivals) liveArrivals.set(number, message.done.arrivals);
              totals.add(message.done.figures);
              iterations += message.done.iterations;
              options.series?.add(message.done.series ?? []);
              settle(number);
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
              send({ type: "stop" });
              break;
            case "failed":
              tornDown = true;
              // Once its figures are in, what fails is its tear-down, and the others carry on.
              if (finished) {
                teardownFailures.push(workerTeardownFailure(number, message.error.message));
                break;
              }
              finished = true;
              settle(number);
              lose(number, reviveError(message.error));
              break;
          }
        });
        child.on("exit", (code) => {
          if (!tornDown) {
            const when = finished ? "while it tore down, after its figures were counted" : "before its share was done";
            const error = new DiagnosticError(AM3608, `Worker ${number} of the load ended ${when} (exit code ${String(code)}).`, {
              exitCode: 1,
            });
            if (finished) {
              teardownFailures.push(workerTeardownFailure(number, error.message));
            } else {
              lose(number, error);
            }
          }
          settle(number);
          ended += 1;
          if (ended === workers) resolve();
        });
        // Once its figures are in, its exit says what there is to say.
        child.on("error", (error) => {
          if (!finished) lose(number, error);
        });
        const init: LoadWorkerInit = { ...options.init, ...share, number, seed: options.seed + k };
        child.send({ type: "load", version: PERF_PROTOCOL_VERSION, init } satisfies LoadMainMessage);
      }
    });
  } finally {
    stopMeasuringSelf();
    for (const timer of timers) clearInterval(timer);
    options.signal?.removeEventListener("abort", onStop);
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  // A worker that was lost said no totals: what its windows said stands for it.
  const { arrivals } = arrivalsSoFar();
  const paced = [...pacedAlone].reduce<OpenModelSummary | undefined>(
    (sum, number) => addArrivals(sum, liveArrivals.get(number)),
    done.reduce<OpenModelSummary | undefined>((sum, each) => addArrivals(sum, each.paced), undefined)
  );
  const generator = generatorOf(done.flatMap((each) => (each.generator ? [each.generator] : [])), own);
  const reported = done.flatMap((each) => each.groups ?? []);
  const spans = groups.map((group) => spanOf(group, reported, lost ? elapsed() : undefined));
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
  };
}
