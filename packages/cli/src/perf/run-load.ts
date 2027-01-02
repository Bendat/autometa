/**
 * One load, from set-up to tear-down, in this process (design performance-mode PF4, PF9): the suites' `beforeAll`
 * hooks, one untimed iteration of each scenario as a smoke gate, the measured load, then the `afterAll` hooks.
 * Nothing here reads config or the command line: the caller hands it the registered scenarios and the model.
 */
import { redact } from "@autometa/env";
import { perfDurationMs, type PerfConfig } from "@autometa/config";
import type { EventDispatcher } from "@autometa/events";
import { installConsoleCapture, isConsoleCaptured, releaseConsoleCapture } from "@autometa/executor/internal";
import type { LoadTeardownFailure } from "@autometa/messages";
import { teardownText, teardownTimeoutError } from "@autometa/messages/internal";
import { watchTeardown } from "@autometa/suite-tree/internal";

import { createPicker, runClosed, runOpen, type DriverClock, type OpenModelSummary } from "./driver";
import type { ExemplarRecorder } from "./exemplar-recorder";
import { GeneratorHealth } from "./generator-health";
import { groupSeed } from "./groups";
import { loadScenarioId, SMOKE_USER_ID, type LoadRuntime, type LoadScenario } from "./load-runtime";
import { LoadMeasurements, type LoadFigures, type LoadMeasurementsOptions } from "./measurements";
import { periodAt, type PeriodPlan } from "./periods";
import { lengthOf, type LoadModel } from "./model";
import type { GroupSpan, LoadOutcome, RanLoad, SmokeFailure } from "./outcome";
import type { Stage } from "./schedule";
import { SeriesRecorder, type SeriesBuilder, type SeriesPlan, type SeriesSecond } from "./series";
import { mergeTeardownFailures, teardownFailureOf } from "./teardown";

/** A group of a load (PF45), as this process runs it: its own model, start, warm-up and scenarios. */
export interface RunGroup {
  readonly name: string;
  readonly model: LoadModel;
  /** When it starts, on the load's clock. */
  readonly startAtMs: number;
  /** How long it runs its model unmeasured from its start; its measured schedule begins after it. */
  readonly warmUpMs: number;
  readonly mix: ReadonlyArray<{ readonly scenario: LoadScenario; readonly weight: number }>;
}

/** Where a load has got to: set-up (`BeforeAll`), the smoke pass, the warm-up, the measured load, tear-down. */
export type LoadPhase = "set-up" | "smoke" | "warm-up" | "load" | "tear-down";

