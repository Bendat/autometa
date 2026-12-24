// The Periods card (performance-mode PF56, D-220): what each target measured in each period, compared with the baseline
// when one is declared. The words and the order are `@autometa/messages/internal`'s, which the terminal summary says
// too; this reads the figures as the report does and adds what only the card draws. A pure function of the record.
import type { LoadSummaryRecord } from "@autometa/messages";
import { periodsText, type PeriodComparisonText, type PeriodRowText } from "@autometa/messages/internal";

import { fmtMs } from "./format.js";
import type { ChipFact } from "./language.js";
import { failedChip, failedWorstFirst, statOf } from "./load-summary.js";

export interface PeriodRow {
  readonly name: string;
  readonly mono: boolean;
  /** `Request · API alone → API under the feed`, or the level alone with no baseline. */
  readonly path: string;
  readonly figures: string;
  /** A period threshold on it failed: only then is the row red (D-218). */
  readonly failed: boolean;
  /** The worst failed period threshold on it. */
  readonly chip?: ChipFact;
  /** With a baseline and three periods or more: the comparisons that changed less than the one the row leads with. */
  readonly others: readonly PeriodComparisonText[];
}

export interface PeriodsCard {
  /** `API alone 0:00-1:00 (baseline) · API under the feed 1:30-6:00`. */
  readonly line: string;
  readonly rows: readonly PeriodRow[];
}

function rowOf({ target, name, path, figures, failures, others }: PeriodRowText): PeriodRow {
  const [worst] = failedWorstFirst(failures);
  return {
    name,
    mono: target === "operation",
    path,
    figures,
    failed: worst !== undefined,
    ...(worst ? { chip: failedChip(worst) } : {}),
    others,
  };
}

/** The Periods card, or `undefined` for a load without periods. */
export function periodsOf(record: LoadSummaryRecord): PeriodsCard | undefined {
  const periods = periodsText(record, {
    measure: (histogram, metric) => statOf(histogram, record.histogram, metric),
    format: fmtMs,
  });
  return periods && { line: periods.line, rows: periods.rows.map(rowOf) };
}
