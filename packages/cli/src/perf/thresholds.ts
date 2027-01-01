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
import { isFailedOutcome, type PeriodFigures } from "./measurements";
import { periodAt, type LoadPeriod } from "./periods";
import type { LoadOutcome } from "./outcome";
import { formatMs } from "./summary";

/** A threshold names a scenario, a step or a period the load does not have. Exit code 2. */
export const AM3606 = "AM3606";
/** A scenario threshold names a full name two features share: it must say which, as `"<uri>: <full name>"`. */
export const AM3609 = "AM3609";

/** The exit code of a load whose thresholds failed: a gate that failed (D-33). */
export const THRESHOLDS_FAILED_EXIT_CODE = 8;

export type Thresholds = NonNullable<PerfConfig["thresholds"]>;
/** The bounds of the load, or of one of its periods. */
type Bounds = Omit<Thresholds, "periods">;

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
  /** The period whose figures it was judged on (PF55); absent for the load's own. */
  readonly period?: string;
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
  if (measured === undefined) return undefined;
  // Arrivals dropped are counted whether or not any iteration completed: a load that dropped them all dropped them.
  if (metric === "dropped") return measured.dropped;
  if (measured.count === 0) return undefined;
  const percentile = PERCENTILES[metric];
  if (percentile !== undefined) return measured.latency.percentile(percentile);
  switch (metric) {
    case "max":
      return measured.latency.max;
    case "mean":
      return measured.latency.mean;
    case "errors":
      return measured.errors;
    case "errorRate":
      return measured.errors / measured.count;
    case "rate":
      return measured.rate;
    default:
      return undefined;
  }
};

const merged = (histograms: readonly LatencyHistogramJSON[]): LatencyHistogram =>
  histograms.reduce((all, json) => all.merge(LatencyHistogram.fromJSON(json)), new LatencyHistogram());

/** What one set of bounds is judged on: the load's figures, or a period's. */
interface Judged {
  readonly period?: string;
  run(): Measured;
  scenario(named: NamedScenario): Measured | undefined;
  step(expression: string): Measured | undefined;
  operation(key: string): Measured | undefined;
}

type Ran = Extract<LoadOutcome, { kind: "ran" }>;

