/**
 * A load's periods (design performance-mode PF53-PF56, D-220): named windows on the load's clock, which starts after the
 * smoke gate, before any warm-up. An iteration belongs to the period the time it was due falls in, and each period keeps
 * figures of its own. This reads them from `perf.periods`, refuses the ones a load cannot mean, and says them.
 */
import { readPerfPeriods, type PerfConfig, type PerfPeriod } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";

import { formatClock, formatDuration } from "./model";

/** Periods overlap, run backwards, name two baselines or pass the load's end. Exit code 2. */
export const AM3611 = "AM3611";

/** A period: from `fromMs` up to, and not including, `toMs`. */
export type LoadPeriod = PerfPeriod;

/** What a load keeps by period: the periods, and the steps and operations a threshold names. */
export interface PeriodPlan {
  readonly periods: readonly LoadPeriod[];
  /** Step definitions by expression. */
  readonly steps: ReadonlySet<string>;
  /** Operations by key. */
  readonly operations: ReadonlySet<string>;
}

const refused = (message: string): DiagnosticError => new DiagnosticError(AM3611, message, { exitCode: 2 });

const windowOf = (period: LoadPeriod): string => `${formatClock(period.fromMs)}-${formatClock(period.toMs)}`;

/**
 * `perf.periods` as the load keeps them, in the order config declares them, or a refusal (AM3611). `plannedEndMs` is
 * when the load's schedules are due to end, on its clock, when every one of them says.
 */
export function resolveLoadPeriods(declared: PerfConfig["periods"], plannedEndMs?: number): LoadPeriod[] {
  const periods = readPerfPeriods(declared);
  for (const period of periods) {
    const { name, fromMs, toMs } = period;
    const uneven = [fromMs, toMs].find((ms) => ms % 1000 !== 0);
    if (uneven !== undefined) {
      throw refused(
        `perf.periods "${name}" has a time that is not a whole second (${uneven}ms): a period opens and closes on a second.`
      );
    }
    if (fromMs >= toMs) {
      throw refused(`perf.periods "${name}" opens at ${formatClock(fromMs)} and closes at ${formatClock(toMs)}: from comes before to.`);
    }
  }
  const [baseline, another] = periods.filter((period) => period.baseline);
  if (baseline && another) {
    throw refused(
      `perf.periods "${baseline.name}" and "${another.name}" are both the baseline: one period at most is the one the others are compared with.`
    );
  }
  const inOrder = [...periods].sort((a, b) => a.fromMs - b.fromMs);
  for (const [at, period] of inOrder.entries()) {
    const next = inOrder[at + 1];
    if (next && next.fromMs < period.toMs) {
      throw refused(
        `perf.periods "${period.name}" (${windowOf(period)}) and "${next.name}" (${windowOf(next)}) overlap. ` +
          "An iteration belongs to one period at most: close one no later than the other opens."
      );
    }
  }
  const past = plannedEndMs === undefined ? undefined : periods.find((period) => period.toMs > plannedEndMs);
  if (past && plannedEndMs !== undefined) {
    throw refused(
      `perf.periods "${past.name}" closes at ${formatDuration(past.toMs)}, after the load's planned end, ` +
        `${formatDuration(plannedEndMs)}: nothing is due after it. Close the period by then, or make the load longer.`
    );
  }
  return periods;
}

/** The period a moment of the load's clock is in, if it is in one. */
export const periodAt = (periods: readonly LoadPeriod[], ms: number): string | undefined =>
  periods.find((period) => ms >= period.fromMs && ms < period.toMs)?.name;

/** What a load keeps by period, or `undefined` when it declares none. It does not check them: `resolveLoadPeriods` did. */
export function periodPlanOf(perf: {
  readonly periods?: PerfConfig["periods"];
  readonly thresholds?: PerfConfig["thresholds"];
}): PeriodPlan | undefined {
  const periods = readPerfPeriods(perf.periods);
  if (periods.length === 0) return undefined;
  const judged = [perf.thresholds, ...Object.values(perf.thresholds?.periods ?? {})];
  return {
    periods,
    steps: new Set(judged.flatMap((thresholds) => Object.keys(thresholds?.steps ?? {}))),
    operations: new Set(judged.flatMap((thresholds) => Object.keys(thresholds?.operations ?? {}))),
  };
}

/** The header's line: `Periods: API alone 0:00-1:00 (baseline) · API under the feed 1:30-6:00`. */
export const periodHeaderLine = (periods: readonly LoadPeriod[]): string =>
  `Periods: ${periods.map((period) => `${period.name} ${windowOf(period)}${period.baseline ? " (baseline)" : ""}`).join(" · ")}`;
