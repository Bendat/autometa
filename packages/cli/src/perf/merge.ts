/**
 * Figures from several places as one (design performance-mode PF26): each worker sends what it measured since its last
 * send, and the main process adds it to the run's totals. Histograms merge by adding counts, so nothing is lost.
 */
import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import {
  inStepOrder,
  type BucketParts,
  type LoadFigures,
  type OperationFigures,
  type PeriodFigures,
  type ScenarioFigures,
  type StepFigures,
} from "./measurements";
import { loadScenarioId } from "./load-runtime";

/** Which scenario figures belong to: its feature's file and full name (D-196 identity). */
const idOf = (entry: { readonly scenario: string; readonly uri?: string }): string =>
  loadScenarioId({ uri: entry.uri, fullName: entry.scenario });

/** Figures with nothing in them: where a merge starts. */

export const EMPTY_FIGURES: LoadFigures = { scenarios: [], steps: [], operations: [], errors: {}, unattributed: 0 };

interface Tally<Entry> {
  /** The entry as first seen: what it is of. */
  readonly first: Entry;
  readonly latency: LatencyHistogram;
  errors: number;
}

interface ScenarioTally extends Tally<ScenarioFigures> {
  readonly service: LatencyHistogram;
  late: number;
}

interface PartsTally {
  readonly operations: Map<string, number>;
  outsideMs: number;
  stepMs: number;
}

interface StepTally extends Tally<StepFigures> {
  totalMs: number;
  readonly operations: Map<string, { count: number; totalMs: number }>;
  parts: Map<string, PartsTally> | undefined;
}

interface OperationTally {
  readonly latency: LatencyHistogram;
  readonly outcomes: Map<string, number>;
}

interface PeriodTally {
  readonly scenarios: Map<string, Tally<PeriodFigures["scenarios"][number]>>;
  readonly steps: Map<string, Tally<PeriodFigures["steps"][number]>>;
  readonly operations: Map<string, Tally<PeriodFigures["operations"][number]>>;
  dropped: number;
}

const entryIn = <Value>(map: Map<string, Value>, key: string, make: () => Value): Value => {
  let value = map.get(key);
  if (value === undefined) {
    value = make();
    map.set(key, value);
  }
  return value;
};

const tallyOf = <Entry>(first: Entry): Tally<Entry> => ({ first, latency: new LatencyHistogram(), errors: 0 });

const addCounts = (into: Map<string, number>, from: Readonly<Record<string, number>>): void => {
  for (const [key, count] of Object.entries(from)) into.set(key, (into.get(key) ?? 0) + count);
};

const addTallies = <Entry extends { readonly latency: LatencyHistogramJSON; readonly errors: number }>(
  into: Map<string, Tally<Entry>>,
  entries: readonly Entry[],
  key: (entry: Entry) => string
): void => {
  for (const entry of entries) {
    const tally = entryIn(into, key(entry), () => tallyOf(entry));
    tally.latency.mergeJSON(entry.latency);
    tally.errors += entry.errors;
  }
};

const talliesOf = <Entry>(tallies: Map<string, Tally<Entry>>) =>
  [...tallies.values()].map(({ first, latency, errors }) => ({ ...first, latency: latency.toJSON(), errors }));

const stepOf = ({ first, latency, totalMs, operations, parts, errors }: StepTally): StepFigures => ({
  ...first,
  latency: latency.toJSON(),
  totalMs,
  meanMs: latency.count > 0 ? totalMs / latency.count : 0,
  operations: [...operations].map(([key, call]) => ({ key, count: call.count, totalMs: call.totalMs })),
  ...(parts ? { bucketParts: bucketPartsOf(parts) } : {}),
  errors,
});

/** Its keys are bucket numbers, which an object lists in numeric order however they were added. */
const bucketPartsOf = (parts: Map<string, PartsTally>): Record<string, BucketParts> =>
  Object.fromEntries(
    [...parts].map(([bucket, { operations, outsideMs, stepMs }]) => [
      bucket,
      { operations: Object.fromEntries(operations), outsideMs, stepMs },
    ])
  );

/**
 * The sum of the figures added to it, kept live: a delta costs what the delta holds, however much has been added
 * before it, and the figures are written out only when they are read.
 */
