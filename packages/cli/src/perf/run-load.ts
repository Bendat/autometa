/**
 * One load, from set-up to tear-down, in this process (design performance-mode PF4, PF9): the suites' `beforeAll`
 * hooks, one untimed iteration of each scenario as a smoke gate, the measured load, then the `afterAll` hooks.
 * Nothing here reads config or the command line: the caller hands it the registered scenarios and the model.
 */
import type { EventDispatcher } from "@autometa/events";
import { installConsoleCapture, isConsoleCaptured, releaseConsoleCapture } from "@autometa/executor/internal";
import type { LoadTeardownFailure } from "@autometa/messages";
import { teardownText } from "@autometa/messages/internal";

import { createPicker, runClosed, runOpen, type DriverClock, type OpenModelSummary } from "./driver";
import type { ExemplarRecorder } from "./exemplar-recorder";
import type { ExemplarCandidate } from "./exemplars";
import { GeneratorHealth, type GeneratorSummary } from "./generator-health";
import { groupSeed } from "./groups";
import { loadScenarioId, SMOKE_USER_ID, type LoadRuntime, type LoadScenario } from "./load-runtime";
import { LoadMeasurements, type LoadFigures, type LoadMeasurementsOptions } from "./measurements";
import { periodAt, type PeriodPlan } from "./periods";
import type { Stage } from "./schedule";
import { SeriesRecorder, type SeriesBuilder, type SeriesFigures, type SeriesPlan, type SeriesSecond } from "./series";
import { mergeTeardownFailures, teardownFailureOf } from "./teardown";

export type LoadModel =
  | { readonly kind: "closed"; readonly vus: number; readonly iterations?: number; readonly durationMs?: number; readonly pacingMs?: number }
  | { readonly kind: "open"; readonly stages: readonly Stage[]; readonly maxVus: number; readonly maxQueued?: number };

/** A group of a load (PF45), as this process runs it: its own model, start, warm-up and scenarios. */
export interface RunGroup {
  readonly name: string;
  readonly model: LoadModel;
  /** When it starts, on the load's clock. */
  readonly startAtMs: number;
  /** How long it runs its model unmeasured from its start; its measured schedule begins after it. */
  readonly warmUpMs: number;
  /** A worker's stagger of this group (PF49), added to its start. */
  readonly offsetMs?: number;
  readonly mix: ReadonlyArray<{ readonly scenario: LoadScenario; readonly weight: number }>;
}