/** A stretch of the load's clock. */
interface Span {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The group that ran a scenario, if the load says. */
const groupOf = (outcome: Ran, scenario: { readonly scenario: string; readonly uri?: string }) => {
  const id = loadScenarioId({ uri: scenario.uri, fullName: scenario.scenario });
  return outcome.groups?.find((each) => each.scenarios.includes(id));
};

const perSecond = (count: number, seconds: number): number => (seconds > 0 ? count / seconds : 0);

/** The whole load's figures. */
function wholeLoad(outcome: Ran): Judged {
  const { figures } = outcome;
  const seconds = outcome.wallMs / 1000;
  return {
    run: () => ({
      latency: merged(figures.scenarios.map((scenario) => scenario.latency)),
      count: outcome.iterations,
      errors: figures.scenarios.reduce((sum, scenario) => sum + scenario.errors, 0),
      rate: perSecond(outcome.iterations, seconds),
      dropped: outcome.arrivals?.dropped ?? 0,
    }),
    scenario: (named) => {
      const scenario = figures.scenarios.find((each) => each.scenario === named.fullName && each.uri === named.uri);
      if (!scenario) return undefined;
      // A scenario's rate is over the time it was run: in a load with groups, its group's measured time.
      const group = groupOf(outcome, scenario);
      return {
        latency: LatencyHistogram.fromJSON(scenario.latency),
        count: scenario.latency.count,
        errors: scenario.errors,
        rate: perSecond(scenario.latency.count, group ? (group.endMs - group.startMs) / 1000 : seconds),
      };
    },
    step: (expression) => {
      const uses = figures.steps.filter((step) => step.definition === expression);
      if (uses.length === 0) return undefined;
      return {
        latency: merged(uses.map((step) => step.latency)),
        count: uses.reduce((sum, step) => sum + step.latency.count, 0),
        errors: uses.reduce((sum, step) => sum + step.errors, 0),
      };
    },
    operation: (key) => {
      const operation = figures.operations.find((candidate) => candidate.key === key);
      if (!operation) return undefined;
      const outcomes = Object.entries(operation.outcomes);
      return {
        latency: LatencyHistogram.fromJSON(operation.latency),
        count: outcomes.reduce((sum, [, count]) => sum + count, 0),
        errors: outcomes.filter(([status]) => isFailedOutcome(status)).reduce((sum, [, count]) => sum + count, 0),
      };
    },
  };
}

/**
 * How long of `period` was measured, in seconds: what a rate in it is over. That is the time any group was measured in
 * it, so neither a gap between groups nor a group never reached (whose span is empty, at its planned start) counts.
 */
const secondsWithin = (period: Span, spans: readonly { readonly startMs: number; readonly endMs: number }[]): number => {
  if (spans.length === 0) return (period.toMs - period.fromMs) / 1000;
  const clipped = spans
    .map((span) => ({ from: Math.max(period.fromMs, span.startMs), to: Math.min(period.toMs, span.endMs) }))
    .filter((span) => span.to > span.from)
    .sort((one, other) => one.from - other.from);
  let measuredMs = 0;
  let reached = -Infinity;
  for (const span of clipped) {
    const from = Math.max(span.from, reached);
    if (span.to > from) measuredMs += span.to - from;
    reached = Math.max(reached, span.to);
  }
  return measuredMs / 1000;
};

const tallied = (
  entry: { readonly latency: LatencyHistogramJSON; readonly errors: number } | undefined
): Measured | undefined =>
  entry && { latency: LatencyHistogram.fromJSON(entry.latency), count: entry.latency.count, errors: entry.errors };

/** One period's figures (PF55). A period nothing was due in has none, so its bounds are not measured. */
function onePeriod(name: string, outcome: Ran, window: LoadPeriod | undefined): Judged {
  const figures: PeriodFigures | undefined = outcome.figures.periods?.find((each) => each.name === name);
  const rateOf = (count: number, spans: NonNullable<Ran["groups"]>): number =>
    window ? perSecond(count, secondsWithin(window, spans)) : 0;
  return {
    period: name,
    run: () => {
      const scenarios = figures?.scenarios ?? [];
      const count = scenarios.reduce((sum, scenario) => sum + scenario.latency.count, 0);
      return {
        latency: merged(scenarios.map((scenario) => scenario.latency)),
        count,
        errors: scenarios.reduce((sum, scenario) => sum + scenario.errors, 0),
        rate: rateOf(count, outcome.groups ?? []),
        // A period's drops are measured once the load reached it: the load keeps an entry for every declared period from
        // the start, so an entry alone does not say so. One the load stopped before measured nothing, drops included.
        ...(figures && (figures.dropped > 0 || (window !== undefined && secondsWithin(window, outcome.groups ?? []) > 0))
          ? { dropped: figures.dropped }
          : {}),
      };
    },
    scenario: (named) => {
      const scenario = figures?.scenarios.find((each) => each.scenario === named.fullName && each.uri === named.uri);
      const group = scenario && groupOf(outcome, scenario);
      const measured = tallied(scenario);
      return measured && { ...measured, rate: rateOf(measured.count, group ? [group] : []) };
    },
    step: (expression) => tallied(figures?.steps.find((each) => each.definition === expression)),
    operation: (key) => tallied(figures?.operations.find((each) => each.key === key)),
  };
}

/**
 * The load's bounds, judged on its figures, then each period's (PF55), judged on that period's alone. `periods` are the
 * load's, for the time each was open.
 */
export function evaluateThresholds(
  thresholds: Thresholds | undefined,
  outcome: Ran,
  periods: readonly LoadPeriod[] = []
): ThresholdResult[] {
  const declared = thresholds ?? DEFAULT_THRESHOLDS;
  // What a scenario threshold's name means is the same for every period: the load's scenarios that ran.
  const ran = outcome.figures.scenarios.map(({ scenario, uri }) => ({ fullName: scenario, ...(uri ? { uri } : {}) }));
  const results: ThresholdResult[] = [];
  const judge = (bounds: Bounds, on: Judged): void => {
    const one = (
      target: ThresholdTarget,
      name: string | undefined,
      metrics: Record<string, unknown>,
      measured: Measured | undefined,
      uri?: string
    ): void => {
      for (const [metric, raw] of Object.entries(metrics)) {
        const bound = readPerfBound(metric, raw as Parameters<typeof readPerfBound>[1]);
        const figure = figureOf(metric, measured);
        results.push({
          target,
          ...(name !== undefined ? { name } : {}),
          ...(uri !== undefined ? { uri } : {}),
          bound,
          ...(figure !== undefined ? { measured: figure } : {}),
          passed: figure !== undefined && keepsWithin(bound, figure),
          ...(on.period !== undefined ? { period: on.period } : {}),
        });
      }
    };
    if (bounds.run) one("run", undefined, bounds.run, on.run());
    for (const [written, metrics] of Object.entries(bounds.scenarios ?? {})) {
      // The plan refused an ambiguous name before the load started (AM3609): here it can only be one or none.
      const resolved = resolveScenario(written, ran);
      const named = resolved === "ambiguous" ? undefined : resolved;
      one("scenario", named?.fullName ?? written, metrics, named && on.scenario(named), named?.uri);
    }
    for (const [expression, metrics] of Object.entries(bounds.steps ?? {})) one("step", expression, metrics, on.step(expression));
    for (const [key, metrics] of Object.entries(bounds.operations ?? {})) one("operation", key, metrics, on.operation(key));
  };

  judge(declared, wholeLoad(outcome));
  for (const [name, bounds] of Object.entries(declared.periods ?? {})) {
    judge(bounds, onePeriod(name, outcome, periods.find((period) => period.name === name)));
  }
  return results;
}

/** A scenario of the mix as a threshold may name it: its full name, and its feature's file when known. */
export interface NamedScenario {
  readonly fullName: string;
  readonly uri?: string;
}

/** The qualified form of a scenario's name, which always names one: `"features/orders.feature: Ordering › Order a coffee"`. */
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
  /** The names of `perf.periods`. Default: none. */
  readonly periods?: readonly string[];
}

