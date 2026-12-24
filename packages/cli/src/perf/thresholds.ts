/**
 * A load's thresholds (design performance-mode PF27-PF29, Q-188): bounds on the run, a scenario, a step (pooled by its
 * definition's expression, wherever and however it is used) and an HTTP operation. Judged on the figures at the end of
 * the load; a failed one fails the command with exit code 8, the code of a gate that failed (D-33). With none declared,
 * the run's error rate must stay below 1%.
 */
import { keepsWithin, perfMetricKind, readPerfBound, type PerfBound, type PerfConfig } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";

import { LatencyHistogram, type LatencyHistogramJSON } from "./histogram";
import { loadScenarioId } from "./load-runtime";
import type { LoadOutcome } from "./run-load";
import { formatMs } from "./summary";

/** A threshold names a scenario or a step the load does not have. Exit code 2. */
export const AM3606 = "AM3606";
/** A scenario threshold names a full name two features share: it must say which, as `"<uri>: <full name>"`. */
export const AM3609 = "AM3609";

/** The exit code of a load whose thresholds failed: a gate that failed (D-33). */
export const THRESHOLDS_FAILED_EXIT_CODE = 8;

export type Thresholds = NonNullable<PerfConfig["thresholds"]>;

/** The thresholds when the environment declares none (Q-188 item 3). */
export const DEFAULT_THRESHOLDS: Thresholds = { run: { errorRate: "< 1%" } };

export type ThresholdTarget = "run" | "scenario" | "step" | "operation";

export interface ThresholdResult {
  readonly target: ThresholdTarget;
  /** The scenario's full name, step expression or operation key; absent for the run. */
  readonly name?: string;
  /** A scenario's feature file, resolved from its name or its qualified form, so a reader never has to guess. */
  readonly uri?: string;
  readonly bound: PerfBound;
  /** The figure in the metric's unit, or `undefined` when nothing was measured. */
  readonly measured?: number;
  readonly passed: boolean;
}

/** The figures of one thing a threshold bounds. */
interface Measured {
  readonly latency: LatencyHistogram;
  readonly count: number;
  readonly errors: number;
  readonly rate?: number;
  readonly dropped?: number;
}

const PERCENTILES: Readonly<Record<string, number>> = { p50: 50, p90: 90, p95: 95, p99: 99, "p99.9": 99.9 };

const figureOf = (metric: string, measured: Measured | undefined): number | undefined => {
  if (measured === undefined || measured.count === 0) return undefined;
  const percentile = PERCENTILES[metric];
  if (percentile !== undefined) return measured.latency.percentile(percentile);
  switch (metric) {
    case "max":
      return measured.latency.summary().max;
    case "mean":
      return measured.latency.summary().mean;
    case "errors":
      return measured.errors;
    case "errorRate":
      return measured.errors / measured.count;
    case "rate":
      return measured.rate;
    case "dropped":
      return measured.dropped ?? 0;
    default:
      return undefined;
  }
};

const merged = (histograms: readonly LatencyHistogramJSON[]): LatencyHistogram =>
  histograms.reduce((all, json) => all.merge(LatencyHistogram.fromJSON(json)), new LatencyHistogram());

/** A call that ended without a 1xx to 3xx status counts as an error. */
const isFailedOutcome = (outcome: string): boolean => !/^[123]\d\d$/u.test(outcome);

