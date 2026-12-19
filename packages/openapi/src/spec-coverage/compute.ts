import { isObject } from "../json";
import type { SpecHandle } from "../spec";
import {
  COVERAGE_VERSION,
  type CoverageFinding,
  type CoverageGate,
  type CoverageGateConfig,
  type CoverageMeasure,
  type GateFailOn,
  type GateMeasure,
  type CoverageObservation,
  type CoverageReport,
  type CoverageTagGroup,
  type CoverageScenario,
  type CoverageScenarioRef,
  type CoverageSkipped,
  type OperationCoverage,
  type OperationState,
  type StatusCoverage,
  type UndeclaredStatus,
} from "./types";

export interface ComputeCoverageOptions {
  /** How many run streams the observations came from, for the report's `inputs`. */
  readonly sources?: number | undefined;
  /** Thresholds and `failOn` to evaluate; the outcome is the report's `gate`. */
  readonly gate?: CoverageGateConfig | undefined;
}

const measure = (covered: number, total: number): CoverageMeasure => ({
  covered,
  total,
  percent: total === 0 ? null : Math.round((covered / total) * 1000) / 10,
});

/** The key two observations of one scenario share, across workers, retries and shards. */
const scenarioKey = (scenario: CoverageScenario): string => `${scenario.uri ?? ""}\u0000${scenario.name}`;

const compareRefs = (a: CoverageScenarioRef, b: CoverageScenarioRef): number =>
  (a.uri ?? "").localeCompare(b.uri ?? "") || a.name.localeCompare(b.name);

/** A running tally of exchanges and the scenarios that made them. */
class Tally {
  exchanges = 0;
  readonly scenarios = new Map<string, CoverageScenario>();
  readonly steps = new Set<string>();

  add(observation: CoverageObservation): void {
    this.exchanges += 1;
    if (observation.scenario) this.scenarios.set(scenarioKey(observation.scenario), observation.scenario);
    if (observation.exchange.step) this.steps.add(observation.exchange.step.text);
  }

  refs(): CoverageScenarioRef[] {
    return [...this.scenarios.values()]
      .map((scenario) => ({ name: scenario.name, ...(scenario.uri !== undefined ? { uri: scenario.uri } : {}) }))
      .sort(compareRefs);
  }
}

/** The status key a response status falls under: `"200"`, `"4XX"`. */
const classOf = (status: number): string => `${Math.floor(status / 100)}XX`;

/** The condition key a declared status goes by: a code stays as it is, a class (`4xx`) is upper case; `default` is not a condition. */
const conditionOf = (declared: string): string | undefined => {
  const status = declared.trim().toUpperCase();
  if (status === "DEFAULT") return undefined;
  return /^[1-5]XX$/.test(status) || /^[1-5][0-9][0-9]$/.test(status) ? status : undefined;
};

/**
 * Coverage of `spec` from the exchanges of one or more runs (design 7.1, 7.4).
 *
 * - **Conditions.** One per operation, and one per declared status of each operation. A class such
 *   as `4XX` is one condition, covered by any 4xx status; `default` is not a target, so it
 *   declares no condition. An exchange that ended without a response covers the operation only.
 * - **Merging.** Observations from any number of workers, shards and runs are one list. Only those
 *   whose `specHash` is this spec's hash count; others are reported under `skipped`, so a report
 *   never mixes two versions of a spec. A condition is covered once however many attempts or
 *   exchanges reached it.
 * - **Findings.** Exchanges the spec does not describe (`undocumented`), matches that needed the
 *   tie-break (`ambiguous`), and statuses an operation does not declare (`undeclared-status`).
 *
 * Pure: the same observations give the same report, in the spec's operation order.
 */
