// The report's view of `<spec>.coverage.json`, the document `autometa coverage openapi` writes
// (`packages/openapi/src/spec-coverage/types.ts`, COVERAGE_VERSION 1). The report only reads it: nothing
// here counts an exchange or evaluates a threshold. A reader ignores the fields it does not know, so this
// file lists only the ones the Coverage tab shows, and a later version that adds fields still reads.

/** The version of `coverage.json` this report reads. */
export const COVERAGE_VERSION = 1;

/** `covered` of `total` conditions. `percent` is `null` when there is nothing to cover. */
export interface CoverageMeasure {
  covered: number;
  total: number;
  percent: number | null;
}

/** One declared status of an operation. `4XX` is one condition, covered by any 4xx. */
export interface StatusCoverage {
  status: string;
  covered: boolean;
  exchanges: number;
  /** The concrete statuses seen, sorted: for `4XX`, perhaps `[404, 409]`. */
  seen: number[];
}

/** A status that came back and the operation does not declare. */
export interface UndeclaredStatus {
  status: number;
  exchanges: number;
}

/** `full`: called, every declared status seen. `partial`: called, some declared status not seen. `not-hit`: never called. */
export type OperationState = "full" | "partial" | "not-hit";

export interface OperationCoverage {
  id: string;
  method: string;
  path: string;
  tags: string[];
  deprecated: boolean;
  state: OperationState;
  /** Exchanges matched to this operation. */
  exchanges: number;
  /** How many scenarios made them. The document counts them here and names them only in findings. */
  scenarios: number;
  statuses: StatusCoverage[];
  undeclaredStatuses: UndeclaredStatus[];
}

export interface ScenarioRef {
  name: string;
  uri?: string | undefined;
}

/** An exchange the spec does not describe. */
export interface UndocumentedFinding {
  kind: "undocumented";
  method: string;
  template?: string | undefined;
  exchanges: number;
  scenarios: ScenarioRef[];
  /** The step texts that made the calls. */
  steps: string[];
}

/** An operation whose match needed the tie-break between two templates. */
export interface AmbiguousFinding {
  kind: "ambiguous";
  operationId: string;
  template: string;
  exchanges: number;
  scenarios: ScenarioRef[];
}

/** A status that came back for an operation that does not declare it. */
export interface UndeclaredStatusFinding {
  kind: "undeclared-status";
  operationId: string;
  status: number;
  exchanges: number;
  scenarios: ScenarioRef[];
}

export type CoverageFinding =
  | UndocumentedFinding
  | AmbiguousFinding
  | UndeclaredStatusFinding;

export interface CoverageSkipped {
  /** Recorded against a different version of a spec: not merged, never mixed in. */
  otherSpecs: {
    spec?: string | undefined;
    specHash: string;
    exchanges: number;
  }[];
  /** Made by a client with no spec attached. */
  withoutSpec: number;
}

/** What a gate was given and how it came out, as the document says. The report does not evaluate it. */
export interface CoverageGate {
  thresholds: Partial<Record<"operations" | "statuses", number>>;
  failOn: string[];
  passed: boolean;
  failures: string[];
}

/** One `x-tagGroups` entry of the spec (the Redoc extension): a heading and the tags listed under it. */
export interface TagGroup {
  name: string;
  tags: string[];
}

/** One coverage document, as the report holds it. */
export interface CoverageDoc {
  /**
   * The file's name, to tell two documents of one spec apart. Two files of one name and one basename are
   * given the trailing path segments that tell them apart (`run-a/api.coverage.json`).
   */
  file: string;
  spec: {
    name: string;
    source: string;
    hash: string;
    declaredVersion: string;
    title: string;
    version: string;
  };
  inputs: {
    sources?: number | undefined;
    exchanges: number;
    scenarios: number;
  };
  measures: { operations: CoverageMeasure; statuses: CoverageMeasure };
  operations: OperationCoverage[];
  findings: CoverageFinding[];
  skipped: CoverageSkipped;
  gate?: CoverageGate | undefined;
  /** The spec's `x-tagGroups`, when it declares them and the document carries them. */
  tagGroups?: TagGroup[] | undefined;
}