const quoted = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(", ");

/** Refuses the names under one set of bounds, said as the path they were written under. */
function checkBoundNames(bounds: Bounds | undefined, at: string, names: ThresholdNames): void {
  for (const name of Object.keys(bounds?.scenarios ?? {})) {
    const resolved = resolveScenario(name, names.scenarios);
    if (resolved === "ambiguous") {
      const twins = names.scenarios.filter((scenario) => scenario.fullName === name);
      throw new DiagnosticError(
        AM3609,
        `${at}.scenarios names "${name}", which two features have: ${twins.map((twin) => twin.uri ?? "?").join(" and ")}. ` +
          `Say which, as "<file>: <full name>": ${quoted(twins.map(qualifiedName))}.`,
        { exitCode: 2 }
      );
    }
    if (resolved === undefined) {
      const fullNames = [...new Set(names.scenarios.map((scenario) => scenario.fullName))];
      throw new DiagnosticError(
        AM3606,
        `${at}.scenarios names "${name}", which is not a scenario of the load. Name one as the summary shows it: ${quoted(fullNames)}.`,
        { exitCode: 2 }
      );
    }
  }
  for (const expression of Object.keys(bounds?.steps ?? {})) {
    if (!names.steps.includes(expression)) {
      throw new DiagnosticError(
        AM3606,
        `${at}.steps names "${expression}", which is not the expression of a step definition the load uses. ` +
          `A step is named by its definition's expression, as written in the step file: ${quoted(names.steps)}.`,
        { exitCode: 2 }
      );
    }
  }
}