export function evaluateThresholds(
  thresholds: Thresholds | undefined,
  outcome: Extract<LoadOutcome, { kind: "ran" }>
): ThresholdResult[] {
  const declared = thresholds ?? DEFAULT_THRESHOLDS;
  const { figures } = outcome;
  const seconds = outcome.wallMs / 1000;
  // A scenario's rate is over the time it was run: in a load with groups, its group's measured time.
  const secondsOf = (scenario: { readonly scenario: string; readonly uri?: string }): number => {
    const id = loadScenarioId({ uri: scenario.uri, fullName: scenario.scenario });
    const group = outcome.groups?.find((each) => each.scenarios.includes(id));
    return group ? (group.endMs - group.startMs) / 1000 : seconds;
  };
  const results: ThresholdResult[] = [];
  const judge = (
    target: ThresholdTarget,
    name: string | undefined,
    bounds: Record<string, unknown>,
    measured: Measured | undefined,
    uri?: string
  ) => {
    for (const [metric, raw] of Object.entries(bounds)) {
      const bound = readPerfBound(metric, raw as Parameters<typeof readPerfBound>[1]);
      const figure = figureOf(metric, measured);
      results.push({
        target,
        ...(name !== undefined ? { name } : {}),
        ...(uri !== undefined ? { uri } : {}),
        bound,
        ...(figure !== undefined ? { measured: figure } : {}),
        passed: figure !== undefined && keepsWithin(bound, figure),
      });
    }
  };

  if (declared.run) {
    const errors = figures.scenarios.reduce((sum, scenario) => sum + scenario.errors, 0);
    judge("run", undefined, declared.run, {
      latency: merged(figures.scenarios.map((scenario) => scenario.latency)),
      count: outcome.iterations,
      errors,
      rate: seconds > 0 ? outcome.iterations / seconds : 0,
      dropped: outcome.arrivals?.dropped ?? 0,
    });
  }
  for (const [written, bounds] of Object.entries(declared.scenarios ?? {})) {
    // The plan refused an ambiguous name before the load started (AM3609): here it can only be one or none.
    const resolved = resolveScenario(written, figures.scenarios.map(({ scenario, uri }) => ({ fullName: scenario, ...(uri ? { uri } : {}) })));
    const named = resolved === "ambiguous" ? undefined : resolved;
    const scenario = named && figures.scenarios.find((candidate) => candidate.scenario === named.fullName && candidate.uri === named.uri);
    judge(
      "scenario",
      named?.fullName ?? written,
      bounds,
      scenario && {
        latency: LatencyHistogram.fromJSON(scenario.latency),
        count: scenario.latency.count,
        errors: scenario.errors,
        rate: secondsOf(scenario) > 0 ? scenario.latency.count / secondsOf(scenario) : 0,
      },
      named?.uri
    );
  }
  for (const [expression, bounds] of Object.entries(declared.steps ?? {})) {
    const uses = figures.steps.filter((step) => step.definition === expression);
    judge(
      "step",
      expression,
      bounds,
      uses.length === 0
        ? undefined
        : {
            latency: merged(uses.map((step) => step.latency)),
            count: uses.reduce((sum, step) => sum + step.latency.count, 0),
            errors: uses.reduce((sum, step) => sum + step.errors, 0),
          }
    );
  }
  for (const [key, bounds] of Object.entries(declared.operations ?? {})) {
    const operation = figures.operations.find((candidate) => candidate.key === key);
    const outcomes = Object.entries(operation?.outcomes ?? {});
    judge(
      "operation",
      key,
      bounds,
      operation && {
        latency: LatencyHistogram.fromJSON(operation.latency),
        count: outcomes.reduce((sum, [, count]) => sum + count, 0),
        errors: outcomes.filter(([status]) => isFailedOutcome(status)).reduce((sum, [, count]) => sum + count, 0),
      }
    );
  }
  return results;
}

/** A scenario of the mix as a threshold may name it: its full name, and its feature's file when known. */
export interface NamedScenario {
  readonly fullName: string;
  readonly uri?: string;
}

/** The qualified form of a scenario's name, which always names one: `"features/orders.feature: Order a coffee"`. */
export const qualifiedName = (scenario: NamedScenario): string =>
  scenario.uri === undefined ? scenario.fullName : `${scenario.uri}: ${scenario.fullName}`;

const sameScenario = (a: NamedScenario, b: NamedScenario): boolean => a.fullName === b.fullName && a.uri === b.uri;

/**
 * The one scenario a threshold's name means: by full name when one feature has it, else by the qualified form. Two
 * features with the name make it `"ambiguous"`; nothing with it, `undefined`.
 */
export function resolveScenario(written: string, scenarios: readonly NamedScenario[]): NamedScenario | "ambiguous" | undefined {
  const byName = scenarios.filter((scenario) => scenario.fullName === written);
  const distinct = byName.filter((scenario, at) => byName.findIndex((other) => sameScenario(other, scenario)) === at);
  if (distinct.length > 1) return "ambiguous";
  if (distinct[0]) return distinct[0];
  return scenarios.find((scenario) => scenario.uri !== undefined && qualifiedName(scenario) === written);
}