export interface RunLoadOptions {
  /** Called as each phase starts: the Messages stream records the set-up, smoke and tear-down, and not the iterations. */
  readonly onPhase?: (phase: LoadPhase) => void;
  readonly load: LoadRuntime;
  /** The scenarios to load and their weights. Default: every registered scenario, weight 1. */
  readonly mix?: ReadonlyArray<{ readonly scenario: LoadScenario; readonly weight: number }>;
  /** The load's one model. A load with `groups` has none. */
  readonly model?: LoadModel;
  /**
   * The load's groups (PF45), instead of `model` and `warmUpMs`: each runs side by side with the others,
   * from its own start, picking from its own stream (the seed and its name). A worker's share may hold none.
   */
  readonly groups?: readonly RunGroup[];
  /**
   * The ceiling on the load's length (PF36), from its start, warm-ups included. A model that says its length was
   * checked against it before the load; a closed one that only counts iterations has none, so it is stopped here.
   */
  readonly limitMs?: number;
  readonly seed?: number;
  /** How long the model runs unmeasured after the smoke gate, so pools and caches are warm (PF9, `perf.warmUp`). */
  readonly warmUpMs?: number;
  readonly clock?: DriverClock;
  /** The step definitions a step event names (see `stepDefinitionsOf`). */
  readonly definitionOf?: LoadMeasurementsOptions["definitionOf"];
  /** The load's periods (PF54), and what to keep by period: each measured iteration is counted in the one it is due in. */
  readonly periods?: PeriodPlan;
  /** Once the signal is cancelled, no iteration starts: a stop, a refused target or Ctrl-C. The figures so far are kept. */
  readonly signal?: AbortSignal;
  /**
   * How long a stopped or failed load waits for the iterations still running (PF11, D-228). Default: 30 s. Those still
   * running then are abandoned: counted in the outcome's `abandoned`, or in the `LoadFailure` it rejects with.
   */
  readonly graceMs?: number;
  /** Called every `everyMs` while the load runs, with the figures so far: how a threshold stops a load that fails it. */
  readonly watch?: { readonly everyMs: number; readonly check: (soFar: RanLoad) => void };
  /** Called once a second during the measured load with the figures so far: the live line (PF31). */
  readonly onTick?: (soFar: RanLoad) => void;
  /**
   * Whether the smoke gate runs. Default: `true`. A worker process's share of a load runs without it (PF38): the main
   * process has run the gate once, for the whole load.
   */
  readonly smoke?: boolean;
  /**
   * Called once a second during the measured load with what was measured since the last call, which is then forgotten
   * here: how a worker sends its figures to the main process (PF26). With it, the outcome's figures, iterations,
   * arrivals and paced slots are only those after the last call. Not with `onTick` or `watch`: the figures so far are
   * where the windows are sent, which shows and checks them (a worker's go to the main process).
   */
  readonly onWindow?: (window: {
    readonly figures: LoadFigures;
    readonly iterations: number;
    readonly series: readonly SeriesSecond[];
    /** The arrivals and drops since the last call, of the models that count them (PF8): absent when none do. */
    readonly arrivals?: OpenModelSummary;
    /** Of those, the paced closed models' slots: absent when the load has had none. */
    readonly paced?: OpenModelSummary;
    /** The iterations running as the window ends: what a worker the grace ends is known to have abandoned (D-228). */
    readonly inFlight: number;
  }) => void;
  /**
   * Keeps the load over time (PF57): what `plan` names, second by second. `builder` puts the seconds into the outcome's
   * series; with `onWindow`, they go there instead, and the outcome holds those not yet sent.
   */
  readonly series?: { readonly plan: SeriesPlan; readonly builder?: SeriesBuilder };
  /**
   * Runs the warm-up and the measured load somewhere else, after the set-up and smoke gate here, and before the
   * tear-down: worker processes (PF38). What it returns is the load's figures.
   */
  readonly drive?: () => Promise<Omit<RanLoad, "kind" | "seed" | "stopped">>;
  /**
   * Awaited once the set-up is done (or was stopped before it began), before anything of the load: a worker reports
   * ready here and waits for the pool's start, so its schedule is counted from the start, and set-up from none.
   */
  readonly afterSetUp?: () => Promise<void>;
  /** Keeps a few measured iterations in full (PF22): the outcome's `exemplars` are what it held. */
  readonly exemplars?: ExemplarRecorder;
  /**
   * Called with the load's outcome before the tear-down starts: how a worker sends its figures to the main process
   * before anything that could go wrong in tearing down.
   */
  readonly beforeTearDown?: (outcome: LoadOutcome) => Promise<void>;
  /** For tests: how the generator measures itself. Default: the event loop's delay and the process's CPU. */
  readonly health?: () => GeneratorHealth;
  /** For tests: the dispatcher to listen on. Default: the shared event bus. */
  readonly dispatcher?: EventDispatcher;
}

/** Two counts of due iterations, either of which may be absent. */
export const addArrivals = (sum: OpenModelSummary | undefined, more: OpenModelSummary | undefined): OpenModelSummary | undefined =>
  sum && more ? { arrived: sum.arrived + more.arrived, dropped: sum.dropped + more.dropped } : (sum ?? more);

const realClock: DriverClock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const wake = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", wake);
        resolve();
      };
      const timer = setTimeout(wake, Math.max(0, ms));
      signal?.addEventListener("abort", wake, { once: true });
    }),
};

/** The seed when none is given: fixed, so two runs of the same suite pick the same sequence (Q-186 item 5). */
export const DEFAULT_SEED = 1;

/** How long one window of the generator's health is. */
const HEALTH_WINDOW_MS = 1000;

/** The one group a load with one model is, in its spans and its record. */
export const DEFAULT_GROUP = "default";

/** How often a group waiting for its start looks whether the load has been stopped. */
const WAIT_SLICE_MS = 100;