/**
 * Refuses a threshold on a scenario, a step or a period the load does not have, before it starts: a name that does not
 * match would fail at the end of a long load for a typo. Operations are known only once called, so a bound on one that no
 * call reached fails at the end instead.
 */
export function checkThresholdNames(thresholds: Thresholds | undefined, names: ThresholdNames): void {
  checkBoundNames(thresholds, "perf.thresholds", names);
  const declared = names.periods ?? [];
  for (const [name, bounds] of Object.entries(thresholds?.periods ?? {})) {
    if (!declared.includes(name)) {
      throw new DiagnosticError(
        AM3606,
        `perf.thresholds.periods names "${name}", which is not a period of perf.periods` +
          (declared.length > 0 ? `. Name one it declares: ${quoted(declared)}.` : ", and perf.periods declares none."),
        { exitCode: 2 }
      );
    }
    checkBoundNames(bounds, `perf.thresholds.periods.${name}`, names);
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

/** One threshold and what was measured: `run errorRate < 1%  (0.4%)`, or `… p95 < 500ms in busy  (612 ms)`. */
export const describeResult = (result: ThresholdResult): string => {
  const within = result.period === undefined ? "" : ` in ${result.period}`;
  return `${subjectOf(result)} ${result.bound.metric} ${result.bound.text}${within}  (${formatFigure(result.bound.metric, result.measured)})`;
};

/** Whether any bound says `stopOnFail`: whether the load needs watching while it runs. */
export const stopsOnFail = (thresholds: Thresholds | undefined): boolean =>
  [thresholds, ...Object.values(thresholds?.periods ?? {})]
    .flatMap((each) => [
      each?.run ?? {},
      ...Object.values(each?.scenarios ?? {}),
      ...Object.values(each?.steps ?? {}),
      ...Object.values(each?.operations ?? {}),
    ])
    .some((bounds) =>
      Object.values(bounds).some((bound) => typeof bound === "object" && bound.stopOnFail !== undefined && bound.stopOnFail !== false)
    );

/** A bound with `stopOnFail` that stopped the load, and how long it had failed on every check. */
export interface StoppingThreshold {
  readonly result: ThresholdResult;
  readonly failingMs: number;
}

/**
 * The `stopOnFail` rule (D-207, PF28), as a function to call once a second with the figures so far: each bound is
 * checked once its `delay` has passed, and the load stops when one has failed on every check for its `hold`. A check
 * it passes, or one with nothing measured yet, starts its count again, so one slow second never stops a load. A period's
 * bound is checked only while its period is open (PF55), and its `delay` is counted from the period's start.
 */
export function createStopCheck(
  thresholds: Thresholds | undefined,
  periods: readonly LoadPeriod[] = []
): (soFar: Ran) => StoppingThreshold | undefined {
  // When each bound, by its place in the results, began to fail on every check.
  const failingSince = new Map<number, number>();
  return (soFar) => {
    let stop: StoppingThreshold | undefined;
    const at = soFar.clockMs;
    const open = (name: string): boolean => at !== undefined && periodAt(periods, at) === name;
    /** How long the bound has been checked for: the load's measured time, or a period's since it opened. */
    const checkedFor = (period: string | undefined): number =>
      period === undefined ? soFar.wallMs : (at as number) - (periods.find((each) => each.name === period) as LoadPeriod).fromMs;
    evaluateThresholds(thresholds, soFar, periods).forEach((result, index) => {
      if (!result.bound.stopOnFail) return;
      if (result.period !== undefined && !open(result.period)) return;
      if (checkedFor(result.period) < result.bound.delayMs) return;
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
