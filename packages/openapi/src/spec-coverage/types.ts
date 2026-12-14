/**
 * Coverage of an OpenAPI spec, computed from the exchange records a run wrote (design 7.1 to 7.4).
 * Operations and declared statuses only; parameters, enum values, body fields, verified and
 * conformance come later.
 */

/** The version of `coverage.json`. A reader ignores fields it does not know. */
export const COVERAGE_VERSION = 1;

/**
 * The fields of an `application/vnd.autometa.http-exchange+json` record that coverage reads. A full
 * record (`HttpExchangeRecord` from `@autometa/http`) fits, and so does anything with these fields.
 */
export interface CoverageExchange {
  readonly method: string;
  /** The spec the client was given, with `specHash`. Absent for a client without a spec. */
  readonly spec?: string | undefined;
  readonly specHash?: string | undefined;
  readonly operationId?: string | undefined;
  readonly match?: string | undefined;
  /** The spec's path template, or the one a plugin set; never the requested path. */
  readonly template?: string | undefined;
  readonly ambiguous?: boolean | undefined;
  /** The final response's status; absent when no response arrived. */
  readonly status?: number | undefined;
  readonly step?: { readonly text: string } | undefined;
}

/** The scenario a call was made in, as the run's Messages stream names it. */
export interface CoverageScenario {
  readonly name: string;
  /** The feature file, as the stream records it. */
  readonly uri?: string | undefined;
}

/** One exchange record and where it was made. The scenario is what lets coverage count scenarios and name them. */
export interface CoverageObservation {
  readonly exchange: CoverageExchange;
  readonly scenario?: CoverageScenario | undefined;
}

/** `covered` of `total` conditions. `percent` has one decimal, and is `null` when there is nothing to cover. */
export interface CoverageMeasure {
  readonly covered: number;
  readonly total: number;
  readonly percent: number | null;
}

/** One declared status of an operation. `4XX` is one condition, covered by any 4xx; `default` is not a condition. */
export interface StatusCoverage {
  /** As the spec declares it, with a class in upper case: `200`, `404`, `4XX`. */
  readonly status: string;
  readonly covered: boolean;
  /** How many exchanges got a status this condition covers. */
  readonly exchanges: number;
  /** The concrete statuses seen, sorted: for `4XX`, perhaps `[404, 409]`. */
  readonly seen: readonly number[];
}

/** A status that came back and the operation does not declare (and has no `default`). */
export interface UndeclaredStatus {
  readonly status: number;
  readonly exchanges: number;
}

/** `full`: hit and every declared status seen. `partial`: hit, some declared status not seen. `not-hit`: never called. */
export type OperationState = "full" | "partial" | "not-hit";

export interface OperationCoverage {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly tags: readonly string[];
  readonly deprecated: boolean;
  readonly state: OperationState;
  /** Exchanges matched to this operation. */
  readonly exchanges: number;
  /** Scenarios with at least one such exchange, setup calls included. */
  readonly scenarios: number;
  readonly statuses: readonly StatusCoverage[];
  readonly undeclaredStatuses: readonly UndeclaredStatus[];
}

export interface CoverageScenarioRef {
  readonly name: string;
  readonly uri?: string | undefined;
}

/** An exchange the spec does not describe. A record holds no path, so the method, the template a plugin set and the steps say what it was. */
export interface UndocumentedFinding {
  readonly kind: "undocumented";
  readonly method: string;
  readonly template?: string | undefined;
  readonly exchanges: number;
  readonly scenarios: readonly CoverageScenarioRef[];
  /** The step texts that made the calls, sorted and unique. */
  readonly steps: readonly string[];
}

/** An operation whose match needed the tie-break between two templates. */
export interface AmbiguousFinding {
  readonly kind: "ambiguous";
  readonly operationId: string;
  readonly template: string;
  readonly exchanges: number;
  readonly scenarios: readonly CoverageScenarioRef[];
}

/** A status that came back for an operation that does not declare it. */
export interface UndeclaredStatusFinding {
  readonly kind: "undeclared-status";
  readonly operationId: string;
  readonly status: number;
  readonly exchanges: number;
  readonly scenarios: readonly CoverageScenarioRef[];
}

export type CoverageFinding = UndocumentedFinding | AmbiguousFinding | UndeclaredStatusFinding;

export type CoverageFindingKind = CoverageFinding["kind"];

/** Exchanges the report did not count, and why. */
export interface CoverageSkipped {
  /** Recorded against a different version of a spec (another `specHash`): not merged, never mixed in. */
  readonly otherSpecs: readonly { readonly spec: string | undefined; readonly specHash: string; readonly exchanges: number }[];
  /** Made by a client with no spec attached. */
  readonly withoutSpec: number;
}

/** The measures a threshold can apply to. */
export type GateMeasure = "operations" | "statuses";

/** The findings that can fail a gate whatever the percentages are. */
export type GateFailOn = "undocumented-operation" | "undeclared-status" | "ambiguous-match";

/** What a report is gated on (design 7.5). */
export interface CoverageGateConfig {
  /** Percent each measure must reach, 0 to 100. */
  readonly thresholds?: Readonly<Partial<Record<GateMeasure, number>>> | undefined;
  /** Findings that fail the gate when there is at least one. */
  readonly failOn?: readonly GateFailOn[] | undefined;
}

/** The outcome of a gate: pass, or each reason it failed, as a sentence. */
export interface CoverageGate {
  readonly thresholds: Readonly<Partial<Record<GateMeasure, number>>>;
  readonly failOn: readonly GateFailOn[];
  readonly passed: boolean;
  readonly failures: readonly string[];
}

/** One `x-tagGroups` entry of the spec (the Redoc extension): a heading and the tags listed under it. */
export interface CoverageTagGroup {
  readonly name: string;
  readonly tags: readonly string[];
}

/** `coverage.json`, version 1. */
export interface CoverageReport {
  readonly version: typeof COVERAGE_VERSION;
  /** The spec this was measured against. `hash` is the key records are merged on. */
  readonly spec: {
    readonly name: string;
    readonly source: string;
    readonly hash: string;
    readonly declaredVersion: string;
    readonly title: string;
    readonly version: string;
  };
  readonly inputs: {
    /** Run streams or record lists that were read, when the caller says. */
    readonly sources?: number | undefined;
    /** Exchanges counted: those made against this spec. */
    readonly exchanges: number;
    /** Distinct scenarios that made them. */
    readonly scenarios: number;
  };
  readonly measures: {
    readonly operations: CoverageMeasure;
    readonly statuses: CoverageMeasure;
  };
  readonly operations: readonly OperationCoverage[];
  readonly findings: readonly CoverageFinding[];
  readonly skipped: CoverageSkipped;
  /** Present when thresholds or `failOn` were given. */
  readonly gate?: CoverageGate | undefined;
  /** The spec's `x-tagGroups`, when it declares any: a reader can group operations by tag the way the spec does. */
  readonly tagGroups?: readonly CoverageTagGroup[] | undefined;
}
