/**
 * The load driver (design performance-mode PF5-PF8): runs iterations as a closed model (virtual users, each one after
 * another) or an open model (arrivals at a rate, on as many virtual users as are free). Every iteration is timed from
 * when it was due, so a slow target shows as latency and never as fewer, quieter samples (no coordinated omission).
 *
 * The driver knows nothing of scenarios or the executor: `pick` chooses what to run and `iterate` runs it.
 */
import { arrivalOffsets, type ArrivalShare, type Stage } from "./schedule";

/** Where the driver reads the time and waits. Real code passes `performance.now` and `setTimeout`; tests a fake. */
export interface DriverClock {
  now(): number;
  /** Resolves after `ms`, or as soon as `signal` is cancelled. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/** One iteration, done: when it was due, started and ended (ms from the load's start), and what `iterate` returned. */
export interface CompletedIteration<T, R = unknown> {
  readonly item: T;
  readonly vu: number;
  readonly dueAt: number;
  readonly startedAt: number;
  readonly endedAt: number;
  /** From when it was due to its end: what a user would have waited. */
  readonly latencyMs: number;
  /** From its start to its end. */
  readonly serviceMs: number;
  /** It started more than a millisecond after it was due. */
  readonly late: boolean;
  readonly result: R;
}

interface DriverOptions<T, R> {
  readonly clock: DriverClock;
  /** Chooses the next thing to run. */
  readonly pick: () => T;
  /**
   * Runs one iteration. It should not throw: an iteration's failure is part of its result. `due` is when it was due,
   * as a time of the driver's clock, however late it starts.
   */
  readonly iterate: (item: T, vu: number, due: number) => Promise<R> | R;
  readonly onIteration: (iteration: CompletedIteration<T, Awaited<R>>) => void;
  /** Once the signal is cancelled, no iteration starts (a stop, a refused target, Ctrl-C); those running end as they would. */
  readonly signal?: AbortSignal;
}

export interface ClosedModelOptions<T, R> extends DriverOptions<T, R> {
  readonly vus: number;
  /** Iterations per virtual user. With `durationMs`, whichever ends first. */
  readonly iterations?: number;
  /**
   * No slot due at or after this many ms is run, and no unpaced iteration starts after it. A paced user behind its
   * schedule starts none once it is past, and the slots due before it that it never ran are dropped.
   */
  readonly durationMs?: number;
  /** A virtual user's iteration n is due at `n × pacingMs`. Without it, an iteration is due when the one before ends. */
  readonly pacingMs?: number;
  /**
   * A ceiling, as a time of the driver's clock: no iteration starts at or after it, and no virtual user waits for a
   * slot that would. For a model with no length of its own.
   */
  readonly until?: number;
  /** Called when `until` kept an iteration from starting. */
  readonly onCut?: () => void;
  /** Called for each due slot dropped, with when it was due, as a time of the driver's clock. */
  readonly onDrop?: (due: number) => void;
}

export interface OpenModelOptions<T, R> extends DriverOptions<T, R> {
  readonly stages: readonly Stage[];
  /** This driver's turn of the arrivals, when the load is shared between workers. Default: all of them. */
  readonly share?: ArrivalShare;
  readonly maxVus: number;
  /** How many arrivals may wait for a free virtual user before one is dropped. Default: `maxVus`. */
  readonly maxQueued?: number;
  /** Called for each arrival dropped, with when it was due, as a time of the driver's clock. */
  readonly onDrop?: (due: number) => void;
}

/**
 * How many iterations were due (an open model's arrivals, a closed one's slots), and how many of them were dropped. Those
 * a stop kept from starting are in neither.
 */
export interface OpenModelSummary {
  readonly arrived: number;
  readonly dropped: number;
}

const LATE_MS = 1;

async function timed<T, R>(
  options: DriverOptions<T, R>,
  origin: number,
  item: T,
  vu: number,
  dueAt: number
): Promise<void> {
  const startedAt = options.clock.now() - origin;
  const result = await options.iterate(item, vu, origin + dueAt);
  const endedAt = options.clock.now() - origin;
  options.onIteration({
    item,
    vu,
    dueAt,
    startedAt,
    endedAt,
    latencyMs: endedAt - dueAt,
    serviceMs: endedAt - startedAt,
    late: startedAt - dueAt > LATE_MS,
    result,
  });
}

const checkCount = (name: string, value: number | undefined): void => {
  if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
    throw new RangeError(`${name} is a whole number, 1 or more; got ${String(value)}`);
  }
};