/** When a group was measured, on the load's clock, and its scenarios by identity. */
export interface GroupSpan {
  readonly name: string;
  readonly scenarios: readonly string[];
  readonly startMs: number;
  /** When its last iteration ended; `startMs` for a group the load was stopped before. */
  readonly endMs: number;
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
   * The load's groups (PF45), instead of `model`, `warmUpMs` and `offsetMs`: each runs side by side with the others,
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
  /** Called every `everyMs` while the load runs, with the figures so far: how a threshold stops a load that fails it. */
  readonly watch?: { readonly everyMs: number; readonly check: (soFar: RanLoad) => void };
  /** Called once a second during the measured load with the figures so far: the live line (PF31). */
  readonly onTick?: (soFar: RanLoad) => void;
  /**
   * Whether the smoke gate runs. Default: `true`. A worker process's share of a load runs without it (PF38): the main
   * process has run the gate once, for the whole load.
   */
  readonly smoke?: boolean;
  /** How long after the set-up the model starts, in ms: a worker's share starts staggered so arrivals interleave. */
  readonly offsetMs?: number;
  /**
   * Called once a second during the measured load with what was measured since the last call, which is then forgotten
   * here: how a worker sends its figures to the main process (PF26). With it, the outcome's figures and iterations are
   * only those after the last call, and `onTick` and `watch` see only the current second's.
   */
  readonly onWindow?: (window: {
    readonly figures: LoadFigures;
    readonly iterations: number;
    readonly series: readonly SeriesSecond[];
    /** The arrivals and drops since the last call, of the models that count them (PF8): absent when none do. */
    readonly arrivals?: OpenModelSummary;
    /** Of those, the paced closed models' slots: absent when the load has had none. */
    readonly paced?: OpenModelSummary;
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

/** A load that ran, as the summary and the thresholds read it. */
export type RanLoad = Extract<LoadOutcome, { kind: "ran" }>;

/** A scenario whose warm-up iteration failed: the load did not start. */
export interface SmokeFailure {
  readonly scenario: string;
  readonly error: unknown;
}

export type LoadOutcome =
  | {
      readonly kind: "smoke-failed";
      readonly failures: readonly SmokeFailure[];
      readonly teardownFailures?: readonly LoadTeardownFailure[];
    }
  | {
      readonly kind: "ran";
      readonly figures: LoadFigures;
      readonly wallMs: number;
      readonly iterations: number;
      /** The iterations that were due on a schedule, and how many never ran: an open model's and a paced closed one's. */
      readonly arrivals?: OpenModelSummary;
      /** Of `arrivals`, the paced closed models' slots. */
      readonly paced?: OpenModelSummary;
      readonly seed: number;
      /** The load was stopped before it ran its course (its signal was cancelled). */
      readonly stopped: boolean;
      /** What the generator measured of itself over the load (PF25). */
      readonly generator?: GeneratorSummary;
      /** When each group was measured; a load with one model is one group, named `default`. */
      readonly groups: readonly GroupSpan[];
      /** The load over time, once it has run: absent when none was asked for. */
      readonly series?: SeriesFigures;
      /** With `onWindow`: the seconds of the series not yet handed to it. */
      readonly seriesSeconds?: readonly SeriesSecond[];
      /** How far the load's clock has got, on the figures of a load still running: whether a period is open. */
      readonly clockMs?: number;
      /** The duration ceiling kept iterations from starting: the load was stopped there (PF36). */
      readonly cutAtLimit?: true;
      /** The iterations kept in full, for the summary to choose from (PF22). */
      readonly exemplars?: readonly ExemplarCandidate[];
      /** The tear-downs that failed, one by one or already added up by a worker. Absent when every one passed. */
      readonly teardownFailures?: readonly LoadTeardownFailure[];
    };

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

/** Waits until the clock reads `at`, or the load is stopped. */
async function waitUntil(clock: DriverClock, at: number, signal: AbortSignal | undefined): Promise<void> {
  while (!signal?.aborted && clock.now() < at) {
    // eslint-disable-next-line no-await-in-loop -- one slice at a time, so a stop is seen
    await clock.sleep(Math.min(WAIT_SLICE_MS, at - clock.now()), signal);
  }
}

/** What one stream of the load runs: a group, or the whole of a load with one model. */
interface Plan {
  readonly name: string;
  readonly model: LoadModel;
  readonly startAtMs: number;
  readonly warmUpMs: number;
  readonly offsetMs: number;
  readonly seed: number;
  readonly mix: RunGroup["mix"];
}

/** The first `ms` of a model: a closed one's users for that long, an open one's stages cut there. */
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
  const { load, signal } = options;
  const clock = options.clock ?? realClock;
  const seed = options.seed ?? DEFAULT_SEED;
  const grouped = options.groups !== undefined;
  const mix = options.mix ?? options.groups?.flatMap((group) => group.mix) ?? load.scenarios().map((scenario) => ({ scenario, weight: 1 }));
  if (mix.length === 0 && !grouped) {
    throw new RangeError("No scenario is in the load");
  }
  let plans: Plan[];
  if (options.groups) {
    plans = options.groups.map((group) => ({ ...group, offsetMs: group.offsetMs ?? 0, seed: groupSeed(seed, group.name) }));
  } else if (options.model) {
    const whole = { name: DEFAULT_GROUP, model: options.model, mix, seed, startAtMs: 0 };
    plans = [{ ...whole, warmUpMs: options.warmUpMs ?? 0, offsetMs: options.offsetMs ?? 0 }];
  } else {
    throw new RangeError("A load needs a model or groups");
  }
  // With workers, this process ran the smoke pass and no more of the load, so nothing here is one of the load's own.
  // Whether set-up began: what was never set up is not torn down.
  let setUpBegun = false;
  const tearDown = async (smokePassOnly: boolean): Promise<LoadTeardownFailure[]> => {
    options.onPhase?.("tear-down");
    if (!setUpBegun) return [];
    return (await load.tearDown()).map((failure) =>
      teardownFailureOf(failure, smokePassOnly || (options.smoke !== false && failure.virtualUser === SMOKE_USER_ID))
    );
  };
  const loaded = async (): Promise<LoadOutcome> => {
    // A load stopped before it starts sets nothing up, so it runs no smoke pass and starts no worker either.
    const cancelled: boolean = signal?.aborted === true;
    // Inside what is torn down: a set-up hook that throws still has what was set up before it ended.
    if (!cancelled) {
      options.onPhase?.("set-up");
      setUpBegun = true;
      await load.setUp();
    }
    if (!cancelled && options.smoke !== false) {
      options.onPhase?.("smoke");
      // The smoke gate: each scenario once, untimed. One that fails here would fail every iteration.
      const failures = await onTheTerminal(async () => {
        const failed: SmokeFailure[] = [];
        for (const { scenario } of mix) {
          // eslint-disable-next-line no-await-in-loop -- one at a time, before any load
          const result = await load.iterate(scenario, { vu: 0, timed: false });
          if ("error" in result) failed.push({ scenario: scenario.fullName, error: result.error });
        }
        return failed;
      });
      if (failures.length > 0) {
        return { kind: "smoke-failed", failures };
      }
    }
    if (!cancelled && options.drive) {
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
    let arrivals: OpenModelSummary | undefined;
    let paced: OpenModelSummary | undefined;
    // The arrivals and drops so far, as they happen, for a `dropped` bound's stopOnFail (PF28): `arrivals` is known only
    // once each model has ended. What has gone to onWindow already is `sentArrivals`.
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
      })();
      watching = watch && !alongside
        ? (async () => {
            while (!finished) {
              // eslint-disable-next-line no-await-in-loop -- one check at a time, on a steady beat
              await Promise.race([clock.sleep(watch.everyMs, over.signal), done]);
              if (finished) return;
              watch.check(soFar());
            }
          })()
        : Promise.resolve();
    };
    let warming = false;
    const run = async (plan: Plan): Promise<void> => {
      const weighted = plan.mix.map(({ scenario, weight }) => ({ item: scenario, weight }));
      const startsAt = plan.startAtMs + plan.offsetMs;
      if (startsAt > 0) await waitUntil(clock, loadStart + startsAt, signal);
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
          ...(signal ? { signal } : {}),
          iterate: (scenario: LoadScenario, vu: number) => load.iterate(scenario, { vu, group: plan.name, timed: false }),
          onIteration: () => undefined,
        };
        const model = warmUpModel(plan.model, plan.warmUpMs);
        if (model.kind === "closed") await runClosed({ ...warmUp, ...model });
        else await runOpen({ ...warmUp, ...model });
        // A group's measured schedule begins when its warm-up's time is up, not when its last iteration happens to end.
        if (grouped) await waitUntil(clock, loadStart + startsAt + plan.warmUpMs, signal);
      }
      // A load stopped before its measured schedule begins measures nothing.
      const skipped = signal?.aborted === true;
      if (!skipped) begin();
      if (!skipped) spans.set(plan.name, { startMs: clock.now() - loadStart });
      // The models whose arrivals count (PF8): an open one, and a paced closed one with a duration (its slots).
      const counts =
        plan.model.kind === "open" || (plan.model.pacingMs !== undefined && plan.model.durationMs !== undefined);
      const driver = {
        clock,
        ...(signal ? { signal } : {}),
        pick: createPicker(weighted, plan.seed),
        iterate: (scenario: LoadScenario, vu: number, due: number) => {
          const period = periodOf(due);
          series?.started(plan.name);
          if (counts) arrive(false, plan.model.kind === "closed");
          return load.iterate(scenario, { vu, group: plan.name, timed: true, ...(period !== undefined ? { period } : {}) });
        },
        onIteration: (completed: Parameters<LoadMeasurements["recordIteration"]>[0]) => {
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
        },
      };
      const onDrop = (due: number): void => {
        measurements.recordDrop(periodOf(due));
        series?.dropped(plan.name, due - loadStart);
        if (counts) arrive(true, plan.model.kind === "closed");
      };
      if (plan.model.kind === "closed") {
        const ran = await runClosed({ ...driver, ...plan.model, ...ceilingOf(plan.model), onDrop });
        // Only a paced model with a duration has slots it can leave unrun.
        if (plan.model.pacingMs !== undefined && plan.model.durationMs !== undefined) {
          paced = addArrivals(paced, ran);
          arrivals = addArrivals(arrivals, ran);
        }
      } else {
        arrivals = addArrivals(arrivals, await runOpen({ ...driver, ...plan.model, onDrop }));
      }
      const span = spans.get(plan.name);
      if (span) span.endMs = clock.now() - loadStart;
    };
    try {
      await Promise.all(plans.map(run));
      // A share with no group has nothing to run, and still measures (nothing) like any other.
      if (!signal?.aborted) begin();
    } finally {
      finished = true;
      over.abort();
      await watching;
      await ticking;
      health?.stop();
      stopListening();
      stopHolding();
    }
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
      ...(arrivals ? { arrivals } : {}),
      ...(paced ? { paced } : {}),
      seed,
      stopped: signal?.aborted === true || cutAtLimit,
      ...(cutAtLimit ? { cutAtLimit: true as const } : {}),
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
      process.emitWarning(`${teardownText(failure, { figuresComplete: false })}\n${failure.error}`);
    }
    throw error;
  }
  const failed = await tearDown(outcome.kind === "smoke-failed" || options.drive !== undefined);
  return failed.length === 0 ? outcome : { ...outcome, teardownFailures: [...(outcome.teardownFailures ?? []), ...failed] };
}
