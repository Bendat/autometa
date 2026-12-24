/**
 * A load's threshold bounds as figures (design performance-mode PF27-PF29): `"< 300ms"`, `{ below: "5%" }`. The schema
 * checks their shape and unit; this reads them, so `autometa perf` and anything else that judges a load read a bound
 * the one way.
 */
import { parsePerfDuration, perfDurationMs } from "./perf-duration";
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
  readonly stopOnFail: boolean;
  /** How long into the load `stopOnFail` waits before it checks, in ms. */
  readonly delayMs: number;
  /** How long the bound must fail on every check before `stopOnFail` stops the load, in ms. */
  readonly holdMs: number;
}

/** The comparisons a bound may start with, longest first so `<=` is not read as `<`. */
const COMPARISONS = ["<=", ">=", "<", ">", "="] as const;
const BARE_FIGURE = /^\d+(?:\.\d+)?$/;
/** `stopOnFail`'s wait when `delay` is not set. */
export const DEFAULT_STOP_DELAY_MS = 30_000;
/** How long a bound must keep failing when `hold` is not set (D-207). */
export const DEFAULT_STOP_HOLD_MS = 10_000;

/**
 * A bound's comparison, when it has one, and its figure, both trimmed. No regular expression: a bound is config text,
 * and one that backtracks over a long run of spaces would be slow (CodeQL js/polynomial-redos).
 */
const splitBound = (text: string): { readonly comparison?: PerfComparison; readonly figure: string } | undefined => {
  const trimmed = text.trim();
  const comparison = COMPARISONS.find((each) => trimmed.startsWith(each));
  const figure = (comparison === undefined ? trimmed : trimmed.slice(comparison.length)).trim();
  if (figure === "") return undefined;
  return comparison === undefined ? { figure } : { comparison, figure };
};

/** A bound's figure in its metric's unit, or `NaN`. A time with no unit is ms: the figure sits inside a string. */
const figureOf = (metric: string, text: string): number => {
  const kind = perfMetricKind(metric);
  if (kind === "percentage") return Number(text.endsWith("%") ? text.slice(0, -1) : text) / 100;
  if (kind === "time" && !BARE_FIGURE.test(text)) return parsePerfDuration(text) ?? Number.NaN;
  return Number(text);
};

/** Reads one bound of the config. The schema has already checked it, so a bound that does not read throws. */
export function readPerfBound(metric: string, bound: z.output<typeof PerfBoundSchema>): PerfBound {
  const text = typeof bound === "string" ? bound : bound.below;
  const parts = splitBound(text);
  const figure = parts ? figureOf(metric, parts.figure) : Number.NaN;
  if (!parts || Number.isNaN(figure)) {
    throw new RangeError(`"${text}" is not a bound`);
  }
  const comparison = (typeof bound === "string" ? parts.comparison : "<") as PerfComparison;
  const stop = typeof bound === "object" ? bound.stopOnFail : undefined;
  return {
    metric,
    comparison,
    figure,
    text: typeof bound === "string" ? text.trim() : `< ${text.trim()}`,
    stopOnFail: stop !== undefined && stop !== false,
    delayMs: typeof stop === "object" && stop.delay !== undefined ? perfDurationMs(stop.delay) : DEFAULT_STOP_DELAY_MS,
    holdMs: typeof stop === "object" && stop.hold !== undefined ? perfDurationMs(stop.hold) : DEFAULT_STOP_HOLD_MS,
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
