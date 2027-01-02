/**
 * The terminal summary of a load (design performance-mode PF31): what ran, its groups and periods when it has them, then
 * scenarios, steps and HTTP operations with their percentiles, then grouped errors. Plain lines; the command decides
 * where they go.
 */
import type { LoadSummaryRecord } from "@autometa/messages";
import {
  abandonedText,
  assertionRecordsText,
  endedWorkersText,
  exampleLine,
  lateStartsText,
  scenarioExample,
} from "@autometa/messages/internal";

import { formatMs } from "./format-ms";
import { generatorLines } from "./generator-health";
import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import { loadScenarioId } from "./load-runtime";
import type { LoadOutcome } from "./outcome";
import { groupLines, periodLines, scenariosHeading } from "./summary-blocks";

export { formatMs };

const percentiles = (json: LatencyHistogramJSON): string => {
  const histogram = LatencyHistogram.fromJSON(json);
  return ["p50", "p95", "p99"]
    .map((label) => `${label} ${formatMs(histogram.percentile(Number(label.slice(1))))}`.padEnd(14))
    .join(" ");
};

/** The summary of what ran; `record`, the load's summary record, gives it the groups and periods blocks. */
export function summaryLines(
  outcome: Extract<LoadOutcome, { kind: "ran" }>,
  record?: LoadSummaryRecord,
  /** Whether the run writes a Messages stream, the report's input: an example line says how to open it either way. */
  report = true
): string[] {
  const { figures } = outcome;
  const rate = outcome.wallMs > 0 ? (outcome.iterations / outcome.wallMs) * 1000 : 0;
  const lines: string[] = [
    `${outcome.iterations} iterations in ${formatMs(outcome.wallMs)}, ${rate.toFixed(1)} a second (seed ${outcome.seed})`,
  ];
  if (outcome.generator) lines.push(...generatorLines(outcome.generator));
  const recorded = record ? assertionRecordsText(record) : undefined;
  if (recorded !== undefined) lines.push(recorded);
  if (outcome.stopped) {
    lines.push("The load was stopped before it ran its course: these figures cover what ran.");
  }
  // What the grace left behind, whether the load was stopped, failed or ran its course (D-228).
  for (const line of record ? [abandonedText(record), endedWorkersText(record)] : []) if (line) lines.push(line);
  const { arrivals, paced } = outcome;
  const open = { arrived: (arrivals?.arrived ?? 0) - (paced?.arrived ?? 0), dropped: (arrivals?.dropped ?? 0) - (paced?.dropped ?? 0) };
  if (open.dropped > 0) {
    lines.push(`${open.dropped} of ${open.arrived} arrivals dropped: no virtual user was free`);
  }
  if (paced && paced.dropped > 0) {
    lines.push(`${paced.dropped} of ${paced.arrived} paced iterations dropped: their virtual users were still behind when the duration ended`);
  }
  for (const block of record ? [groupLines(record), periodLines(record)] : []) {
    if (block.length > 0) lines.push("", ...block);
  }
  /** The example of a failed scenario, or of one whose bound failed (PF31); the record lists scenarios as the figures do. */
  const exampleOf = (at: number): string[] => {
    const entry = record?.scenarios[at];
    const found = record && entry ? scenarioExample(record, entry) : undefined;
    const exemplar = found === undefined ? undefined : record?.exemplars?.[found];
    return exemplar ? [`    ${exampleLine(exemplar, formatMs(exemplar.latencyMs), report)}`] : [];
  };
  lines.push("", ...scenariosHeading(record));
  for (const [at, scenario] of figures.scenarios.entries()) {
    const notes = [
      scenario.errors > 0 ? `${scenario.errors} failed` : undefined,
      scenario.late > 0 ? lateStartsText(scenario.late) : undefined,
    ].filter((note): note is string => note !== undefined);
    lines.push(`  ${scenario.scenario}`, `    ${String(scenario.latency.count).padStart(6)}  ${percentiles(scenario.latency)}${notes.length > 0 ? `  ${notes.join(", ")}` : ""}`, ...exampleOf(at));
  }
  if (figures.steps.length > 0) {
    lines.push("", "Steps");
    let heading: string | undefined;
    for (const step of figures.steps) {
      const id = loadScenarioId({ uri: step.uri, fullName: step.scenario });
      if (id !== heading) {
        heading = id;
        lines.push(`  ${step.scenario}`);
      }
      lines.push(
        `    ${step.keyword} ${step.text}${step.setUp ? "  (set-up)" : ""}`,
        `      ${String(step.latency.count).padStart(6)}  ${percentiles(step.latency)}${step.errors > 0 ? `  ${step.errors} failed` : ""}`
      );
    }
  }
  if (figures.operations.length > 0) {
    lines.push("", "HTTP operations");
    for (const operation of figures.operations) {
      const outcomes = Object.entries(operation.outcomes)
        .map(([status, count]) => `${status} × ${count}`)
        .join(", ");
      lines.push(`  ${operation.key}`, `    ${String(operation.latency.count).padStart(6)}  ${percentiles(operation.latency)}  ${outcomes}`);
    }
  }
  if (figures.unattributed > 0) {
    lines.push("", `${figures.unattributed} HTTP calls ran outside any iteration's context and count for nothing`);
  }
  const errors = Object.entries(figures.errors).sort(([, a], [, b]) => b - a);
  if (errors.length > 0) {
    lines.push("", "Errors");
    for (const [group, count] of errors) lines.push(`  ${String(count).padStart(6)} × ${group}`);
  }
  return lines;
}