/** What a threshold may name, known before the load starts. */
export interface ThresholdNames {
  /** The scenarios of the mix, by full name and feature file. */
  readonly scenarios: readonly NamedScenario[];
  /** The expressions of the step definitions the load's scenarios use. */
  readonly steps: readonly string[];
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/**
 * Refuses a threshold on a scenario or a step the load does not have, before it starts: a name that does not match would
 * fail at the end of a long load for a typo. Operations are known only once called, so a bound on one that no call reached
 * fails at the end instead.
 */
export function checkThresholdNames(thresholds: Thresholds | undefined, names: ThresholdNames): void {
  for (const name of Object.keys(thresholds?.scenarios ?? {})) {
    const resolved = resolveScenario(name, names.scenarios);
    if (resolved === "ambiguous") {
      const twins = names.scenarios.filter((scenario) => scenario.fullName === name);
      throw new DiagnosticError(
        AM3609,
        `perf.thresholds.scenarios names "${name}", which two features have: ${twins.map((twin) => twin.uri ?? "?").join(" and ")}. ` +
          `Say which, as "<file>: <full name>": ${quoted(twins.map(qualifiedName))}.`,
        { exitCode: 2 }
      );
    }
    if (resolved === undefined) {
      const fullNames = [...new Set(names.scenarios.map((scenario) => scenario.fullName))];
      throw new DiagnosticError(
        AM3606,
        `perf.thresholds.scenarios names "${name}", which is not a scenario of the load. Name one as the summary shows it: ${quoted(fullNames)}.`,
        { exitCode: 2 }
      );
    }
  }
  for (const expression of Object.keys(thresholds?.steps ?? {})) {
    if (!names.steps.includes(expression)) {
      throw new DiagnosticError(
        AM3606,
        `perf.thresholds.steps names "${expression}", which is not the expression of a step definition the load uses. ` +
          `A step is named by its definition's expression, as written in the step file: ${quoted(names.steps)}.`,
        { exitCode: 2 }
      );
    }
  }
}

const formatFigure = (metric: string, figure: number | undefined): string => {
  if (figure === undefined) return "nothing was measured";
  switch (perfMetricKind(metric)) {
    case "time":
      return formatMs(figure);
    case "percentage":
      return `${(figure * 100).toFixed(1)}%`;
    case "rate":
      return `${figure.toFixed(1)} a second`;
    default:
      return String(figure);
  }
};

const subjectOf = (result: ThresholdResult): string => (result.target === "run" ? "run" : `${result.target} "${result.name ?? ""}"`);

/** One threshold and what was measured: `run errorRate < 1%  (0.4%)`. */
export const describeResult = (result: ThresholdResult): string =>
  `${subjectOf(result)} ${result.bound.metric} ${result.bound.text}  (${formatFigure(result.bound.metric, result.measured)})`;

/** Whether any bound says `stopOnFail`: whether the load needs watching while it runs. */
export const stopsOnFail = (thresholds: Thresholds | undefined): boolean =>
  [thresholds?.run ?? {}, ...Object.values(thresholds?.scenarios ?? {}), ...Object.values(thresholds?.steps ?? {}), ...Object.values(thresholds?.operations ?? {})].some(
    (bounds) => Object.values(bounds).some((bound) => typeof bound === "object" && bound.stopOnFail !== undefined && bound.stopOnFail !== false)
  );

/** A bound with `stopOnFail` that stopped the load, and how long it had failed on every check. */
export interface StoppingThreshold {
  readonly result: ThresholdResult;
  readonly failingMs: number;
}

/**
 * The `stopOnFail` rule (D-207, PF28), as a function to call once a second with the figures so far: each bound is
 * checked once its `delay` has passed, and the load stops when one has failed on every check for its `hold`. A check
 * it passes, or one with nothing measured yet, starts its count again, so one slow second never stops a load.
 */
export function createStopCheck(thresholds: Thresholds | undefined): (soFar: Extract<LoadOutcome, { kind: "ran" }>) => StoppingThreshold | undefined {
  // When each bound, by its place in the results, began to fail on every check.
  const failingSince = new Map<number, number>();
  return (soFar) => {
    let stop: StoppingThreshold | undefined;
    evaluateThresholds(thresholds, soFar).forEach((result, index) => {
      if (!result.bound.stopOnFail || soFar.wallMs < result.bound.delayMs) return;
      if (result.measured === undefined || result.passed) {
        failingSince.delete(index);
        return;
      }
      const since = failingSince.get(index) ?? soFar.wallMs;
      failingSince.set(index, since);
      const failingMs = soFar.wallMs - since;
      if (stop === undefined && failingMs >= result.bound.holdMs) stop = { result, failingMs };
    });
    return stop;
  };
}

/** The thresholds as the summary prints them: one line each, then how many failed when any did. */
export function thresholdLines(results: readonly ThresholdResult[]): string[] {
  if (results.length === 0) return [];
  const lines = ["Thresholds"];
  for (const result of results) {
    lines.push(`  ${result.passed ? "✓" : "✗"} ${describeResult(result)}`);
  }
  const failed = results.filter((result) => !result.passed).length;
  if (failed > 0) lines.push(`${failed} of ${results.length} thresholds failed.`);
  return lines;
}
