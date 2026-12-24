/**
 * The live line (PF31): what a load is doing, once a second, overwritten in place on a terminal:
 * `VUs 50 · 31.2 it/s · p95 212 ms · errors 0.4% · 4:12 of 10:00`.
 */
import { LatencyHistogram } from "./histogram";
import type { RanLoad } from "./run-load";
import { formatMs } from "./summary";

export interface LiveLineInput {
  readonly soFar: RanLoad;
  /** The figures a window ago, for the rate over the last second. */
  readonly previous?: RanLoad;
  /** Virtual users: a closed model's, an open model's most. */
  readonly vus: number;
  /** The load's planned length, when it has one. */
  readonly plannedMs?: number;
}

const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export function liveLine({ soFar, previous, vus, plannedMs }: LiveLineInput): string {
  const parts = [`VUs ${vus}`];
  if (previous && soFar.wallMs > previous.wallMs) {
    const rate = ((soFar.iterations - previous.iterations) / (soFar.wallMs - previous.wallMs)) * 1000;
    parts.push(`${rate.toFixed(1)} it/s`);
  }
  const pooled = new LatencyHistogram();
  for (const scenario of soFar.figures.scenarios) pooled.merge(LatencyHistogram.fromJSON(scenario.latency));
  const p95 = pooled.summary().p95;
  if (p95 !== undefined) parts.push(`p95 ${formatMs(p95)}`);
  const errors = soFar.figures.scenarios.reduce((sum, scenario) => sum + scenario.errors, 0);
  parts.push(`errors ${(soFar.iterations > 0 ? (errors / soFar.iterations) * 100 : 0).toFixed(1)}%`);
  parts.push(plannedMs !== undefined ? `${clock(soFar.wallMs)} of ${clock(plannedMs)}` : clock(soFar.wallMs));
  return parts.join(" · ");
}
