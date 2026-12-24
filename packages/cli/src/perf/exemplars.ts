/**
 * Which iterations of a load are kept in full (design performance-mode PF22): per scenario the three slowest, the first
 * three failures of each error group, and the one closest to its p50.
 *
 * Each process holds an `ExemplarReservoir` while the load runs, which keeps no more than a bounded set of candidates.
 * `pickExemplars` chooses from the candidates of one process or of several, the same way, at the end.
 */
import type { LoadExemplar, LoadExemplarKind } from "@autometa/messages";
import type { ScenarioView } from "@autometa/messages/view";

import { LatencyHistogram } from "./histogram";

export const EXEMPLAR_LIMITS = {
  /** A scenario's slowest iterations kept. */
  slowest: 3,
  /** The failed iterations kept of each error group: the first, by when they started. */
  failedPerGroup: 3,
  /** The error groups of one scenario that keep failures: the first seen. */
  groupsPerScenario: 10,
  /** The candidates held near a scenario's running median, for the typical one. */
  typicalCandidates: 5,
  /** The exemplars a load keeps at most. */
  perLoad: 300,
  /** The bytes of exemplars a load keeps at most, as JSON. */
  bytesPerLoad: 2 * 1024 * 1024,
} as const;

/** What is known of an iteration as it ends: an exemplar before it has its kind and its view. Already masked. */
export type ExemplarFacts = Omit<LoadExemplar, "kind" | "view">;

/** An iteration a process kept: its scenario by identity, its facts and its view. */
export interface ExemplarCandidate {
  /** `loadScenarioId`, unmasked: what candidates and figures are matched by. */
  readonly id: string;
  readonly exemplar: ExemplarFacts & { readonly view: ScenarioView };
}

export interface PickedExemplar extends ExemplarCandidate {
  readonly kind: LoadExemplarKind;
}

const slower = (a: ExemplarCandidate, b: ExemplarCandidate): number => b.exemplar.latencyMs - a.exemplar.latencyMs;
const earlier = (a: ExemplarCandidate, b: ExemplarCandidate): number => a.exemplar.startMs - b.exemplar.startMs;
const nearest =
  (median: number) =>
  (a: ExemplarCandidate, b: ExemplarCandidate): number =>
    Math.abs(a.exemplar.latencyMs - median) - Math.abs(b.exemplar.latencyMs - median);

interface Held {
  /** Every iteration's latency, for the running median. */
  readonly latency: LatencyHistogram;
  slowest: ExemplarCandidate[];
  readonly failed: Map<string, ExemplarCandidate[]>;
  typical: ExemplarCandidate[];
}

export class ExemplarReservoir {
  private readonly scenarios = new Map<string, Held>();

  /** Offers an iteration of the scenario `id`. `build` makes its view, and is called only when it is kept. */
  offer(id: string, facts: ExemplarFacts, build: () => ScenarioView | undefined): void {
    let held = this.scenarios.get(id);
    if (!held) {
      held = { latency: new LatencyHistogram(), slowest: [], failed: new Map(), typical: [] };
      this.scenarios.set(id, held);
    }
    const latencyMs = Math.max(0, facts.latencyMs);
    held.latency.record(latencyMs);
    const median = held.latency.percentile(50) as number;
    const { slowest, failedPerGroup, groupsPerScenario, typicalCandidates } = EXEMPLAR_LIMITS;

    const asSlowest = held.slowest.length < slowest || facts.latencyMs > (held.slowest.at(-1) as ExemplarCandidate).exemplar.latencyMs;
    const group = facts.errorGroup;
    const failures = group === undefined ? undefined : held.failed.get(group);
    const asFailed =
      group !== undefined &&
      (failures === undefined
        ? held.failed.size < groupsPerScenario
        : failures.length < failedPerGroup || facts.startMs < (failures.at(-1) as ExemplarCandidate).exemplar.startMs);
    const far = (candidate: ExemplarCandidate): number => Math.abs(candidate.exemplar.latencyMs - median);
    const asTypical = held.typical.length < typicalCandidates || Math.abs(facts.latencyMs - median) < Math.max(...held.typical.map(far));
    if (!asSlowest && !asFailed && !asTypical) return;

    const view = build();
    if (!view) return;
    const candidate: ExemplarCandidate = { id, exemplar: { ...facts, view } };
    if (asSlowest) held.slowest = [...held.slowest, candidate].sort(slower).slice(0, slowest);
    if (asFailed) held.failed.set(group as string, [...(failures ?? []), candidate].sort(earlier).slice(0, failedPerGroup));
    if (asTypical) held.typical = [...held.typical, candidate].sort(nearest(median)).slice(0, typicalCandidates);
  }

