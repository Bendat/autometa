/**
 * The groups and periods blocks of a load's terminal summary (design performance-mode PF52, PF56, D-220), read from the
 * load-summary record, as the report reads it. The words and the order are `@autometa/messages/internal`'s, which
 * the report's Load tab says too; this places them as lines, with figures written as the rest of the summary writes them.
 */
import type { LoadSummaryRecord } from "@autometa/messages";
import { cutPeriodRows, groupRunText, periodRowLines, periodsText, serviceTimeText, type PeriodFigures } from "@autometa/messages/internal";

import { formatMs } from "./format-ms";
import { LatencyHistogram } from "./histogram";

const figures: PeriodFigures = {
  measure: (counts, metric) => {
    const latency = LatencyHistogram.fromCounts(counts);
    if (metric === "max") return latency.max;
    return metric.startsWith("p") ? latency.percentile(Number(metric.slice(1))) : latency.mean;
  },
  format: formatMs,
};

/** The `Groups` block: a line a group, with what it ran and failed. Nothing for a load of one group. */
export function groupLines(record: LoadSummaryRecord): string[] {
  if (record.groups.length < 2) return [];
  return ["Groups", ...record.groups.map((group) => `  ${groupRunText(record, group)}`)];
}

/**
 * The heading of the scenarios, saying where their latency is counted from, with the line above it for a load, or the
 * groups of one, without a schedule (PF7).
 */
export function scenariosHeading(record: LoadSummaryRecord | undefined): string[] {
  const unscheduled = record && serviceTimeText(record.groups);
  const from = unscheduled?.every ? "started" : "was due";
  return [...(unscheduled ? [unscheduled.line] : []), `Scenarios (latency from when each iteration ${from})`];
}

/**
 * The `Periods` block: nothing for a load without periods. A row whose period threshold failed has the threshold lines'
 * `✗`, and its other comparisons are indented under it.
 */
export function periodLines(record: LoadSummaryRecord): string[] {
  const periods = periodsText(record, figures);
  if (!periods) return [];
  const { shown, more } = cutPeriodRows(periods.rows);
  return [
    "Periods",
    `  ${periods.line}`,
    ...shown.flatMap((row) => {
      const [lead, ...others] = periodRowLines(row);
      return [`  ${row.failures.length > 0 ? "✗" : " "} ${lead}`, ...others.map((other) => `      ${other}`)];
    }),
    ...(more ? [`  ${more}`] : []),
  ];
}
