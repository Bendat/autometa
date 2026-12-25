/**
 * When work is due in a load (design performance-mode PF5-PF7). Pure: offsets are milliseconds from the start of
 * the measured load, so a driver times each iteration from when it was due, not from when it began (no coordinated
 * omission), and tests need no clock.
 */

/** A stretch of a load: a rate (arrivals a second) or a number of virtual users, moving linearly from `from` to `to`. */
export interface Stage {
  readonly durationMs: number;
  readonly from: number;
  readonly to: number;
}

/** How many arrivals a stage holds at its start offset `t` ms into it: the integral of its rate. */
const arrivalsWithin = (stage: Stage, t: number): number => {
  const seconds = t / 1000;
  const slope = (stage.to - stage.from) / (stage.durationMs / 1000);
  return stage.from * seconds + (slope * seconds * seconds) / 2;
};

/**
 * The time into a stage at which `n` arrivals have been due: the inverse of {@link arrivalsWithin}, so the solution
 * of `from·s + slope·s²/2 = n` for `s` in seconds.
 */
const timeOfArrival = (stage: Stage, n: number): number => {
  const slope = (stage.to - stage.from) / (stage.durationMs / 1000);
  if (Math.abs(slope) < 1e-12) {
    return (n / stage.from) * 1000;
  }
  const discriminant = stage.from * stage.from + 2 * slope * n;
  return ((-stage.from + Math.sqrt(Math.max(0, discriminant))) / slope) * 1000;
};

/** Arrivals `index`, `index + of`, `index + 2 × of` and so on of a schedule, counted from 0: one worker's turn of `of`. */
export interface ArrivalShare {
  readonly of: number;
  readonly index: number;
}

/**
 * The offsets, in order, at which an open model's iterations are due over `stages`: all of them, or a worker's turn of
 * them when the load is shared (`share`).
 */
export function* arrivalOffsets(stages: readonly Stage[], share?: ArrivalShare): Generator<number> {
  let n = 0;
  for (const offset of everyArrival(stages)) {
    if (share === undefined || n % share.of === share.index) yield offset;
    n += 1;
  }
}

function* everyArrival(stages: readonly Stage[]): Generator<number> {
  let stageStart = 0;
  // Arrivals are numbered across the whole load; the k-th is due when the integral of the rate reaches k.
  let due = 0;
  let before = 0;
  for (const stage of stages) {
    const within = arrivalsWithin(stage, stage.durationMs);
    while (due < before + within - 1e-9) {
      yield stageStart + timeOfArrival(stage, due - before);
      due += 1;
    }
    before += within;
    stageStart += stage.durationMs;
  }
}

/** How many iterations an open model asks for over `stages`. */
export const totalArrivals = (stages: readonly Stage[]): number => {
  let count = 0;
  for (const _ of arrivalOffsets(stages)) count += 1;
  return count;
};

/** The stage running `t` ms into the load, and how far into it; `undefined` once the load is over. */
const stageAt = (stages: readonly Stage[], t: number): { readonly stage: Stage; readonly into: number } | undefined => {
  let start = 0;
  for (const stage of stages) {
    if (t < start + stage.durationMs) {
      return { stage, into: t - start };
    }
    start += stage.durationMs;
  }
  return undefined;
};

const valueAt = (stages: readonly Stage[], t: number): number => {
  const at = stageAt(stages, t);
  if (!at) return 0;
  return at.stage.from + ((at.stage.to - at.stage.from) * at.into) / at.stage.durationMs;
};

/** The arrival rate (a second) `t` ms into an open model. */
export const rateAt = (stages: readonly Stage[], t: number): number => valueAt(stages, t);

/** How many virtual users a closed model runs `t` ms into it, rounded to whole users. */
export const vusAt = (stages: readonly Stage[], t: number): number => Math.round(valueAt(stages, t));