// ---- reading -------------------------------------------------------------------------------------------

/** Why a document was not read: `shape` (not a coverage document) or `version` (one this report does not read). */
export class CoverageReadError extends Error {
  constructor(readonly reason: "shape" | "version", message: string) {
    super(message);
    this.name = "CoverageReadError";
  }
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fail = (what: string): never => {
  throw new CoverageReadError(
    "shape",
    `${what} is missing or has the wrong type`
  );
};
const text = (value: unknown, what: string): string =>
  typeof value === "string" ? value : fail(what);
const optionalText = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;
const count = (value: unknown, what: string): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fail(what);
const list = (value: unknown, what: string): unknown[] =>
  Array.isArray(value) ? value : fail(what);
const object = (value: unknown, what: string): Json =>
  isObject(value) ? value : fail(what);
const texts = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

function measureOf(value: unknown, what: string): CoverageMeasure {
  const measure = object(value, what);
  return {
    covered: count(measure.covered, `${what}.covered`),
    total: count(measure.total, `${what}.total`),
    percent:
      typeof measure.percent === "number" && Number.isFinite(measure.percent)
        ? measure.percent
        : null,
  };
}

function refsOf(value: unknown): ScenarioRef[] {
  return (Array.isArray(value) ? value : []).flatMap((item): ScenarioRef[] => {
    if (!isObject(item) || typeof item.name !== "string") {
      return [];
    }
    return [
      typeof item.uri === "string"
        ? { name: item.name, uri: item.uri }
        : { name: item.name },
    ];
  });
}

function operationOf(value: unknown, at: string): OperationCoverage {
  const op = object(value, at);
  const state = op.state;
  return {
    id: text(op.id, `${at}.id`),
    method: text(op.method, `${at}.method`),
    path: text(op.path, `${at}.path`),
    tags: texts(op.tags),
    deprecated: op.deprecated === true,
    state:
      state === "full" || state === "partial" || state === "not-hit"
        ? state
        : fail(`${at}.state`),
    exchanges: count(op.exchanges, `${at}.exchanges`),
    scenarios: count(op.scenarios, `${at}.scenarios`),
    statuses: list(op.statuses, `${at}.statuses`).map((entry, index) => {
      const status = object(entry, `${at}.statuses[${index}]`);
      return {
        status: text(status.status, `${at}.statuses[${index}].status`),
        covered: status.covered === true,
        exchanges: count(
          status.exchanges,
          `${at}.statuses[${index}].exchanges`
        ),
        seen: (Array.isArray(status.seen) ? status.seen : []).filter(
          (code): code is number => typeof code === "number"
        ),
      };
    }),
    undeclaredStatuses: (Array.isArray(op.undeclaredStatuses)
      ? op.undeclaredStatuses
      : []
    ).flatMap((entry): UndeclaredStatus[] =>
      isObject(entry) &&
      typeof entry.status === "number" &&
      typeof entry.exchanges === "number"
        ? [{ status: entry.status, exchanges: entry.exchanges }]
        : []
    ),
  };
}

/** A finding of a kind this report knows, else nothing: a later version may add kinds. */
function findingOf(value: unknown): CoverageFinding[] {
  if (!isObject(value)) {
    return [];
  }
  const exchanges = typeof value.exchanges === "number" ? value.exchanges : 0;
  const scenarios = refsOf(value.scenarios);
  switch (value.kind) {
    case "undocumented":
      return typeof value.method === "string"
        ? [
            {
              kind: "undocumented",
              method: value.method,
              template: optionalText(value.template),
              exchanges,
              scenarios,
              steps: texts(value.steps),
            },
          ]
        : [];
    case "ambiguous":
      return typeof value.operationId === "string" &&
        typeof value.template === "string"
        ? [
            {
              kind: "ambiguous",
              operationId: value.operationId,
              template: value.template,
              exchanges,
              scenarios,
            },
          ]
        : [];
    case "undeclared-status":
      return typeof value.operationId === "string" &&
        typeof value.status === "number"
        ? [
            {
              kind: "undeclared-status",
              operationId: value.operationId,
              status: value.status,
              exchanges,
              scenarios,
            },
          ]
        : [];
    default:
      return [];
  }
}

function gateOf(value: unknown): CoverageGate | undefined {
  if (!isObject(value) || typeof value.passed !== "boolean") {
    return undefined;
  }
  const thresholds: CoverageGate["thresholds"] = {};
  if (isObject(value.thresholds)) {
    for (const measure of ["operations", "statuses"] as const) {
      const percent = value.thresholds[measure];
      if (typeof percent === "number") {
        thresholds[measure] = percent;
      }
    }
  }
  return {
    thresholds,
    failOn: texts(value.failOn),
    passed: value.passed,
    failures: texts(value.failures),
  };
}

function tagGroupsOf(value: unknown): TagGroup[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const groups = value.flatMap((entry): TagGroup[] =>
    isObject(entry) && typeof entry.name === "string"
      ? [{ name: entry.name, tags: texts(entry.tags) }]
      : []
  );
  return groups.length > 0 ? groups : undefined;
}

/**
 * Reads a parsed coverage document (version 1). Throws a `CoverageReadError`: `version` for a document of
 * another version, `shape` for something that is not a coverage document or lacks a field the tab needs.
 * `file` is the name the tab shows for it.
 */
export function readCoverage(parsed: unknown, file: string): CoverageDoc {
  if (!isObject(parsed) || typeof parsed.version !== "number") {
    throw new CoverageReadError(
      "shape",
      'it has no numeric "version": it is not a document `autometa coverage openapi` wrote'
    );
  }
  if (parsed.version !== COVERAGE_VERSION) {
    throw new CoverageReadError(
      "version",
      `it is version ${parsed.version}, and this report reads version ${COVERAGE_VERSION}`
    );
  }
  const spec = object(parsed.spec, "spec");
  const inputs = object(parsed.inputs, "inputs");
  const measures = object(parsed.measures, "measures");
  const skipped = isObject(parsed.skipped) ? parsed.skipped : {};
  return {
    file,
    spec: {
      name: text(spec.name, "spec.name"),
      source: optionalText(spec.source) ?? "",
      hash: optionalText(spec.hash) ?? "",
      declaredVersion: optionalText(spec.declaredVersion) ?? "",
      title: optionalText(spec.title) ?? text(spec.name, "spec.name"),
      version: optionalText(spec.version) ?? "",
    },
    inputs: {
      sources: typeof inputs.sources === "number" ? inputs.sources : undefined,
      exchanges: count(inputs.exchanges, "inputs.exchanges"),
      scenarios: count(inputs.scenarios, "inputs.scenarios"),
    },
    measures: {
      operations: measureOf(measures.operations, "measures.operations"),
      statuses: measureOf(measures.statuses, "measures.statuses"),
    },
    operations: list(parsed.operations, "operations").map((entry, index) =>
      operationOf(entry, `operations[${index}]`)
    ),
    findings: (Array.isArray(parsed.findings) ? parsed.findings : []).flatMap(
      findingOf
    ),
    skipped: {
      otherSpecs: (Array.isArray(skipped.otherSpecs)
        ? skipped.otherSpecs
        : []
      ).flatMap((entry): CoverageSkipped["otherSpecs"] =>
        isObject(entry) &&
        typeof entry.specHash === "string" &&
        typeof entry.exchanges === "number"
          ? [
              {
                spec: optionalText(entry.spec),
                specHash: entry.specHash,
                exchanges: entry.exchanges,
              },
            ]
          : []
      ),
      withoutSpec:
        typeof skipped.withoutSpec === "number" ? skipped.withoutSpec : 0,
    },
    gate: gateOf(parsed.gate),
    tagGroups: tagGroupsOf(parsed.tagGroups),
  };
}
