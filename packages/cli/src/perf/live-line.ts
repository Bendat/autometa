/**
 * The live line (PF31): what a load is doing, once a second, overwritten in place on a terminal:
 * `VUs 50 · 31.2 it/s · p95 212 ms · errors 0.4% · 4:12 of 10:00`.
 */
import { LatencyHistogram } from "./histogram";
import { loadScenarioId } from "./load-runtime";
import type { ScenarioFigures } from "./measurements";
import { formatClock } from "./model";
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
  /** The load's groups, in their declared order: the line has a segment for each instead of the whole load's figures. */
  readonly groups?: readonly LiveGroup[];
}

/** A group as the live line reads it: its scenarios, by identity, and what it runs them as. */
export interface LiveGroup {
  readonly name: string;
  readonly kind: "closed" | "open";
  /** A closed group's users. */
  readonly users: number;
  readonly scenarios: readonly string[];
}

const p95Of = (scenarios: readonly ScenarioFigures[]): string | undefined => {
  const pooled = new LatencyHistogram();
  for (const scenario of scenarios) pooled.merge(LatencyHistogram.fromJSON(scenario.latency));
  const p95 = pooled.percentile(95);
  return p95 === undefined ? undefined : `p95 ${formatMs(p95)}`;
};

/** An open group's segment says the rate it reached over the last window; a closed one's, its users and their p95. */
function groupSegment(group: LiveGroup, soFar: RanLoad, previous: RanLoad | undefined): string {
  const inGroup = (load: RanLoad): ScenarioFigures[] =>
    load.figures.scenarios.filter((each) => group.scenarios.includes(loadScenarioId({ uri: each.uri, fullName: each.scenario })));
  const iterations = (load: RanLoad): number => inGroup(load).reduce((sum, each) => sum + each.latency.count, 0);
  if (group.kind === "closed") {
    const p95 = p95Of(inGroup(soFar));
    return `${group.name} ${group.users} ${group.users === 1 ? "user" : "users"}${p95 === undefined ? "" : ` ${p95}`}`;
  }
  if (!previous || soFar.wallMs <= previous.wallMs) return group.name;
  const rate = ((iterations(soFar) - iterations(previous)) / (soFar.wallMs - previous.wallMs)) * 1000;
  return `${group.name} ${Number(rate.toFixed(1))}/s`;
}

/** The whole load's segments: its users, its rate over the last window and its p95 so far. */
function loadSegments(soFar: RanLoad, previous: RanLoad | undefined, vus: number): string[] {
  const parts = [`VUs ${vus}`];
  if (previous && soFar.wallMs > previous.wallMs) {
    const rate = ((soFar.iterations - previous.iterations) / (soFar.wallMs - previous.wallMs)) * 1000;
    parts.push(`${rate.toFixed(1)} it/s`);
  }
  const p95 = p95Of(soFar.figures.scenarios);
  if (p95 !== undefined) parts.push(p95);
  return parts;
}

export function liveLine({ soFar, previous, vus, plannedMs, groups }: LiveLineInput): string {
  const parts = groups ? groups.map((group) => groupSegment(group, soFar, previous)) : loadSegments(soFar, previous, vus);
  const errors = soFar.figures.scenarios.reduce((sum, scenario) => sum + scenario.errors, 0);
  parts.push(`errors ${(soFar.iterations > 0 ? (errors / soFar.iterations) * 100 : 0).toFixed(1)}%`);
  parts.push(plannedMs !== undefined ? `${formatClock(soFar.wallMs)} of ${formatClock(plannedMs)}` : formatClock(soFar.wallMs));
  return parts.join(" · ");
}
