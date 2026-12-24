/**
 * The terminal summary of a load (design performance-mode PF31): scenarios, steps and HTTP operations with their
 * percentiles, then grouped errors. Plain lines; the command decides where they go and in what colour.
 */
import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import { generatorLines } from "./generator-health";
import type { LoadOutcome } from "./run-load";

/** A duration as people read it: `840 µs`, `12.4 ms`, `1.32 s`. */
export const formatMs = (ms: number | undefined): string => {
  if (ms === undefined) return "-";
  if (ms < 1) return `${Math.round(ms * 1000)} µs`;
  if (ms < 1000) return `${ms < 100 ? ms.toFixed(1) : Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
};

const percentiles = (json: LatencyHistogramJSON): string => {
  const histogram = LatencyHistogram.fromJSON(json);
  return ["p50", "p95", "p99"]
    .map((label) => `${label} ${formatMs(histogram.percentile(Number(label.slice(1))))}`.padEnd(14))
    .join(" ");
};

export function summaryLines(outcome: Extract<LoadOutcome, { kind: "ran" }>): string[] {
  const { figures } = outcome;
  const rate = outcome.wallMs > 0 ? (outcome.iterations / outcome.wallMs) * 1000 : 0;
  const lines: string[] = [
    `${outcome.iterations} iterations in ${formatMs(outcome.wallMs)}, ${rate.toFixed(1)} a second (seed ${outcome.seed})`,
  ];
  if (outcome.generator) lines.push(...generatorLines(outcome.generator));
  if (outcome.stopped) {
    lines.push("The load was stopped before it ran its course: these figures cover what ran.");
  }
  if (outcome.arrivals && outcome.arrivals.dropped > 0) {
    lines.push(`${outcome.arrivals.dropped} of ${outcome.arrivals.arrived} arrivals dropped: no virtual user was free`);
  }
  lines.push("", "Scenarios (latency from when each iteration was due)");
  for (const scenario of figures.scenarios) {
    const notes = [
      scenario.errors > 0 ? `${scenario.errors} failed` : undefined,
      scenario.late > 0 ? `${scenario.late} started late` : undefined,
    ].filter((note): note is string => note !== undefined);
    lines.push(`  ${scenario.scenario}`, `    ${String(scenario.latency.count).padStart(6)}  ${percentiles(scenario.latency)}${notes.length > 0 ? `  ${notes.join(", ")}` : ""}`);
  }
  if (figures.steps.length > 0) {
    lines.push("", "Steps");
    let scenario: string | undefined;
    for (const step of figures.steps) {
      if (step.scenario !== scenario) {
        scenario = step.scenario;
        lines.push(`  ${scenario}`);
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
