/**
 * What a load measures (design performance-mode PF17-PF20, PF24): per scenario, the iteration's latency (from when
 * it was due) and service time; per step, its own duration; per HTTP operation, what the ledger recorded. All of it
 * from events the executor and the ledger already emit, attributed to the iteration whose async context emitted
 * them (the dispatcher awaits each listener inside the emitter's context).
 *
 * Every step is timed (PF14, the D-201 amendment). A step whose definition says `{ perf: "setup" }` is set-up: it runs
 * and its failure counts, the iteration's latency includes it, and its figures are kept but marked, so they are shown
 * quietly under the scenario and left out of rankings; its HTTP calls are not tabled as operations.
 */
import { registerTestListener, type EventDispatcher } from "@autometa/events";

import { operationKey } from "@autometa/messages/internal";

import type { CompletedIteration } from "./driver";
import type { SeriesRecorder } from "./series";
import { bucketOf, LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import {
  currentIteration,
  loadScenarioId,
  type Iteration,
  type IterationResult,
  type LoadScenario,
} from "./load-runtime";

/** An iteration's scenario, by its identity in the load. */
const idOf = (iteration: Iteration): string => loadScenarioId({ uri: iteration.uri, fullName: iteration.scenario });

/** Steps as they are listed: each scenario's together, the scenarios in the order first seen, then by place in it. */
export function inStepOrder<T>(steps: readonly T[], at: (step: T) => { readonly scenario: string; readonly uri?: string; readonly index: number }): T[] {
  const seen = new Map<string, number>();
  const placed = steps.map((step) => {
    const { scenario, uri, index } = at(step);
    const id = loadScenarioId({ uri, fullName: scenario });
    const position = seen.get(id) ?? seen.size;
    seen.set(id, position);
    return { step, position, index };
  });
  return placed.sort((a, b) => a.position - b.position || a.index - b.index).map(({ step }) => step);
}

/** The ledger's record (`@autometa/http`), as far as a load reads it. */
const HTTP_EXCHANGE_MEDIA_TYPE = "application/vnd.autometa.http-exchange+json";

interface ExchangeRecord {
  readonly method: string;
  readonly template?: string;
  readonly operationId?: string;
  readonly status?: number;
  readonly durationMs: number;
  readonly step?: { readonly keyword: string; readonly text: string };
  readonly error?: { readonly type: string };
}

/** How a step's figures are found: the scenario it ran in and its place there. */
export interface StepFigures {
  readonly scenario: string;
  /** Its scenario's feature file, when known: with `scenario`, which scenario it belongs to. */
  readonly uri?: string;
  readonly index: number;
  readonly keyword: string;
  readonly text: string;
  /** The matched definition's expression ("I place an order for {string}"): steps are pooled by it across scenarios. */
  readonly definition?: string;
  /** The definition says `{ perf: "setup" }`. */
  readonly setUp: boolean;
  /** The step's wall time, iteration by iteration. */
  readonly latency: LatencyHistogramJSON;
  /** The step's wall time over every iteration, and its mean. */
  readonly totalMs: number;
  readonly meanMs: number;
  /**
   * The HTTP calls made in this step, by operation: how many and how long in all, as the client timed them. The step's
   * time less theirs is its time outside requests: test code, fixtures, assertions, waits.
   */
  readonly operations: readonly StepOperationFigures[];
  /**
   * What the iterations in each bucket of `latency` spent their time on (D-216): per bucket index, the summed time of
   * each operation the step called and of the rest, outside requests. A bucket's mean composition is each part over
   * the bucket's count. Absent for a set-up step, whose calls are not tabled.
   */
  readonly bucketParts?: Readonly<Record<string, BucketParts>>;
  readonly errors: number;
}

/** The time of a step's parts, summed over the iterations in one bucket of its histogram. */
export interface BucketParts {
  /** Operation key to the time its calls took, in ms. */
  readonly operations: Readonly<Record<string, number>>;
  /** The step's time less its calls', in ms: test code, fixtures, assertions, waits. Never below 0. */
  readonly outsideMs: number;
  /**
   * The step's own time, in ms. Calls made in parallel can take longer in all than the step, so the parts can add up to
   * more than this: the record says so ("calls overlap") rather than show a share over 100%.
   */
  readonly stepMs: number;
}

/** An operation's calls within one step. */
export interface StepOperationFigures {
  readonly key: string;
  readonly count: number;
  readonly totalMs: number;
}

export interface OperationFigures {
  /** `operationId`, else `METHOD template`, else the step and method (Q-187 item 2). */
  readonly key: string;
  readonly latency: LatencyHistogramJSON;
  /** Status code, or the error class of a call with no response, to how many calls ended so. */
  readonly outcomes: Readonly<Record<string, number>>;
}

export interface ScenarioFigures {
  readonly scenario: string;
  /** Its feature's file, when known: two scenarios of one name in two features are two entries. */
  readonly uri?: string;
  readonly latency: LatencyHistogramJSON;
  readonly service: LatencyHistogramJSON;
  readonly errors: number;
  readonly late: number;
}

/**
 * What one period measured (PF54), of the iterations due in it: each scenario, and each step definition and operation a
 * threshold names.
 */
export interface PeriodFigures {
  readonly name: string;
  readonly scenarios: readonly {
    readonly scenario: string;
    readonly uri?: string;
    /** From when each iteration was due. */
    readonly latency: LatencyHistogramJSON;
    readonly errors: number;
  }[];
  readonly steps: readonly { readonly definition: string; readonly latency: LatencyHistogramJSON; readonly errors: number }[];
  /** `errors` are the calls that ended without a 1xx to 3xx status. */
  readonly operations: readonly { readonly key: string; readonly latency: LatencyHistogramJSON; readonly errors: number }[];
  /** Arrivals due in it that found no virtual user free: what its `dropped` bound is judged on. */
  readonly dropped: number;
}

/** What a load measured, as JSON: a worker sends it to the main process, which merges it. */
export interface LoadFigures {
  readonly scenarios: readonly ScenarioFigures[];
  readonly steps: readonly StepFigures[];
  readonly operations: readonly OperationFigures[];
  /** Failed iterations by where they failed and what was thrown, numbers and ids masked. */
  readonly errors: Readonly<Record<string, number>>;
  /** Exchanges recorded while no iteration's context was open: a client that lost the context (PF41). */
  readonly unattributed: number;
  /** Per period, in the order config declares them. Absent when the load declares none. */
  readonly periods?: readonly PeriodFigures[];
}

/** A call that ended without a 1xx to 3xx status counts as an error. */
export const isFailedOutcome = (outcome: string): boolean => !/^[123]\d\d$/u.test(outcome);

/** A latency and the errors beside it, as a period keeps a scenario, a step and an operation. */
interface Tally {
  readonly latency: LatencyHistogram;
  errors: number;
}

interface PeriodEntry {
  readonly scenarios: Map<string, Tally & { readonly scenario: string; readonly uri?: string }>;
  readonly steps: Map<string, Tally>;
  readonly operations: Map<string, Tally>;
  dropped: number;
}

const newPeriod = (): PeriodEntry => ({ scenarios: new Map(), steps: new Map(), operations: new Map(), dropped: 0 });

const tallyIn = (tallies: Map<string, Tally>, key: string): Tally => {
  let tally = tallies.get(key);
  if (!tally) {
    tally = { latency: new LatencyHistogram(), errors: 0 };
    tallies.set(key, tally);
  }
  return tally;
};

const periodFiguresOf = (name: string, entry: PeriodEntry): PeriodFigures => ({
  name,
  scenarios: [...entry.scenarios.values()].map((each) => ({
    scenario: each.scenario,
    ...(each.uri !== undefined ? { uri: each.uri } : {}),
    latency: each.latency.toJSON(),
    errors: each.errors,
  })),
  steps: [...entry.steps].map(([definition, each]) => ({ definition, latency: each.latency.toJSON(), errors: each.errors })),
  operations: [...entry.operations].map(([key, each]) => ({ key, latency: each.latency.toJSON(), errors: each.errors })),
  dropped: entry.dropped,
});

interface StepEntry {
  readonly scenario: string;
  readonly uri?: string;
  readonly index: number;
  readonly keyword: string;
  readonly text: string;
  readonly definition?: string;
  readonly setUp: boolean;
  readonly latency: LatencyHistogram;
  /** Per bucket index: per operation, the summed time of its calls, and the time outside them. */
  readonly parts: Map<number, PartSums>;
  errors: number;
}

/** One bucket's parts while they are summed: per operation, then outside requests, then the step's own time. */
interface PartSums {
  readonly operations: Map<string, number>;
  outsideMs: number;
  stepMs: number;
}

interface ScenarioEntry {
  readonly scenario: string;
  readonly uri?: string;
  readonly latency: LatencyHistogram;
  readonly service: LatencyHistogram;
  errors: number;
  late: number;
}

/** What a load reads of a step definition: its expression's text and whether it is set-up. */
export interface StepDefinitionInfo {
  readonly expression: string;
  readonly setUp: boolean;
}

/**
 * An error's first line with what changes between iterations masked: quoted values, hex or decimal ids and
 * numbers. So "409 for order 7f3c2a" and "409 for order 9a1e07" are one group.
 */
export const errorSignature = (error: unknown): string => {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : String(error);
  const first = message.split("\n").find((line) => line.trim().length > 0) ?? "";
  const masked = first
    .replace(/"[^"]*"|'[^']*'/gu, "…")
    .replace(/\b(?=[0-9a-f-]*\d)[0-9a-f]{6,}(?:-[0-9a-f]+)*\b/giu, "#")
    .replace(/\d+(?:\.\d+)?/gu, "#")
    .trim()
    .slice(0, 160);
  return `${name}: ${masked}`;
};

export interface LoadMeasurementsOptions {
  /** The definition a step event names (`metadata.definitionId`). Without it no step is set-up and none is pooled. */
  readonly definitionOf?: (definitionId: string) => StepDefinitionInfo | undefined;
  /** Counts the load second by second (PF57), when a series is kept. */
  readonly series?: SeriesRecorder | undefined;
  /** The load's periods by name, and the steps and operations kept by period (PF54). */
  readonly periods?: {
    readonly names: readonly string[];
    readonly steps: ReadonlySet<string>;
    readonly operations: ReadonlySet<string>;
  };
}

export class LoadMeasurements {
  private readonly scenarioEntries = new Map<string, ScenarioEntry>();
  private readonly stepEntries = new Map<string, StepEntry>();
  private readonly operationEntries = new Map<string, { latency: LatencyHistogram; outcomes: Map<string, number> }>();
  private readonly errorGroups = new Map<string, number>();
  /** The step each iteration failed in, read when the iteration is recorded. */
  private readonly failedSteps = new WeakMap<Iteration, string>();
  /** The iterations that are inside a set-up step now: their HTTP calls are not tabled. */
  private readonly inSetUp = new WeakSet<Iteration>();
  /** The step each iteration is in now, by its key, so a call is counted under the step that made it. */
  private readonly inStep = new WeakMap<Iteration, string>();
  /** The time of each operation's calls in the step each iteration is in now, for its bucket's parts. */
  private readonly callsInStep = new WeakMap<Iteration, Map<string, number>>();
  /** Per step key, per operation: calls and their time. */
  private readonly stepOperations = new Map<string, Map<string, { count: number; totalMs: number }>>();
  private unattributed = 0;
  private readonly definitionOf: (definitionId: string) => StepDefinitionInfo | undefined;

  private readonly periods: LoadMeasurementsOptions["periods"];
  private readonly series: SeriesRecorder | undefined;
  private readonly periodEntries = new Map<string, PeriodEntry>();

  constructor(options: LoadMeasurementsOptions = {}) {
    this.definitionOf = options.definitionOf ?? (() => undefined);
    this.periods = options.periods;
    this.series = options.series;
    this.openPeriods();
  }

  private openPeriods(): void {
    for (const name of this.periods?.names ?? []) this.periodEntries.set(name, newPeriod());
  }

  private periodOf(name: string | undefined): PeriodEntry | undefined {
    return name === undefined ? undefined : this.periodEntries.get(name);
  }

  private definitionFor(metadata: { readonly definitionId?: string } | undefined): StepDefinitionInfo | undefined {
    return typeof metadata?.definitionId === "string" ? this.definitionOf(metadata.definitionId) : undefined;
  }

  /** Starts measuring the events of timed iterations. Returns the function that stops it. */
  listen(dispatcher?: EventDispatcher): () => void {
    return registerTestListener(
      {
        onStepStarted: ({ event }) => {
          const iteration = currentIteration();
          if (!iteration) return;
          if (this.definitionFor(event.metadata)?.setUp) this.inSetUp.add(iteration);
          const index = typeof event.metadata?.index === "number" ? event.metadata.index : -1;
          this.inStep.set(iteration, `${idOf(iteration)}\u0000${index}`);
          this.callsInStep.set(iteration, new Map());
        },
        onStepCompleted: ({ event }) => {
          const iteration = currentIteration();
          if (!iteration) return;
          const wasSetUp = this.inSetUp.delete(iteration);
          this.inStep.delete(iteration);
          const calls = this.callsInStep.get(iteration);
          this.callsInStep.delete(iteration);
          if (!iteration.timed) return;
          const failed = event.metadata?.status === "failed";
          const where = `${iteration.scenario} › ${event.step.keyword.trim()} ${event.step.text}`;
          if (failed && !this.failedSteps.has(iteration)) this.failedSteps.set(iteration, where);
          const definition = this.definitionFor(event.metadata);
          const index = typeof event.metadata?.index === "number" ? event.metadata.index : -1;
          const key = `${idOf(iteration)}\u0000${index}`;
          let entry = this.stepEntries.get(key);
          if (!entry) {
            entry = {
              scenario: iteration.scenario,
              ...(iteration.uri !== undefined ? { uri: iteration.uri } : {}),
              index,
              keyword: event.step.keyword.trim(),
              text: event.step.text,
              ...(definition ? { definition: definition.expression } : {}),
              setUp: definition?.setUp ?? false,
              latency: new LatencyHistogram(),
              parts: new Map(),
              errors: 0,
            };
            this.stepEntries.set(key, entry);
          }
          const duration = event.metadata?.durationMs;
          if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0) {
            entry.latency.record(duration);
            if (!wasSetUp && !entry.setUp) addParts(entry, duration, calls);
            if (definition) this.series?.step(definition.expression, duration);
          }
          if (failed) entry.errors += 1;
          const period = this.periodOf(iteration.period);
          if (period && definition && this.periods?.steps.has(definition.expression)) {
            const tally = tallyIn(period.steps, definition.expression);
            if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0) tally.latency.record(duration);
            if (failed) tally.errors += 1;
          }
        },
        onAttachment: ({ event }) => {
          if (event.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE) return;
          const iteration = currentIteration();
          if (!iteration) {
            this.unattributed += 1;
            return;
          }
          if (!iteration.timed || this.inSetUp.has(iteration)) return;
          const record = JSON.parse(event.body) as ExchangeRecord;
          const key = operationKey(record);
          let entry = this.operationEntries.get(key);
          if (!entry) {
            entry = { latency: new LatencyHistogram(), outcomes: new Map() };
            this.operationEntries.set(key, entry);
          }
          entry.latency.record(Math.max(0, record.durationMs));
          this.series?.operation(key, record.durationMs);
          const step = this.inStep.get(iteration);
          if (step !== undefined) {
            let calls = this.stepOperations.get(step);
            if (!calls) {
              calls = new Map();
              this.stepOperations.set(step, calls);
            }
            const call = calls.get(key) ?? { count: 0, totalMs: 0 };
            call.count += 1;
            call.totalMs += Math.max(0, record.durationMs);
            calls.set(key, call);
            const now = this.callsInStep.get(iteration);
            now?.set(key, (now.get(key) ?? 0) + Math.max(0, record.durationMs));
          }
          const outcome = record.status !== undefined ? String(record.status) : (record.error?.type ?? "no response");
          entry.outcomes.set(outcome, (entry.outcomes.get(outcome) ?? 0) + 1);
          const period = this.periodOf(iteration.period);
          if (period && this.periods?.operations.has(key)) {
            const tally = tallyIn(period.operations, key);
            tally.latency.record(Math.max(0, record.durationMs));
            if (isFailedOutcome(outcome)) tally.errors += 1;
          }
        },
      },
      { name: "autometa performance mode", ...(dispatcher ? { dispatcher } : {}) }
    );
  }

  /**
   * Records an iteration the driver completed. Call it from the driver's `onIteration`, which runs after the
   * iteration's events, so the step it failed in is known.
   */
  /** Counts one iteration, and returns the error group it failed into, if it failed. */
  recordIteration(done: CompletedIteration<LoadScenario, IterationResult>): string | undefined {
    const name = done.item.fullName;
    const id = loadScenarioId(done.item);
    let entry = this.scenarioEntries.get(id);
    if (!entry) {
      entry = {
        scenario: name,
        ...(done.item.uri !== undefined ? { uri: done.item.uri } : {}),
        latency: new LatencyHistogram(),
        service: new LatencyHistogram(),
        errors: 0,
        late: 0,
      };
      this.scenarioEntries.set(id, entry);
    }
    entry.latency.record(Math.max(0, done.latencyMs));
    entry.service.record(Math.max(0, done.serviceMs));
    if (done.late) entry.late += 1;
    this.series?.completed({ scenario: id, latencyMs: Math.max(0, done.latencyMs), failed: "error" in done.result });
    const period = this.periodOf(done.result.iteration.period);
    if (period) {
      let inPeriod = period.scenarios.get(id);
      if (!inPeriod) {
        inPeriod = {
          scenario: name,
          ...(done.item.uri !== undefined ? { uri: done.item.uri } : {}),
          latency: new LatencyHistogram(),
          errors: 0,
        };
        period.scenarios.set(id, inPeriod);
      }
      inPeriod.latency.record(Math.max(0, done.latencyMs));
      if ("error" in done.result) inPeriod.errors += 1;
    }
    if ("error" in done.result) {
      entry.errors += 1;
      const where = this.failedSteps.get(done.result.iteration) ?? name;
      const group = `${where}: ${errorSignature(done.result.error)}`;
      this.errorGroups.set(group, (this.errorGroups.get(group) ?? 0) + 1);
      return group;
    }
    return undefined;
  }

  /** Counts an arrival no virtual user was free for, in the period it was due. */
  recordDrop(period: string | undefined): void {
    const entry = this.periodOf(period);
    if (entry) entry.dropped += 1;
  }

  /**
   * The figures since the last drain, and starts afresh: what a worker sends the main process each second (PF26), which
   * adds them up with `mergeFigures`. An iteration still running is counted in the window it ends in.
   */
  drain(): LoadFigures {
    const figures = this.figures();
    this.scenarioEntries.clear();
    this.stepEntries.clear();
    this.operationEntries.clear();
    this.errorGroups.clear();
    this.stepOperations.clear();
    this.unattributed = 0;
    this.openPeriods();
    return figures;
  }

  figures(): LoadFigures {
    return {
      scenarios: [...this.scenarioEntries.values()].map((entry) => ({
        scenario: entry.scenario,
        ...(entry.uri !== undefined ? { uri: entry.uri } : {}),
        latency: entry.latency.toJSON(),
        service: entry.service.toJSON(),
        errors: entry.errors,
        late: entry.late,
      })),
      steps: inStepOrder([...this.stepEntries], ([, entry]) => entry).map(([stepKey, entry]) => ({
          scenario: entry.scenario,
          ...(entry.uri !== undefined ? { uri: entry.uri } : {}),
          index: entry.index,
          keyword: entry.keyword,
          text: entry.text,
          ...(entry.definition !== undefined ? { definition: entry.definition } : {}),
          setUp: entry.setUp,
          latency: entry.latency.toJSON(),
          totalMs: entry.latency.sum,
          meanMs: entry.latency.count > 0 ? entry.latency.sum / entry.latency.count : 0,
          operations: [...(this.stepOperations.get(stepKey) ?? [])].map(([key, call]) => ({ key, count: call.count, totalMs: call.totalMs })),
          ...(entry.parts.size > 0 ? { bucketParts: bucketPartsOf(entry.parts) } : {}),
          errors: entry.errors,
        })),
      operations: [...this.operationEntries].map(([key, entry]) => ({
        key,
        latency: entry.latency.toJSON(),
        outcomes: Object.fromEntries(entry.outcomes),
      })),
      errors: Object.fromEntries(this.errorGroups),
      unattributed: this.unattributed,
      ...(this.periodEntries.size > 0
        ? { periods: [...this.periodEntries].map(([name, entry]) => periodFiguresOf(name, entry)) }
        : {}),
    };
  }
}

/** Adds one run of a step to its bucket's parts: each call's time, and the rest as outside requests. */
function addParts(entry: StepEntry, durationMs: number, calls: ReadonlyMap<string, number> | undefined): void {
  const bucket = bucketOf(durationMs);
  let parts = entry.parts.get(bucket);
  if (!parts) {
    parts = { operations: new Map(), outsideMs: 0, stepMs: 0 };
    entry.parts.set(bucket, parts);
  }
  let inCalls = 0;
  for (const [key, ms] of calls ?? []) {
    parts.operations.set(key, (parts.operations.get(key) ?? 0) + ms);
    inCalls += ms;
  }
  // Calls made in parallel can take longer in all than the step: then nothing is outside them.
  parts.outsideMs += Math.max(0, durationMs - inCalls);
  parts.stepMs += durationMs;
}

const bucketPartsOf = (parts: StepEntry["parts"]): Record<string, BucketParts> =>
  Object.fromEntries(
    [...parts.keys()]
      .sort((a, b) => a - b)
      .map((bucket) => {
        const { operations, outsideMs, stepMs } = parts.get(bucket) as PartSums;
        return [String(bucket), { operations: Object.fromEntries(operations), outsideMs, stepMs }];
      })
  );
