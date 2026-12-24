/**
 * A load's threshold bounds as figures (design performance-mode PF27-PF29): `"< 300ms"`, `{ below: "5%" }`. The schema
 * checks their shape and unit; this reads them, so `autometa perf` and anything else that judges a load read a bound
 * the one way.
 */
import { perfMetricKind, type PerfBoundSchema } from "./schema";
import type { z } from "zod";

/** How a measured figure is compared with the bound's. */
export type PerfComparison = "<" | "<=" | ">" | ">=" | "=";

/** A bound, read: the figure in the metric's own unit (ms for a time, a fraction for a percentage, else a number). */
export interface PerfBound {
  readonly metric: string;
  readonly comparison: PerfComparison;
  readonly figure: number;
  /** The bound as written, for messages. */
  readonly text: string;
  /** Stop the load once it has failed for a whole window. */
  readonly abortOnFail: boolean;
  /** How long into the load `abortOnFail` waits, in ms. */
  readonly delayMs: number;
}

const BOUND = /^\s*(<=|>=|<|>|=)?\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|%)?\s*$/;
const MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
/** `abortOnFail`'s wait when `delay` is not set. */
export const DEFAULT_ABORT_DELAY_MS = 30_000;

const durationMs = (value: number | string): number => {
  if (typeof value === "number") return value;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)\s*$/.exec(value);
  return match ? Number(match[1]) * MS[match[2] as keyof typeof MS] : Number.NaN;
};

/** Reads one bound of the config. The schema has already checked it, so a bound that does not read throws. */
export function readPerfBound(metric: string, bound: z.output<typeof PerfBoundSchema>): PerfBound {
  const text = typeof bound === "string" ? bound : bound.below;
  const match = BOUND.exec(text);
  if (!match) {
    throw new RangeError(`"${text}" is not a bound`);
  }
  const comparison = (typeof bound === "string" ? match[1] : "<") as PerfComparison;
  const value = Number(match[2]);
  const unit = match[3];
  const kind = perfMetricKind(metric);
  const figure = kind === "percentage" ? value / 100 : kind === "time" ? value * (unit !== undefined && unit !== "%" ? MS[unit as keyof typeof MS] : 1) : value;
  return {
    metric,
    comparison,
    figure,
    text: typeof bound === "string" ? text.trim() : `< ${text.trim()}`,
    abortOnFail: typeof bound === "object" && bound.abortOnFail === true,
    delayMs: typeof bound === "object" && bound.delay !== undefined ? durationMs(bound.delay) : DEFAULT_ABORT_DELAY_MS,
  };
}

/** Whether `measured` keeps within `bound`. */
export const keepsWithin = (bound: PerfBound, measured: number): boolean => {
  switch (bound.comparison) {
    case "<":
      return measured < bound.figure;
    case "<=":
      return measured <= bound.figure;
    case ">":
      return measured > bound.figure;
    case ">=":
      return measured >= bound.figure;
    case "=":
      return measured === bound.figure;
  }
};