export async function runClosed<T, R>(options: ClosedModelOptions<T, R>): Promise<OpenModelSummary> {
  checkCount("vus", options.vus);
  checkCount("iterations", options.iterations);
  if (options.iterations === undefined && options.durationMs === undefined) {
    throw new RangeError("A closed model needs iterations, a duration, or both");
  }
  const { clock } = options;
  const origin = clock.now();
  const elapsed = () => clock.now() - origin;
  let arrived = 0;
  let dropped = 0;
  /** The slots from `first` on that are due before the duration ends: a user that stops there never runs them. */
  const drop = (first: number): void => {
    const { pacingMs, durationMs, iterations = Infinity } = options;
    if (pacingMs === undefined || durationMs === undefined) return;
    for (let n = first; n < iterations && n * pacingMs < durationMs; n += 1) {
      arrived += 1;
      dropped += 1;
      options.onDrop?.(origin + n * pacingMs);
    }
  };
  const user = async (vu: number): Promise<void> => {
    for (let n = 0; options.iterations === undefined || n < options.iterations; n += 1) {
      const paced = options.pacingMs === undefined ? undefined : n * options.pacingMs;
      // The ceiling is looked at before a paced wait, so none outlasts it.
      if (options.until !== undefined && !options.signal?.aborted && Math.max(clock.now(), origin + (paced ?? 0)) >= options.until) {
        options.onCut?.();
        return;
      }
      // A slot at or after the duration is never run, so it is not waited for: the user waits out the duration only.
      if (paced !== undefined && options.durationMs !== undefined && paced >= options.durationMs) {
        const left = options.durationMs - elapsed();
        // eslint-disable-next-line no-await-in-loop -- the user's last wait, to the end of the duration
        if (left > 0) await clock.sleep(left, options.signal);
        return;
      }
      const waits = paced !== undefined && paced > elapsed();
      if (waits) {
        // eslint-disable-next-line no-await-in-loop -- a VU waits for its next slot
        await clock.sleep(paced - elapsed(), options.signal);
      }
      if (options.signal?.aborted) {
        return;
      }
      // And again after it: a timer can wake past the ceiling, which no iteration starts after.
      if (waits && options.until !== undefined && clock.now() >= options.until) {
        options.onCut?.();
        return;
      }
      // A user that waited for its slot runs it if it was due in time, however late its timer woke it.
      if (options.durationMs !== undefined && (waits ? paced : elapsed()) >= options.durationMs) {
        drop(n);
        return;
      }
      arrived += 1;
      // eslint-disable-next-line no-await-in-loop -- a VU's iterations run one after another
      await timed(options, origin, options.pick(), vu, paced ?? elapsed());
    }
  };
  await Promise.all(Array.from({ length: options.vus }, (_, index) => user(index + 1)));
  return { arrived, dropped };
}

export async function runOpen<T, R>(options: OpenModelOptions<T, R>): Promise<OpenModelSummary> {
  checkCount("maxVus", options.maxVus);
  const { clock } = options;
  const maxQueued = options.maxQueued ?? options.maxVus;
  const origin = clock.now();
  const free = Array.from({ length: options.maxVus }, (_, index) => options.maxVus - index);
  const queue: Array<(vu: number) => void> = [];
  let arrived = 0;
  let dropped = 0;

  const release = (vu: number): void => {
    const next = queue.shift();
    if (next) next(vu);
    else free.push(vu);
  };
  // What is still to end is counted, not kept, so what is held does not grow with the arrivals.
  let inFlight = 0;
  let scheduled = false;
  let end: () => void = () => undefined;
  const drained = new Promise<void>((resolve) => {
    end = resolve;
  });
  const settle = (): void => {
    inFlight -= 1;
    if (scheduled && inFlight === 0) end();
  };
  // Arrivals end at a stop, or once an iteration has failed: those running end as they would, and the first failure is
  // thrown once they have.
  const halt = new AbortController();
  const stop = (): void => halt.abort();
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted) stop();
  let failure: { readonly error: unknown } | undefined;
  const fail = (error: unknown): void => {
    failure ??= { error };
    halt.abort();
  };

  for (const dueAt of arrivalOffsets(options.stages, options.share)) {
    const wait = dueAt - (clock.now() - origin);
    if (wait > 0) {
      // eslint-disable-next-line no-await-in-loop -- arrivals keep to their schedule
      await clock.sleep(wait, halt.signal);
    }
    if (halt.signal.aborted) {
      break;
    }
    arrived += 1;
    const vu = free.pop();
    if (vu === undefined && queue.length >= maxQueued) {
      dropped += 1;
      options.onDrop?.(origin + dueAt);
      continue;
    }
    const item = options.pick();
    const assigned = vu !== undefined ? Promise.resolve(vu) : new Promise<number>((resolve) => queue.push(resolve));
    inFlight += 1;
    assigned
      .then(async (taken) => {
        try {
          // One that was waiting for a user when the load stopped, or an iteration failed, never starts. It is not
          // counted, as an arrival due after the stop is not: the generator did not drop it.
          if (halt.signal.aborted) {
            arrived -= 1;
            return;
          }
          await timed(options, origin, item, taken, dueAt);
        } catch (error) {
          // Before its user is released: one waiting for it must see the failure.
          fail(error);
        } finally {
          release(taken);
        }
      })
      .finally(settle);
  }
  scheduled = true;
  if (inFlight === 0) end();
  // The load lasts its stages, however soon its last arrival ends: what is measured over it is over that time.
  const left = origin + totalMs(options.stages) - clock.now();
  const lasted = left > 0 && !halt.signal.aborted ? clock.sleep(left, halt.signal) : Promise.resolve();
  try {
    await Promise.all([drained, lasted]);
  } finally {
    options.signal?.removeEventListener("abort", stop);
  }
  if (failure) throw failure.error;
  return { arrived, dropped };
}

/** How long a schedule lasts: every driver's share of it lasts as long as the whole. */
const totalMs = (stages: readonly Stage[]): number => stages.reduce((sum, stage) => sum + stage.durationMs, 0);

/** One choice of a weighted mix. */
export interface Weighted<T> {
  readonly item: T;
  readonly weight: number;
}

/**
 * A weighted pick from `mix`, from a seeded generator (a linear congruential one), so the same seed picks the same
 * sequence and two runs load the same mix.
 */
export function createPicker<T>(mix: readonly Weighted<T>[], seed: number): () => T {
  if (mix.length === 0) {
    throw new RangeError("A load needs at least one scenario to pick from");
  }
  for (const { weight } of mix) {
    if (!Number.isFinite(weight) || weight <= 0) {
      throw new RangeError(`A weight is a positive number; got ${String(weight)}`);
    }
  }
  const total = mix.reduce((sum, { weight }) => sum + weight, 0);
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    let remaining = (state / 2 ** 32) * total;
    for (const { item, weight } of mix) {
      remaining -= weight;
      if (remaining < 0) return item;
    }
    return (mix[mix.length - 1] as Weighted<T>).item;
  };
}