export class FiguresAccumulator {
  private readonly scenarios = new Map<string, ScenarioTally>();
  private readonly steps = new Map<string, StepTally>();
  private readonly operations = new Map<string, OperationTally>();
  private readonly errors = new Map<string, number>();
  private unattributed = 0;
  /** Absent until a delta has periods. */
  private periods: Map<string, PeriodTally> | undefined;
  /** What was last read, until something is added. */
  private read: LoadFigures | undefined;

  /** Adds what `delta` measured. It is not changed. */
  add(delta: LoadFigures): this {
    this.read = undefined;
    for (const entry of delta.scenarios) {
      const tally = entryIn(this.scenarios, idOf(entry), () => ({ ...tallyOf(entry), service: new LatencyHistogram(), late: 0 }));
      tally.latency.mergeJSON(entry.latency);
      tally.service.mergeJSON(entry.service);
      tally.errors += entry.errors;
      tally.late += entry.late;
    }
    for (const entry of delta.steps) this.addStep(entry);
    for (const entry of delta.operations) {
      const tally = entryIn(this.operations, entry.key, () => ({ latency: new LatencyHistogram(), outcomes: new Map<string, number>() }));
      tally.latency.mergeJSON(entry.latency);
      addCounts(tally.outcomes, entry.outcomes);
    }
    addCounts(this.errors, delta.errors);
    this.unattributed += delta.unattributed;
    if (delta.periods) this.addPeriods(delta.periods);
    return this;
  }

  private addStep(entry: StepFigures): void {
    const tally = entryIn<StepTally>(this.steps, `${idOf(entry)}\u0000${entry.index}`, () => ({
      ...tallyOf(entry),
      totalMs: 0,
      operations: new Map(),
      parts: undefined,
    }));
    tally.latency.mergeJSON(entry.latency);
    tally.totalMs += entry.totalMs;
    tally.errors += entry.errors;
    for (const { key, count, totalMs } of entry.operations) {
      const call = entryIn(tally.operations, key, () => ({ count: 0, totalMs: 0 }));
      call.count += count;
      call.totalMs += totalMs;
    }
    for (const [bucket, parts] of Object.entries(entry.bucketParts ?? {})) {
      tally.parts ??= new Map();
      const known = entryIn(tally.parts, bucket, () => ({ operations: new Map<string, number>(), outsideMs: 0, stepMs: 0 }));
      addCounts(known.operations, parts.operations);
      known.outsideMs += parts.outsideMs;
      known.stepMs += parts.stepMs;
    }
  }

  private addPeriods(periods: readonly PeriodFigures[]): void {
    this.periods ??= new Map();
    for (const period of periods) {
      const tally = entryIn<PeriodTally>(this.periods, period.name, () => ({
        scenarios: new Map(),
        steps: new Map(),
        operations: new Map(),
        dropped: 0,
      }));
      addTallies(tally.scenarios, period.scenarios, idOf);
      addTallies(tally.steps, period.steps, (entry) => entry.definition);
      addTallies(tally.operations, period.operations, (entry) => entry.key);
      tally.dropped += period.dropped;
    }
  }

  /** The figures of everything added so far. What is returned is not changed by what is added later. */
  figures(): LoadFigures {
    return (this.read ??= {
      scenarios: [...this.scenarios.values()].map(({ first, latency, service, errors, late }) => ({
        ...first,
        latency: latency.toJSON(),
        service: service.toJSON(),
        errors,
        late,
      })),
      steps: inStepOrder([...this.steps.values()], (tally) => tally.first).map(stepOf),
      operations: [...this.operations].map(([key, { latency, outcomes }]) => ({
        key,
        latency: latency.toJSON(),
        outcomes: Object.fromEntries(outcomes),
      })),
      errors: Object.fromEntries(this.errors),
      unattributed: this.unattributed,
      ...(this.periods
        ? {
            periods: [...this.periods].map(([name, { scenarios, steps, operations, dropped }]) => ({
              name,
              scenarios: talliesOf(scenarios),
              steps: talliesOf(steps),
              operations: talliesOf(operations),
              dropped,
            })),
          }
        : {}),
    });
  }
}

/** `a` and `b` as one: what either measured, added. Neither is changed. */
export function mergeFigures(a: LoadFigures, b: LoadFigures): LoadFigures {
  return new FiguresAccumulator().add(a).add(b).figures();
}