/** How long a stopped or failed load waits for the iterations still running, by default (PF11). */
export const STOP_GRACE_MS = 30_000;

/** What set-up or a smoke iteration came to when the grace from a stop ran out first. */
const ABANDONED: unique symbol = Symbol("abandoned");

/** A load's grace in milliseconds: its environment's `perf.grace`, or {@link STOP_GRACE_MS}. */
export const graceMsOf = (perf: Pick<PerfConfig, "grace">): number =>
  perf.grace !== undefined ? perfDurationMs(perf.grace) : STOP_GRACE_MS;

/**
 * What a load rejects with when an iteration, or what records it, threw (D-228): `cause` is the first to throw, and
 * `abandoned` the iterations still running when the grace, `graceMs`, ran out. A cause's exit code is its own.
 */
export class LoadFailure extends Error {
  override readonly name = "LoadFailure";
  readonly cause?: unknown;
  readonly abandoned: number;
  readonly graceMs: number;
  readonly exitCode?: number;

  constructor(cause: unknown, abandoned: number, graceMs: number) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const lost = abandoned === 1 ? "1 iteration" : `${abandoned} iterations`;
    super(abandoned > 0 ? `${message}, ${lost} abandoned after the grace` : message);
    // As the package's other errors set it: the compiled library has no `cause` option.
    Object.defineProperty(this, "cause", { configurable: true, enumerable: false, writable: false, value: cause });
    this.abandoned = abandoned;
    this.graceMs = graceMs;
    const code = (cause as { exitCode?: unknown } | undefined)?.exitCode;
    if (typeof code === "number") this.exitCode = code;
  }
}

/** Waits until the clock reads `at`, or the load is stopped. */
async function waitUntil(clock: DriverClock, at: number, signal: AbortSignal | undefined): Promise<void> {
  while (!signal?.aborted && clock.now() < at) {
    // eslint-disable-next-line no-await-in-loop -- one slice at a time, so a stop is seen
    await clock.sleep(Math.min(WAIT_SLICE_MS, at - clock.now()), signal);
  }
}

/**
 * When a load's schedule is planned to end, on its clock: the last of its plans' ends, a plan with no length of its own
 * ending at the ceiling. None when a plan has neither, and then only a stop or a failure starts the grace.
 */
function plannedEnd(plans: readonly Plan[], loadStart: number, limitMs: number | undefined): number | undefined {
  const ends = plans.map((plan) => {
    const length = lengthOf(plan.model);
    if (length !== undefined) return loadStart + plan.startAtMs + plan.warmUpMs + length;
    return limitMs === undefined ? undefined : loadStart + limitMs;
  });
  return ends.every((end) => end !== undefined) ? Math.max(...(ends as number[])) : undefined;
}

/** What one stream of the load runs: a group, or the whole of a load with one model. */
interface Plan {
  readonly name: string;
  readonly model: LoadModel;
  readonly startAtMs: number;
  readonly warmUpMs: number;
  readonly seed: number;
  readonly mix: RunGroup["mix"];
}

/**
 * The first `ms` of a model: a closed one's users for that long, an open one's stages cut there. A warm-up longer than
 * an open model's stages keeps to the rate they end at for the rest of it.
 */
export function warmUpModel(model: LoadModel, ms: number): LoadModel {
  if (model.kind === "closed") {
    return { kind: "closed", vus: model.vus, durationMs: ms, ...(model.pacingMs !== undefined ? { pacingMs: model.pacingMs } : {}) };
  }
  const stages: Stage[] = [];
  let left = ms;
  for (const stage of model.stages) {
    if (left <= 0) break;
    if (stage.durationMs <= left) {
      stages.push(stage);
    } else {
      // Cut part way: the rate where the stage has got to by then.
      stages.push({ durationMs: left, from: stage.from, to: stage.from + ((stage.to - stage.from) * left) / stage.durationMs });
    }
    left -= stage.durationMs;
  }
  const last = model.stages.at(-1);
  if (left > 0 && last) stages.push({ durationMs: left, from: last.to, to: last.to });
  return { ...model, stages };
}

/**
 * Runs the smoke pass with its console output on the terminal, as before any load: capture is the load's alone (PF23),
 * whose iterations would bury the terminal. A run that left the console alone is left alone.
 */