export const computeCoverage = (
  spec: SpecHandle,
  observations: readonly CoverageObservation[],
  options: ComputeCoverageOptions = {}
): CoverageReport => {
  const known = new Set(spec.operations.map((operation) => operation.id));
  const byOperation = new Map<string, CoverageObservation[]>();
  const undocumented = new Map<string, { method: string; template: string | undefined; tally: Tally }>();
  const ambiguous = new Map<string, { template: string; tally: Tally }>();
  const otherSpecs = new Map<string, { spec: string | undefined; specHash: string; exchanges: number }>();
  const scenarios = new Set<string>();
  let withoutSpec = 0;
  let counted = 0;

  for (const observation of observations) {
    const { exchange } = observation;
    if (exchange.specHash === undefined) {
      withoutSpec += 1;
      continue;
    }
    if (exchange.specHash !== spec.hash) {
      const other = otherSpecs.get(exchange.specHash) ?? { spec: exchange.spec, specHash: exchange.specHash, exchanges: 0 };
      other.exchanges += 1;
      otherSpecs.set(exchange.specHash, other);
      continue;
    }
    counted += 1;
    if (observation.scenario) scenarios.add(scenarioKey(observation.scenario));
    const operationId = exchange.operationId;
    if (exchange.match !== "undocumented" && operationId !== undefined && known.has(operationId)) {
      const bucket = byOperation.get(operationId);
      if (bucket) bucket.push(observation);
      else byOperation.set(operationId, [observation]);
      if (exchange.ambiguous) {
        const entry = ambiguous.get(operationId) ?? { template: exchange.template ?? "", tally: new Tally() };
        entry.tally.add(observation);
        ambiguous.set(operationId, entry);
      }
      continue;
    }
    const method = exchange.method.toUpperCase();
    const key = `${method} ${exchange.template ?? ""}`;
    const entry = undocumented.get(key) ?? { method, template: exchange.template, tally: new Tally() };
    entry.tally.add(observation);
    undocumented.set(key, entry);
  }

  const findings: CoverageFinding[] = [];
  const operations: OperationCoverage[] = [];
  let operationsCovered = 0;
  let statusesCovered = 0;
  let statusesTotal = 0;

  for (const operation of spec.operations) {
    const seen = byOperation.get(operation.id) ?? [];
    const declared = new Map<string, { status: string; exchanges: number; seenSet: Set<number> }>();
    let hasDefault = false;
    for (const response of operation.responses) {
      const condition = conditionOf(response.status);
      if (condition === undefined) {
        hasDefault = hasDefault || response.status.trim().toLowerCase() === "default";
        continue;
      }
      declared.set(condition, { status: condition, exchanges: 0, seenSet: new Set() });
    }

    const undeclaredTallies = new Map<number, { exchanges: number; tally: Tally }>();
    const tally = new Tally();
    for (const observation of seen) {
      tally.add(observation);
      const status = observation.exchange.status;
      if (status === undefined) continue;
      const condition = declared.get(String(status)) ?? declared.get(classOf(status));
      // A status covers its own condition and its class's, when the spec declares both (a 404 and a 4XX are two conditions).
      for (const key of new Set([String(status), classOf(status)])) {
        const entry = declared.get(key);
        if (entry) {
          entry.exchanges += 1;
          entry.seenSet.add(status);
        }
      }
      if (!condition && !hasDefault) {
        const entry = undeclaredTallies.get(status) ?? { exchanges: 0, tally: new Tally() };
        entry.exchanges += 1;
        entry.tally.add(observation);
        undeclaredTallies.set(status, entry);
      }
    }

    const statuses: StatusCoverage[] = [...declared.values()].map((entry) => ({
      status: entry.status,
      covered: entry.seenSet.size > 0,
      exchanges: entry.exchanges,
      seen: [...entry.seenSet].sort((a, b) => a - b),
    }));
    const undeclaredStatuses: UndeclaredStatus[] = [...undeclaredTallies.entries()]
      .map(([status, entry]) => ({ status, exchanges: entry.exchanges }))
      .sort((a, b) => a.status - b.status);
    for (const [status, entry] of [...undeclaredTallies.entries()].sort((a, b) => a[0] - b[0])) {
      findings.push({
        kind: "undeclared-status",
        operationId: operation.id,
        status,
        exchanges: entry.exchanges,
        scenarios: entry.tally.refs(),
      });
    }

    const coveredStatuses = statuses.filter((entry) => entry.covered).length;
    statusesTotal += statuses.length;
    statusesCovered += coveredStatuses;
    const hit = seen.length > 0;
    if (hit) operationsCovered += 1;
    const state: OperationState = !hit ? "not-hit" : coveredStatuses === statuses.length ? "full" : "partial";
    operations.push({
      id: operation.id,
      method: operation.method.toUpperCase(),
      path: operation.path,
      tags: operation.tags,
      deprecated: operation.deprecated,
      state,
      exchanges: tally.exchanges,
      scenarios: tally.scenarios.size,
      statuses,
      undeclaredStatuses,
    });
  }

  for (const entry of [...undocumented.values()].sort(
    (a, b) => (a.template ?? "").localeCompare(b.template ?? "") || a.method.localeCompare(b.method)
  )) {
    findings.push({
      kind: "undocumented",
      method: entry.method,
      ...(entry.template !== undefined ? { template: entry.template } : {}),
      exchanges: entry.tally.exchanges,
      scenarios: entry.tally.refs(),
      steps: [...entry.tally.steps].sort(),
    });
  }
  for (const [operationId, entry] of [...ambiguous.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    findings.push({
      kind: "ambiguous",
      operationId,
      template: entry.template,
      exchanges: entry.tally.exchanges,
      scenarios: entry.tally.refs(),
    });
  }

  const skipped: CoverageSkipped = {
    otherSpecs: [...otherSpecs.values()].sort((a, b) => a.specHash.localeCompare(b.specHash)),
    withoutSpec,
  };

  const measures = { operations: measure(operationsCovered, spec.operations.length), statuses: measure(statusesCovered, statusesTotal) };
  const sorted = sortFindings(findings);
  const gate = options.gate ? evaluateGate(options.gate, measures, sorted) : undefined;
  const tagGroups = tagGroupsOf(spec);

  return {
    version: COVERAGE_VERSION,
    spec: {
      name: spec.name,
      source: spec.source,
      hash: spec.hash,
      declaredVersion: spec.declaredVersion,
      title: spec.info.title,
      version: spec.info.version,
    },
    inputs: {
      ...(options.sources !== undefined ? { sources: options.sources } : {}),
      exchanges: counted,
      scenarios: scenarios.size,
    },
    measures,
    operations,
    findings: sorted,
    skipped,
    ...(gate ? { gate } : {}),
    ...(tagGroups.length > 0 ? { tagGroups } : {}),
  };
};

/** The spec's `x-tagGroups`: the entries that name a group. Anything else in it is ignored. */
const tagGroupsOf = (spec: SpecHandle): readonly CoverageTagGroup[] => {
  const groups = spec.document["x-tagGroups"];
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((entry): CoverageTagGroup[] =>
    isObject(entry) && typeof entry.name === "string"
      ? [
          {
            name: entry.name,
            tags: Array.isArray(entry.tags) ? entry.tags.filter((tag): tag is string => typeof tag === "string") : [],
          },
        ]
      : []
  );
};

const FINDING_ORDER = { undocumented: 0, "undeclared-status": 1, ambiguous: 2 } as const;

/** Undocumented calls first, then undeclared statuses, then ambiguous matches; each group in a stable order. */
const sortFindings = (findings: readonly CoverageFinding[]): CoverageFinding[] =>
  findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => FINDING_ORDER[a.finding.kind] - FINDING_ORDER[b.finding.kind] || a.index - b.index)
    .map((entry) => entry.finding);

