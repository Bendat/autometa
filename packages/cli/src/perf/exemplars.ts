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
  /**
   * The bytes of candidates one process holds while the load runs, as JSON: twice what a load keeps, so one process can
   * fill the final pick and still hold typical ones in reserve.
   */
  bytesPerProcess: 4 * 1024 * 1024,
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

/** One list of candidates, best first, and how many it may still hold: fewer once the budget has taken a place. */
interface Kept {
  items: ExemplarCandidate[];
  cap: number;
}

/** The most iterations of a scenario offered before its running median is read again. */
const MEDIAN_EVERY = 32;

interface Held {
  /** Every iteration's latency, for the running median. */
  readonly latency: LatencyHistogram;
  /** The running median as last read, and how many iterations it was read from: reading it sorts every bucket. */
  median: { readonly ms: number; readonly count: number };
  readonly slowest: Kept;
  readonly failed: Map<string, Kept>;
  readonly typical: Kept;
}

const KINDS: readonly LoadExemplarKind[] = ["slowest", "failed", "typical"];

/** A scenario's lists, each with the kind it keeps for. */
const listsOf = (held: Held): Array<readonly [kind: number, list: Kept]> => [
  [0, held.slowest],
  ...[...held.failed.values()].map((list) => [1, list] as const),
  [2, held.typical],
];

/** Whether a list takes one more: there is a place, or it `beats` the last of a list that holds any. */
const admits = (list: Kept, beats: (last: ExemplarCandidate) => boolean): boolean =>
  list.cap > 0 && (list.items.length < list.cap || beats(list.items.at(-1) as ExemplarCandidate));

export class ExemplarReservoir {
  private readonly scenarios = new Map<string, Held>();
  private readonly sizes = new WeakMap<ExemplarCandidate, number>();
  private readonly budget: number;

  constructor(options: { readonly bytes?: number } = {}) {
    this.budget = options.bytes ?? EXEMPLAR_LIMITS.bytesPerProcess;
  }

  /** Offers an iteration of the scenario `id`. `build` makes its view, and is called only when it is kept. */
  offer(id: string, facts: ExemplarFacts, build: () => ScenarioView | undefined): void {
    const { slowest, failedPerGroup, groupsPerScenario, typicalCandidates } = EXEMPLAR_LIMITS;
    let held = this.scenarios.get(id);
    if (!held) {
      held = {
        latency: new LatencyHistogram(),
        median: { ms: 0, count: 0 },
        slowest: { items: [], cap: slowest },
        failed: new Map(),
        typical: { items: [], cap: typicalCandidates },
      };
      this.scenarios.set(id, held);
    }
    const latencyMs = Math.max(0, facts.latencyMs);
    held.latency.record(latencyMs);
    // Read again at every iteration while there are few, then after a sixteenth more of them, or MEDIAN_EVERY.
    const { count } = held.latency;
    if (count - held.median.count >= Math.min(MEDIAN_EVERY, Math.ceil(held.median.count / 16))) {
      held.median = { ms: held.latency.percentile(50) as number, count };
    }
    const median = held.median.ms;
    const far = (candidate: ExemplarCandidate): number => Math.abs(candidate.exemplar.latencyMs - median);

    const asSlowest = admits(held.slowest, (last) => facts.latencyMs > last.exemplar.latencyMs);
    const group = facts.errorGroup;
    let failures = group === undefined ? undefined : held.failed.get(group);
    const asFailed =
      group !== undefined &&
      (failures === undefined
        ? held.failed.size < groupsPerScenario
        : admits(failures, (last) => facts.startMs < last.exemplar.startMs));
    const asTypical = admits(held.typical, (last) => Math.abs(facts.latencyMs - median) < far(last));
    if (!asSlowest && !asFailed && !asTypical) return;

    const view = build();
    if (!view) return;
    // A copy of its own: a view's strings are cut from the iteration's, and a cut string keeps the whole of its source.
    const json = JSON.stringify({ ...facts, view });
    const candidate: ExemplarCandidate = { id, exemplar: JSON.parse(json) as ExemplarCandidate["exemplar"] };
    this.sizes.set(candidate, Buffer.byteLength(json));
    const put = (list: Kept, order: (a: ExemplarCandidate, b: ExemplarCandidate) => number): void => {
      list.items = [...list.items, candidate].sort(order).slice(0, list.cap);
    };
    if (asSlowest) put(held.slowest, slower);
    if (asFailed) {
      failures ??= { items: [], cap: failedPerGroup };
      held.failed.set(group as string, failures);
      put(failures, earlier);
    }
    if (asTypical) put(held.typical, nearest(median));
    this.trim();
  }

  /** The running median of a scenario's latency, by which a worker picks before it sends. */
  medianOf(id: string): number | undefined {
    return this.scenarios.get(id)?.latency.percentile(50);
  }

  /** What is held now, each iteration once. */
  candidates(): ExemplarCandidate[] {
    return [...this.scenarios.values()].flatMap((held) => [...new Set(listsOf(held).flatMap(([, list]) => list.items))]);
  }

  /** How many views are held. */
  get size(): number {
    return this.candidates().length;
  }

  /**
   * Gives up the lowest ranked until what is held is within the budget, in the order the load's own bounds are filled
   * backwards: every third before any second before any first; of one rank, typical before failed before slowest; and
   * of those, the last scenario's first. A list that gives up a place does not take it again.
   */
  private trim(): void {
    let total = 0;
    for (const candidate of this.candidates()) total += this.sizes.get(candidate) as number;
    if (total <= this.budget) return;

    const ranked = [...this.scenarios.values()].flatMap((held) => {
      const lists = listsOf(held);
      const best = new Map<ExemplarCandidate, { rank: number; kind: number }>();
      for (const [kind, list] of lists) {
        list.items.forEach((candidate, rank) => {
          const already = best.get(candidate);
          if (!already || rank < already.rank) best.set(candidate, { rank, kind });
        });
      }
      return [...best].map(([candidate, place]) => ({ candidate, lists, ...place }));
    });
    ranked.reverse().sort((a, b) => b.rank - a.rank || b.kind - a.kind);
    for (const { candidate, lists } of ranked) {
      if (total <= this.budget) break;
      for (const [, list] of lists) {
        if (!list.items.includes(candidate)) continue;
        list.items = list.items.filter((each) => each !== candidate);
        list.cap = list.items.length;
      }
      total -= this.sizes.get(candidate) as number;
    }
  }
}

/** A choice before the load's bounds: `rank` is its place in its own list, so every first is taken before any second. */
interface Choice extends PickedExemplar {
  readonly rank: number;
}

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