async function onTheTerminal<T>(smoke: () => Promise<T>): Promise<T> {
  const captured = isConsoleCaptured();
  if (captured) releaseConsoleCapture();
  try {
    return await smoke();
  } finally {
    if (captured) installConsoleCapture();
  }
}

export async function runLoad(options: RunLoadOptions): Promise<LoadOutcome> {
  if (options.onWindow && (options.onTick || options.watch)) {
    throw new RangeError(
      "onWindow cannot be combined with onTick or watch: it sends each second's figures away, and the live line and the checks read them where they are sent"
    );
  }
  const { load, signal } = options;
  const clock = options.clock ?? realClock;
  // How long a stop, a failure, the schedule's end and the tear-down wait for what is still running (D-228).
  const graceMs = options.graceMs ?? STOP_GRACE_MS;
  const seed = options.seed ?? DEFAULT_SEED;
  const grouped = options.groups !== undefined;
  const mix = options.mix ?? options.groups?.flatMap((group) => group.mix) ?? load.scenarios().map((scenario) => ({ scenario, weight: 1 }));
  if (mix.length === 0 && !grouped) {
    throw new RangeError("No scenario is in the load");
  }
  let plans: Plan[];
  if (options.groups) {
    plans = options.groups.map((group) => ({ ...group, seed: groupSeed(seed, group.name) }));
  } else if (options.model) {
    const whole = { name: DEFAULT_GROUP, model: options.model, mix, seed, startAtMs: 0 };
    plans = [{ ...whole, warmUpMs: options.warmUpMs ?? 0 }];
  } else {
    throw new RangeError("A load needs a model or groups");
  }
  // With workers, this process ran the smoke pass and no more of the load, so nothing here is one of the load's own.
  // Whether set-up began: what was never set up is not torn down.
  let setUpBegun = false;
  const tearDown = async (smokePassOnly: boolean): Promise<LoadTeardownFailure[]> => {
    options.onPhase?.("tear-down");
    if (!setUpBegun) return [];
    // The tear-down has the grace too (D-228): one still running then is a failure of its own, named by the fixture or
    // hook it was inside, and the load goes on to its summary.
    const watch = watchTeardown();
    const graceOver = new AbortController();
    const torn = watch.run(() => load.tearDown());
    const ended = await Promise.race([torn, clock.sleep(graceMs, graceOver.signal).then(() => undefined)]);
    graceOver.abort();
    if (ended === undefined) {
      // What it says once it does end is not waited for.
      torn.catch(() => undefined);
      const during = watch.current();
      return [{ kind: "timeout", graceMs, ...(during ? { during } : {}), error: teardownTimeoutError(graceMs, during), count: 1 }];
    }
    return ended.map((failure) =>
      teardownFailureOf(failure, smokePassOnly || (options.smoke !== false && failure.virtualUser === SMOKE_USER_ID))
    );
  };
  /**
   * `work` before the load, set-up or a smoke iteration, which a stop ends as it ends the load's iterations: once the
   * grace from the stop is over, whatever is still running is abandoned, and {@link ABANDONED} is what it came to.
   */
  const untilStopped = async <T>(work: Promise<T>): Promise<T | typeof ABANDONED> => {
    if (signal === undefined) return work;
    // Aborted once it is settled, which also takes the listener off the stop.
    const over = new AbortController();
    const graceOver = new Promise<typeof ABANDONED>((resolve) => {
      const arm = (): void =>
        void clock.sleep(graceMs, over.signal).then(() => {
          if (!over.signal.aborted) resolve(ABANDONED);
        });
      if (signal.aborted) arm();
      else signal.addEventListener("abort", arm, { once: true, signal: over.signal });
    });
    try {
      const ended = await Promise.race([work, graceOver]);
      // What it says once it does end is not waited for.
      if (ended === ABANDONED) work.catch(() => undefined);
      return ended;
    } finally {
      over.abort();
    }
  };
  const loaded = async (): Promise<LoadOutcome> => {
    // The stop is read again at each step of getting ready: a load stopped before it starts sets nothing up, one stopped
    // during its set-up runs no smoke pass, and one stopped during the smoke pass runs no more of it. None starts a worker.
    const stopped = (): boolean => signal?.aborted === true;
    // Inside what is torn down: a set-up hook that throws still has what was set up before it ended.
    if (!stopped()) {
      options.onPhase?.("set-up");
      setUpBegun = true;
      // A worker's share (no smoke pass here) goes on as a share stopped before it started, with nothing measured: the
      // main process, not a worker, says the load did not start.
      const setUp = await untilStopped(load.setUp());
      if (setUp === ABANDONED && options.smoke !== false) return { kind: "cut-short", phase: "set-up", graceMs };
    }
    // Set up, or stopped before it: a worker says it is ready, and waits for the pool to start every worker together.
    await options.afterSetUp?.();
    if (!stopped() && options.smoke !== false) {
      options.onPhase?.("smoke");
      // The smoke gate: each scenario once, untimed. One that fails here would fail every iteration.
      let abandonedIn: string | undefined;
      const failures = await onTheTerminal(async () => {
        const failed: SmokeFailure[] = [];
        for (const { scenario } of mix) {
          if (stopped()) break;
          // eslint-disable-next-line no-await-in-loop -- one at a time, before any load
          const result = await untilStopped(load.iterate(scenario, { vu: 0, timed: false }));
          if (result === ABANDONED) {
            abandonedIn = scenario.fullName;
            break;
          }
          if ("error" in result) failed.push({ scenario: scenario.fullName, error: result.error });
        }
        return failed;
      });
      if (abandonedIn !== undefined) return { kind: "cut-short", phase: "smoke", scenario: abandonedIn, graceMs };
      if (failures.length > 0) {
        return { kind: "smoke-failed", failures };
      }
    }
    if (!stopped() && options.drive) {
      options.onPhase?.("load");
      const driven = await options.drive();
      return { kind: "ran", ...driven, seed, stopped: signal?.aborted === true || driven.cutAtLimit === true };
    }

    // The load's clock (PF48): every group's start is counted from here.
    const loadStart = clock.now();
    const { periods } = options;
    const groupOf = new Map(plans.flatMap((plan) => plan.mix.map(({ scenario }) => [loadScenarioId(scenario), plan.name])));
    const series = options.series
      ? new SeriesRecorder(options.series.plan, {
          groups: plans.map((plan) => plan.name),
          groupOf: (scenario) => groupOf.get(scenario) ?? DEFAULT_GROUP,
          now: () => clock.now() - loadStart,
        })
      : undefined;
    const measurements = new LoadMeasurements({
      series,
      ...(options.definitionOf ? { definitionOf: options.definitionOf } : {}),
      ...(periods
        ? { periods: { names: periods.periods.map(({ name }) => name), steps: periods.steps, operations: periods.operations } }
        : {}),
    });
    /** The period a time of the clock is in, on the load's clock. */
    const periodOf = (time: number): string | undefined => (periods ? periodAt(periods.periods, time - loadStart) : undefined);
    let iterations = 0;
    // What has gone to onWindow already.
    let sent = 0;
    // The arrivals and drops, as they happen: for a `dropped` bound's stopOnFail (PF28), and for the outcome, which
    // does not wait on a driver the grace abandoned (D-228). What has gone to onWindow already is `sentArrivals`.
    let live: { arrived: number; dropped: number } | undefined;
    let sentArrivals = { arrived: 0, dropped: 0 };
    /** Of `live`, the paced slots, and what of them has gone to onWindow. */
    let livePaced: { arrived: number; dropped: number } | undefined;
    let sentPaced = { arrived: 0, dropped: 0 };
    const arrive = (dropped: boolean, paced: boolean): void => {
      live ??= { arrived: 0, dropped: 0 };
      if (paced) livePaced ??= { arrived: 0, dropped: 0 };
      for (const count of paced ? [live, livePaced as typeof live] : [live]) {
        count.arrived += 1;
        if (dropped) count.dropped += 1;
      }
    };
    let cutAtLimit = false;
    /** The ceiling of a plan with no length of its own, for the driver to stop it at. */
    const ceilingOf = (model: LoadModel): { until?: number; onCut?: () => void } =>
      options.limitMs !== undefined && model.kind === "closed" && model.durationMs === undefined
        ? { until: loadStart + options.limitMs, onCut: () => (cutAtLimit = true) }
        : {};
    let finished = false;
    // Cancelled once the load has ended, so no one-a-second wait leaves its timer behind.
    const over = new AbortController();
    const done = new Promise<void>((resolve) => over.signal.addEventListener("abort", () => resolve(), { once: true }));
    // Every driver stops starting iterations at the load's stop, or once an iteration has failed (D-228); those running
    // are then waited for, at most the grace (PF11).
    const halt = new AbortController();
    const stop = (): void => halt.abort();
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    let failure: { readonly error: unknown } | undefined;
    const fail = (error: unknown): void => {
      failure ??= { error };
      halt.abort();
    };
    let running = 0;
    let idle: (() => void) | undefined;
    /** Runs one iteration, or what records it, counted while it runs: a throw fails the load. */
    const tracked = async <R>(work: () => Promise<R> | R): Promise<R> => {
      running += 1;
      try {
        return await work();
      } catch (error) {
        fail(error);
        throw error;
      } finally {
        running -= 1;
        if (running === 0) idle?.();
      }
    };
    const spans = new Map<string, { startMs: number; endMs?: number }>();
    const spanOf = (plan: Plan): GroupSpan => {
      const planned = plan.startAtMs + plan.warmUpMs;
      const span = spans.get(plan.name);
      const startMs = span?.startMs ?? planned;
      return {
        name: plan.name,
        scenarios: plan.mix.map(({ scenario }) => loadScenarioId(scenario)),
        startMs,
        endMs: span ? (span.endMs ?? Math.max(startMs, clock.now() - loadStart)) : startMs,
      };
    };
    // When the first measured schedule began: what the load's figures are measured from.
    let started: number | undefined;
    const soFar = (): RanLoad => ({
      kind: "ran",
      figures: measurements.figures(),
      wallMs: started === undefined ? 0 : clock.now() - started,
      iterations,
      seed,
      stopped: false,
      groups: plans.map(spanOf),
      clockMs: clock.now() - loadStart,
      ...(live ? { arrivals: { ...live } } : {}),
    });
    let health: GeneratorHealth | undefined;
    let stopListening: () => void = () => undefined;
    let stopHolding: () => void = () => undefined;
    let ticking: Promise<void> = Promise.resolve();
    let watching: Promise<void> = Promise.resolve();
    /** Starts measuring, once: as the first stream's measured schedule begins. */
    const begin = (): void => {
      if (started !== undefined) return;
      options.onPhase?.("load");
      stopListening = measurements.listen(options.dispatcher);
      stopHolding = options.exemplars?.listen(options.dispatcher) ?? stopHolding;
      started = clock.now();
      const { watch } = options;
      // The generator's own health, a window a second (PF25).
      const measured = (options.health ?? (() => new GeneratorHealth()))();
      health = measured;
      // A check on the same beat as the live line reads the same figures: working them out reads every histogram.
      const alongside = watch?.everyMs === HEALTH_WINDOW_MS ? watch : undefined;
      ticking = (async () => {
        while (!finished) {
          // eslint-disable-next-line no-await-in-loop -- one window at a time
          await Promise.race([clock.sleep(HEALTH_WINDOW_MS, over.signal), done]);
          if (finished) return;
          measured.tick();
          // A load that sends its windows away shows and checks nothing here (see onWindow).
          if (options.onWindow) {
            const arrived = live
              ? { arrived: live.arrived - sentArrivals.arrived, dropped: live.dropped - sentArrivals.dropped }
              : undefined;
            const slots = livePaced
              ? { arrived: livePaced.arrived - sentPaced.arrived, dropped: livePaced.dropped - sentPaced.dropped }
              : undefined;
            options.onWindow({
              figures: measurements.drain(),
              iterations: iterations - sent,
              series: series?.drain() ?? [],
              ...(arrived ? { arrivals: arrived } : {}),
              ...(slots ? { paced: slots } : {}),
              inFlight: running,
            });
            sent = iterations;
            if (live) sentArrivals = { ...live };
            if (livePaced) sentPaced = { ...livePaced };
          } else if (series) {
            options.series?.builder?.add(series.drain());
          }
          let figures: RanLoad | undefined;
          const current = (): RanLoad => (figures ??= soFar());
          options.onTick?.(current());
          alongside?.check(current());
        }
        // A throw from a callback halts the load as an iteration's does: the drain and the grace apply (D-228).
      })().catch(fail);
      watching = watch && !alongside
        ? (async () => {
            while (!finished) {
              // eslint-disable-next-line no-await-in-loop -- one check at a time, on a steady beat
              await Promise.race([clock.sleep(watch.everyMs, over.signal), done]);
              if (finished) return;
              watch.check(soFar());
            }
          })().catch(fail)
        : Promise.resolve();
    };
    let warming = false;
    const run = async (plan: Plan): Promise<void> => {
      const weighted = plan.mix.map(({ scenario, weight }) => ({ item: scenario, weight }));
      if (plan.startAtMs > 0) await waitUntil(clock, loadStart + plan.startAtMs, halt.signal);
      // The warm-up: the model's first stretch, untimed and unmeasured. It picks from its own sequence, so the measured
      // load picks the same scenarios for a seed however many warm-up iterations ran.
      if (plan.warmUpMs > 0) {
        if (!warming && started === undefined) {
          warming = true;
          options.onPhase?.("warm-up");
        }
        const warmUp = {
          clock,
          pick: createPicker(weighted, plan.seed),
          signal: halt.signal,
          iterate: (scenario: LoadScenario, vu: number) =>
            tracked(() => load.iterate(scenario, { vu, group: plan.name, timed: false })),
          onIteration: () => undefined,
        };
        const model = warmUpModel(plan.model, plan.warmUpMs);
        if (model.kind === "closed") await runClosed({ ...warmUp, ...model });
        else await runOpen({ ...warmUp, ...model });
        // The measured schedule begins when the warm-up's time is up, not when its last iteration happens to end: for a
        // load with one model as for each group.
        await waitUntil(clock, loadStart + plan.startAtMs + plan.warmUpMs, halt.signal);
      }
      // A load stopped before its measured schedule begins measures nothing.
      const skipped = halt.signal.aborted;
      if (!skipped) begin();
      if (!skipped) spans.set(plan.name, { startMs: clock.now() - loadStart });
      // The models whose arrivals count (PF8): an open one, and a paced closed one with a duration (its slots).
      const counts =
        plan.model.kind === "open" || (plan.model.pacingMs !== undefined && plan.model.durationMs !== undefined);
      // A model that counts has counts, though none arrived: 0 of 0.
      if (counts) {
        live ??= { arrived: 0, dropped: 0 };
        if (plan.model.kind === "closed") livePaced ??= { arrived: 0, dropped: 0 };
      }
      const driver = {
        clock,
        signal: halt.signal,
        pick: createPicker(weighted, plan.seed),
        iterate: (scenario: LoadScenario, vu: number, due: number) => {
          const period = periodOf(due);
          series?.started(plan.name);
          if (counts) arrive(false, plan.model.kind === "closed");
          return tracked(() =>
            load.iterate(scenario, { vu, group: plan.name, timed: true, ...(period !== undefined ? { period } : {}) })
          );
        },
        onIteration: (completed: Parameters<LoadMeasurements["recordIteration"]>[0]) => {
          try {
            iterations += 1;
            const errorGroup = measurements.recordIteration(completed);
            // The iteration has just ended, so now less its latency is when it was due, on the load's clock.
            const ended = clock.now() - loadStart;
            options.exemplars?.record(completed, {
              group: plan.name,
              intendedMs: ended - completed.latencyMs,
              startMs: ended - completed.serviceMs,
              ...(errorGroup !== undefined ? { errorGroup } : {}),
            });
          } catch (error) {
            fail(error);
            throw error;
          }
        },
      };
      const onDrop = (due: number): void => {
        measurements.recordDrop(periodOf(due));
        series?.dropped(plan.name, due - loadStart);
        if (counts) arrive(true, plan.model.kind === "closed");
      };
      if (plan.model.kind === "closed") {
        await runClosed({ ...driver, ...plan.model, ...ceilingOf(plan.model), onDrop });
      } else {
        // The driver lasts its stages, though its last arrival is done early: a rate is over the whole of them.
        await runOpen({ ...driver, ...plan.model, onDrop });
      }
      const span = spans.get(plan.name);
      if (span) span.endMs = clock.now() - loadStart;
    };
    let abandoned = 0;
    try {
      // A driver that throws at once (a closed model's users) leaves the others' iterations running: they are waited for.
      const ended = Promise.all(plans.map(run)).then(() => undefined, fail);
      const quiet = async (): Promise<void> => {
        await ended;
        if (running > 0) await new Promise<void>((resolve) => (idle = resolve));
      };
      // The load waits for those running at most the grace: from the stop, the first failure, or the schedule's
      // planned end, whichever comes first (D-228). Nothing in a load waits without a bound.
      const graceOver = new Promise<void>((resolve) => {
        let armed = false;
        const arm = (): void => {
          if (armed) return;
          armed = true;
          void clock.sleep(graceMs, over.signal).then(resolve);
        };
        if (halt.signal.aborted) arm();
        else halt.signal.addEventListener("abort", arm, { once: true });
        const end = plannedEnd(plans, loadStart, options.limitMs);
        if (end !== undefined) void waitUntil(clock, end, over.signal).then(() => (over.signal.aborted ? undefined : arm()));
      });
      await Promise.race([quiet(), graceOver]);
      abandoned = running;
      // A share with no group has nothing to run, and still measures (nothing) like any other.
      if (!halt.signal.aborted) begin();
    } finally {
      // However the wait ended (the grace ran out, a stop, a failure, or every driver is done), no driver starts another
      // iteration: one the grace abandoned may still end and leave its driver free to go on.
      halt.abort();
      signal?.removeEventListener("abort", stop);
      finished = true;
      over.abort();
      try {
        await watching;
        await ticking;
      } finally {
        health?.stop();
        stopListening();
        stopHolding();
      }
    }
    if (failure) throw new LoadFailure(failure.error, abandoned, graceMs);
    /** Of counts so far, those not sent with a window: all of them without onWindow, as with the figures. */
    const notSent = (total: OpenModelSummary, sentSoFar: OpenModelSummary): OpenModelSummary => ({
      arrived: total.arrived - sentSoFar.arrived,
      dropped: total.dropped - sentSoFar.dropped,
    });
    // What is left of the series: the second under way, and what the last ticks did not take.
    const unsent = series?.drain(true) ?? [];
    const builder = options.onWindow ? undefined : options.series?.builder;
    builder?.add(unsent);
    return {
      kind: "ran",
      figures: measurements.figures(),
      ...(builder ? { series: builder.figures() } : {}),
      ...(options.onWindow && series ? { seriesSeconds: unsent } : {}),
      wallMs: started === undefined ? 0 : clock.now() - started,
      iterations: iterations - sent,
      ...(live ? { arrivals: notSent(live, sentArrivals) } : {}),
      ...(livePaced ? { paced: notSent(livePaced, sentPaced) } : {}),
      seed,
      stopped: signal?.aborted === true || cutAtLimit,
      ...(cutAtLimit ? { cutAtLimit: true as const } : {}),
      ...(abandoned > 0 ? { abandoned } : {}),
      ...(health ? { generator: health.summary() } : {}),
      groups: plans.map(spanOf),
      ...(options.exemplars && !options.onWindow ? { exemplars: options.exemplars.candidates() } : {}),
    };
  };
  let outcome: LoadOutcome;
  try {
    outcome = await loaded();
    await options.beforeTearDown?.(outcome);
  } catch (error) {
    // The load's own error is the one thrown: what failed in tearing down after it is still said.
    for (const failure of mergeTeardownFailures(await tearDown(options.drive !== undefined))) {
      // Masked as every line of a load is: a fixture's or hook's name, or what it threw, may hold a secret.
      process.emitWarning(redact(`${teardownText(failure, { figuresComplete: false })}\n${failure.error}`));
    }
    throw error;
  }
  const failed = await tearDown(outcome.kind !== "ran" || options.drive !== undefined);
  return failed.length === 0 ? outcome : { ...outcome, teardownFailures: [...(outcome.teardownFailures ?? []), ...failed] };
}