const FAIL_ON_KIND: Readonly<Record<GateFailOn, CoverageFinding["kind"]>> = {
  "undocumented-operation": "undocumented",
  "undeclared-status": "undeclared-status",
  "ambiguous-match": "ambiguous",
};

const FAIL_ON_WORDS: Readonly<Record<GateFailOn, string>> = {
  "undocumented-operation": "undocumented exchange",
  "undeclared-status": "undeclared status",
  "ambiguous-match": "ambiguous match",
};

/**
 * Applies thresholds and `failOn` to a report's measures and findings (design 7.5). A measure with
 * nothing to cover (`percent` is `null`) cannot miss its threshold. The comparison uses the exact
 * ratio, not the rounded percent shown in the report, and no floating-point division.
 */
const evaluateGate = (
  config: CoverageGateConfig,
  measures: Record<GateMeasure, CoverageMeasure>,
  findings: readonly CoverageFinding[]
): CoverageGate => {
  const thresholds = config.thresholds ?? {};
  const failOn = config.failOn ?? [];
  const failures: string[] = [];
  for (const name of ["operations", "statuses"] as const) {
    const wanted = thresholds[name];
    const value = measures[name];
    if (wanted === undefined || value.total === 0) continue;
    // Cross-multiplied, so 29 of 50 meets 58% (`(29 / 50) * 100` is 57.99999999999999).
    if (value.covered * 100 + 1e-9 < wanted * value.total) {
      failures.push(`${name} ${value.percent}% < ${wanted}%`);
    }
  }
  for (const name of failOn) {
    const count = findings.filter((finding) => finding.kind === FAIL_ON_KIND[name]).length;
    if (count > 0) failures.push(`${count} ${FAIL_ON_WORDS[name]}${count === 1 ? "" : "s"} (${name})`);
  }
  return { thresholds, failOn, passed: failures.length === 0, failures };
};