  /** The running median of a scenario's latency, by which a worker picks before it sends. */
  medianOf(id: string): number | undefined {
    return this.scenarios.get(id)?.latency.percentile(50);
  }

  /** What is held now, each iteration once. */
  candidates(): ExemplarCandidate[] {
    return [...this.scenarios.values()].flatMap((held) => [
      ...new Set([...held.slowest, ...[...held.failed.values()].flat(), ...held.typical]),
    ]);
  }

  /** How many views are held. */
  get size(): number {
    return this.candidates().length;
  }
}

/** A choice before the load's bounds: `rank` is its place in its own list, so every first is taken before any second. */
interface Choice extends PickedExemplar {
  readonly rank: number;
}

const KINDS: readonly LoadExemplarKind[] = ["slowest", "failed", "typical"];

/** One scenario's choices, in the order they are listed: its slowest, its failures group by group, its typical one. */
function choicesOf(candidates: readonly ExemplarCandidate[], median: number | undefined): Choice[] {
  const { slowest, failedPerGroup, groupsPerScenario } = EXEMPLAR_LIMITS;
  const chosen = new Map<ExemplarCandidate, Choice>();
  const choose = (candidate: ExemplarCandidate, kind: LoadExemplarKind, rank: number): void => {
    const already = chosen.get(candidate);
    // One that is slow and failed is listed once, as slowest; it counts towards its group's first ones.
    if (already) chosen.set(candidate, { ...already, rank: Math.min(already.rank, rank) });
    else chosen.set(candidate, { ...candidate, kind, rank });
  };
  [...candidates].sort(slower).slice(0, slowest).forEach((candidate, rank) => choose(candidate, "slowest", rank));
  const groups = new Map<string, ExemplarCandidate[]>();
  for (const candidate of [...candidates].sort(earlier)) {
    const group = candidate.exemplar.errorGroup;
    if (group === undefined) continue;
    const failures = groups.get(group);
    if (failures) failures.push(candidate);
    else if (groups.size < groupsPerScenario) groups.set(group, [candidate]);
  }
  for (const failures of groups.values()) {
    failures.slice(0, failedPerGroup).forEach((candidate, rank) => choose(candidate, "failed", rank));
  }
  const typical = median === undefined ? undefined : [...candidates].sort(nearest(median))[0];
  if (typical && !chosen.has(typical)) choose(typical, "typical", 0);
  return [...chosen.values()];
}

/**
 * The exemplars of a load, chosen from what its processes kept. `medianOf` is each scenario's p50. Scenarios come in the
 * order their first candidate does; the load's count and size bounds are filled rank by rank.
 */
export function pickExemplars(
  candidates: readonly ExemplarCandidate[],
  medianOf: (id: string) => number | undefined
): PickedExemplar[] {
  const scenarios = new Map<string, ExemplarCandidate[]>();
  for (const candidate of candidates) {
    const mine = scenarios.get(candidate.id);
    if (mine) mine.push(candidate);
    else scenarios.set(candidate.id, [candidate]);
  }
  const choices = [...scenarios].flatMap(([id, mine]) => choicesOf(mine, medianOf(id)));
  const taken = new Set<Choice>();
  let bytes = 0;
  const byRank = [...choices].sort((a, b) => a.rank - b.rank || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  for (const choice of byRank) {
    if (taken.size >= EXEMPLAR_LIMITS.perLoad) break;
    // As the record holds it: with its kind, and the comma before the next.
    const size = Buffer.byteLength(JSON.stringify({ ...choice.exemplar, kind: choice.kind })) + 1;
    if (bytes + size > EXEMPLAR_LIMITS.bytesPerLoad) continue;
    bytes += size;
    taken.add(choice);
  }
  return choices.filter((choice) => taken.has(choice)).map(({ rank: _rank, ...picked }) => picked);
}
