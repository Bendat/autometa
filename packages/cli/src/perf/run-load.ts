/**
 * One load, from set-up to tear-down, in this process (design performance-mode PF4, PF9): the suites' `beforeAll`
 * hooks, one untimed iteration of each scenario as a smoke gate, the measured load, then the `afterAll` hooks.
 * Nothing here reads config or the command line: the caller hands it the registered scenarios and the model.
 */
import type { EventDispatcher } from "@autometa/events";

import { createPicker, runClosed, runOpen, type DriverClock, type OpenModelSummary } from "./driver";
import { GeneratorHealth, type GeneratorSummary } from "./generator-health";
import type { LoadRuntime, LoadScenario } from "./load-runtime";
import { LoadMeasurements, type LoadFigures, type LoadMeasurementsOptions } from "./measurements";
import type { Stage } from "./schedule";

export type LoadModel =
  | { readonly kind: "closed"; readonly vus: number; readonly iterations?: number; readonly durationMs?: number; readonly pacingMs?: number }
  | { readonly kind: "open"; readonly stages: readonly Stage[]; readonly maxVus: number; readonly maxQueued?: number };

/** Where a load has got to: set-up (`BeforeAll`), the smoke pass, the warm-up, the measured load, tear-down. */
export type LoadPhase = "set-up" | "smoke" | "warm-up" | "load" | "tear-down";

export interface RunLoadOptions {
  /** Called as each phase starts: the Messages stream records the set-up, smoke and tear-down, and not the iterations. */
  readonly onPhase?: (phase: LoadPhase) => void;
  readonly load: LoadRuntime;
  /** The scenarios to load and their weights. Default: every registered scenario, weight 1. */
  readonly mix?: ReadonlyArray<{ readonly scenario: LoadScenario; readonly weight: number }>;
  readonly model: LoadModel;
  readonly seed?: number;
  /** How long the model runs unmeasured after the smoke gate, so pools and caches are warm (PF9, `perf.warmUp`). */
  readonly warmUpMs?: number;
  readonly clock?: DriverClock;
  /** The step definitions a step event names (see `stepDefinitionsOf`). */
  readonly definitionOf?: LoadMeasurementsOptions["definitionOf"];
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
  readonly onWindow?: (window: { readonly figures: LoadFigures; readonly iterations: number }) => void;
  /**
   * Runs the warm-up and the measured load somewhere else, after the set-up and smoke gate here, and before the
   * tear-down: worker processes (PF38). What it returns is the load's figures.
   */
  readonly drive?: () => Promise<Omit<RanLoad, "kind" | "seed" | "stopped">>;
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
  | { readonly kind: "smoke-failed"; readonly failures: readonly SmokeFailure[] }
  | {
      readonly kind: "ran";
      readonly figures: LoadFigures;
      readonly wallMs: number;
      readonly iterations: number;
      readonly arrivals?: OpenModelSummary;
      readonly seed: number;
      /** The load was stopped before it ran its course (its signal was cancelled). */
      readonly stopped: boolean;
      /** What the generator measured of itself over the load (PF25). */
      readonly generator?: GeneratorSummary;
    };

const realClock: DriverClock = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms))),
};

/** The seed when none is given: fixed, so two runs of the same suite pick the same sequence (Q-186 item 5). */
export const DEFAULT_SEED = 1;

/** How long one window of the generator's health is. */
const HEALTH_WINDOW_MS = 1000;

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

export async function runLoad(options: RunLoadOptions): Promise<LoadOutcome> {
  const { load } = options;
  const clock = options.clock ?? realClock;
  const seed = options.seed ?? DEFAULT_SEED;
  const mix = options.mix ?? load.scenarios().map((scenario) => ({ scenario, weight: 1 }));
  if (mix.length === 0) {
    throw new RangeError("No scenario is in the load");
  }
  options.onPhase?.("set-up");
  await load.setUp();
  try {
    if (options.smoke !== false) {
      options.onPhase?.("smoke");
      // The smoke gate: each scenario once, untimed. One that fails here would fail every iteration.
      const failures: SmokeFailure[] = [];
      for (const { scenario } of mix) {
        // eslint-disable-next-line no-await-in-loop -- one at a time, before any load
        const result = await load.iterate(scenario, { vu: 0, timed: false });
        if ("error" in result) failures.push({ scenario: scenario.fullName, error: result.error });
      }
      if (failures.length > 0) {
        return { kind: "smoke-failed", failures };
      }
    }
    if (options.drive) {
      options.onPhase?.("load");
      const driven = await options.drive();
      return { kind: "ran", ...driven, seed, stopped: options.signal?.aborted === true };
    }
    if (options.offsetMs !== undefined && options.offsetMs > 0) {
      await clock.sleep(options.offsetMs);
    }

    const weighted = mix.map(({ scenario, weight }) => ({ item: scenario, weight }));
    // The warm-up: the model's first stretch, untimed and unmeasured. It picks from its own sequence, so the measured
    // load picks the same scenarios for a seed however many warm-up iterations ran.
    if (options.warmUpMs !== undefined && options.warmUpMs > 0) {
      options.onPhase?.("warm-up");
      const warmUp = {
        clock,
        pick: createPicker(weighted, seed),
        ...(options.signal ? { signal: options.signal } : {}),
        iterate: (scenario: LoadScenario, vu: number) => load.iterate(scenario, { vu, timed: false }),
        onIteration: () => undefined,
      };
      const model = warmUpModel(options.model, options.warmUpMs);
      if (model.kind === "closed") await runClosed({ ...warmUp, ...model });
      else await runOpen({ ...warmUp, ...model });
    }

    const measurements = new LoadMeasurements(options.definitionOf ? { definitionOf: options.definitionOf } : {});
    options.onPhase?.("load");
    const stop = measurements.listen(options.dispatcher);
    const pick = createPicker(weighted, seed);
    let iterations = 0;
    // What has gone to onWindow already.
    let sent = 0;
    const driver = {
      clock,
      ...(options.signal ? { signal: options.signal } : {}),
      pick,
      iterate: (scenario: LoadScenario, vu: number) => load.iterate(scenario, { vu, timed: true }),
      onIteration: (done: Parameters<LoadMeasurements["recordIteration"]>[0]) => {
        iterations += 1;
        measurements.recordIteration(done);
      },
    };
    const started = clock.now();
    let arrivals: OpenModelSummary | undefined;
    let finished = false;
    let wake: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      wake = resolve;
    });
    const { watch } = options;
    // The generator's own health, a window a second (PF25).
    const health = (options.health ?? (() => new GeneratorHealth()))();
    const ticking = (async () => {
      while (!finished) {
        // eslint-disable-next-line no-await-in-loop -- one window at a time
        await Promise.race([clock.sleep(HEALTH_WINDOW_MS), done]);
        if (finished) return;
        health.tick();
        if (options.onWindow) {
          options.onWindow({ figures: measurements.drain(), iterations: iterations - sent });
          sent = iterations;
        }
        options.onTick?.({ kind: "ran", figures: measurements.figures(), wallMs: clock.now() - started, iterations, seed, stopped: false });
      }
    })();
    const watching = watch
      ? (async () => {
          while (!finished) {
            // eslint-disable-next-line no-await-in-loop -- one check at a time, on a steady beat
            await Promise.race([clock.sleep(watch.everyMs), done]);
            if (finished) return;
            watch.check({ kind: "ran", figures: measurements.figures(), wallMs: clock.now() - started, iterations, seed, stopped: false });
          }
        })()
      : Promise.resolve();
    try {
      if (options.model.kind === "closed") {
        await runClosed({ ...driver, ...options.model });
      } else {
        arrivals = await runOpen({ ...driver, ...options.model });
      }
    } finally {
      finished = true;
      wake();
      await watching;
      await ticking;
      health.stop();
      stop();
    }
    return {
      kind: "ran",
      figures: measurements.figures(),
      wallMs: clock.now() - started,
      iterations: iterations - sent,
      ...(arrivals ? { arrivals } : {}),
      seed,
      stopped: options.signal?.aborted === true,
      generator: health.summary(),
    };
  } finally {
    options.onPhase?.("tear-down");
    await load.tearDown();
  }
}
