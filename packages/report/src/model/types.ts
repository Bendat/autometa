/**
 * The report's digest model. `ingest.ts` builds it from Cucumber Messages; the app reads it. It is
 * embedded in the report file as JSON, so everything in it is plain data.
 *
 * Optional fields are written `?: T | undefined` so the same types compile with and without
 * `exactOptionalPropertyTypes`.
 */
import type { ReportAccent } from "@autometa/config";

import type { EmbeddedPanel } from "../panels/types.js";
import type { CoverageDoc } from "./coverage.js";
import type { HistoryPoint } from "./history.js";

/** The seven statuses a scenario ends with (D-125). */
export const SCENARIO_STATUSES = [
  "passed",
  "failed",
  "pending",
  "skipped",
  "inconclusive",
  "judge-error",
  "budget-exceeded",
] as const;
export type ScenarioStatus = (typeof SCENARIO_STATUSES)[number];

/** The three statuses that say "no verdict". None is green, and none is `failed`. */
export const NO_VERDICT_STATUSES = [
  "inconclusive",
  "judge-error",
  "budget-exceeded",
] as const;

/**
 * A scenario's status, or `held` for one that would have failed the run and that a quarantine entry holds (the terminal's
 * `Held`), or `unknown` for one that has not finished (a run still going, or a stream
 * that ends early). A step or hook uses the same type: Messages has no other statuses that Autometa
 * writes (`UNDEFINED` and `AMBIGUOUS` are read as `failed`).
 */
export type Status = ScenarioStatus | "held" | "unknown";

/** Every status the report counts, in the order the counts are listed. */
export const STATUSES: readonly Status[] = [
  ...SCENARIO_STATUSES,
  "held",
  "unknown",
];

/** Worst first: how a scenario's status is rolled up from its steps, and how causes are ordered. */
export const SEVERITY: readonly Status[] = [
  "failed",
  "judge-error",
  "budget-exceeded",
  "inconclusive",
  "held",
  "pending",
  "unknown",
  "skipped",
  "passed",
];

export const isNoVerdict = (status: Status): boolean =>
  (NO_VERDICT_STATUSES as readonly string[]).includes(status);

/** True for a status that fails the run: everything but `passed`, `skipped`, `pending`, `held` (and not finished). */
export const failsRun = (status: Status): boolean =>
  status === "failed" || isNoVerdict(status);

export type StatusCounts = Record<Status, number>;

export const emptyCounts = (): StatusCounts => ({
  passed: 0,
  failed: 0,
  pending: 0,
  skipped: 0,
  inconclusive: 0,
  "judge-error": 0,
  "budget-exceeded": 0,
  held: 0,
  unknown: 0,
});

export interface Attachment {
  id: string;
  mediaType: string;
  fileName?: string | undefined;
  /** The body as written: text, or base64 when `base64` is true. */
  body: string;
  base64: boolean;
  /**
   * When it was attached, in epoch milliseconds. Kept for what is placed on a time axis: an HTTP exchange, which is
   * recorded as its response ends, and an assertion, as its verdict is reached.
   */
  at?: number | undefined;
}

export interface ErrorInfo {
  type?: string | undefined;
  message: string;
  stack?: string | undefined;
}

export interface DocString {
  content: string;
  mediaType?: string | undefined;
}

export interface SourceRef {
  uri: string;
  line?: number | undefined;
}

export interface StepRes {
  id: string;
  /** `Given `, `When `, `And `, with the trailing space Gherkin keeps. */
  keyword: string;
  text: string;
  line?: number | undefined;
  /** The step came from a Background (a feature's or a rule's). */
  isBackground: boolean;
  status: Status;
  /** Epoch milliseconds. Absent when the stream has no start for it. */
  startedAt?: number | undefined;
  /** Its place among the starts of its attempt: what orders two that started in the same millisecond. */
  order?: number | undefined;
  durationMs: number;
  error?: ErrorInfo | undefined;
  docString?: DocString | undefined;
  dataTable?: string[][] | undefined;
  /** Id into `Run.stepDefs`. */
  stepDefId?: string | undefined;
  /** Ids into `Run.attachments`. */
  attachments: string[];
}

export interface HookRes {
  id: string;
  /** The hook's own name when it has one, else where it is defined, else its type. */
  name: string;
  /** Whether it sets up or tears down, as its kind says. Absent when nothing recorded says: then `name` is its label. */
  type?: "before" | "after" | undefined;
  /** Its kind, as Autometa's events name it (`beforeStep`), when the run recorded it: what its keyword says. */
  hook?: string | undefined;
  status: Status;
  /** Epoch milliseconds. Absent when the stream has no start for it. */
  startedAt?: number | undefined;
  /** Its place among the starts of its attempt: what orders two that started in the same millisecond. */
  order?: number | undefined;
  durationMs: number;
  source?: SourceRef | undefined;
  error?: ErrorInfo | undefined;
  attachments: string[];
}

/** Why a scenario ended the way it did, from its scenario-outcome record. */
export interface Outcome {
  status: ScenarioStatus;
  /** `tag-filter`, `skip-tag`, `skip-mode` or `no-steps` for a skip, or the text a step gave. */
  reason?: string | undefined;
  /** The quarantine entry that matched the scenario, from the record's `quarantine`. */
  quarantine?: QuarantineNote | undefined;
}

/** What a quarantine entry (`autometa.quarantine.json`) did to a scenario. */
export interface QuarantineNote {
  /** `held`: the entry held a failure, so the run did not fail for it. `passed`: the scenario passed and the entry can go (AM7005). */
  state: "held" | "passed";
  reason: string;
  owner: string;
  since: string;
  expires?: string | undefined;
  issue?: string | undefined;
}

/**
 * A small fact about a scenario that is neither its status nor an error, shown as one quiet mark.
 * The list is open on purpose: a new kind is added here, then drawn by `app/ui/Marks.tsx`, the one
 * place that knows how. `flaky` is told by the history (`markFlaky`
 * in `history.ts` adds it when the report is built with one).
 */
export type ScenarioMark =
  | { kind: "passed-on-retry"; attempts: number }
  /**
   * The scenario was run more than once (`test.repeat`): how many repetitions were planned, how many passed, failed or
   * ended another way, and how many attempts there were over all of them (retries included). The scenario is one
   * scenario, with the verdict over its repetitions.
   */
  | {
      kind: "repeated";
      of: number;
      passed: number;
      failed: number;
      other: number;
      attempts: number;
      /** The run stopped before every planned repetition ran (and none ended the scenario early): there is no verdict yet. */
      incomplete: boolean;
    }
  | { kind: "flaky"; flips: number; runs: number }
  /** A quarantine entry matched the scenario: the failure it held (its status stays what the steps say), or the entry that can go. */
  | ({ kind: "quarantined" } & QuarantineNote);

export interface Scenario {
  /** Identity (reporting 6.3): a hash of the feature path and the scenario name, plus the Examples row. Stable across runs. */
  key: string;
  /** The `testCaseStarted` id of the attempt shown: the last, or for a repeated scenario that of the first repetition that did not pass. */
  id: string;
  name: string;
  /** The outline's name, for an Examples row. */
  outlineName?: string | undefined;
  /** `Scenario`, `Scenario Outline`, `Example`... as the feature file spells it. */
  keyword: string;
  uri: string;
  line: number;
  featureIdx: number;
  ruleName?: string | undefined;
  examplesName?: string | undefined;
  params?: Record<string, string> | undefined;
  /** Every tag in effect: the feature's, the rule's, the scenario's and the Examples'. */
  tags: string[];
  status: Status;
  /** Epoch milliseconds. */
  startedAt: number;
  durationMs: number;
  /** Zero-based number of the last attempt. */
  attempt: number;
  /** The last attempt has finished. */
  done: boolean;
  /** Set when the scenario's own record says why it was skipped, left pending, or ended with no verdict. */
  outcome?: Outcome | undefined;
  marks: ScenarioMark[];
  /** Attachments that belong to the scenario, not to a step or hook. */
  attachments: string[];
  steps: StepRes[];
  hooks: HookRes[];
  /** The first failing step's error, else the failing hook's. */
  error?: ErrorInfo | undefined;
  /** `@severity:`, `@owner:`... read from the tags (reporting 7.3). */
  labels: Record<string, string>;
  links: { kind: string; id: string }[];
}

export interface StepDef {
  id: string;
  expression: string;
  type: string;
  uri?: string | undefined;
  line?: number | undefined;
}

export type TreeKind =
  | "group"
  | "module"
  | "feature"
  | "rule"
  | "outline"
  | "examples"
  | "scenario";

export interface TreeNode {
  id: string;
  kind: TreeKind;
  name: string;
  keyword: string;
  line?: number | undefined;
  tags: string[];
  description?: string | undefined;
  background?:
    | {
        name: string;
        steps: { keyword: string; text: string; line?: number | undefined }[];
      }
    | undefined;
  children: TreeNode[];
  /** Set on a `scenario` leaf that ran. */
  scenarioKey?: string | undefined;
  /** Set on a `scenario` leaf the tag filter left out (`model/not-selected.ts`). It is no scenario of the run. */
  notSelected?: boolean | undefined;
  uri?: string | undefined;
}

export interface FeatureInfo {
  idx: number;
  uri: string;
  name: string;
  description?: string | undefined;
  tags: string[];
  tree: TreeNode;
  /** The group or module the feature runs on, when the report knows the project's structure. */
  node?: string | undefined;
}

/** A feature that failed before its scenarios ran, or a hook outside any scenario that did not pass. */
export interface RunProblem {
  id: string;
  /** `Autometa: feature store`, or the hook's own name. */
  name: string;
  status: Status;
  message?: string | undefined;
  /** The diagnostic code (`AM2506`), from the feature-failure record. */
  code?: string | undefined;
  /** The feature file it is about, from the feature-failure record. */
  uri?: string | undefined;
  node?: string | undefined;
  source?: SourceRef | undefined;
  stack?: string | undefined;
}

export interface RunMeta {
  /** The environment (profile) the run used, from its run record. A stream written without one has none. */
  environment?: string | undefined;
  implementation?: string | undefined;
  /** The CLI's version, from the run record, when `implementation` names the release instead. */
  cli?: string | undefined;
  runtime?: string | undefined;
  os?: string | undefined;
  cpu?: string | undefined;
  ci?:
    | {
        name?: string | undefined;
        url?: string | undefined;
        buildNumber?: string | undefined;
        remote?: string | undefined;
        revision?: string | undefined;
        branch?: string | undefined;
      }
    | undefined;
}

/** What the report knows of the project's structure: from `autometa.project/v1` (a run manifest) or written by hand. */
export interface NodeInfo {
  id: string;
  kind: "root" | "group" | "module";
  name: string;
  /** The display title the config gives the node. The report shows it in place of the name; the id keeps the name. */
  title?: string | undefined;
  parent?: string | undefined;
  /** The node's folder, relative to the project root. */
  dir?: string | undefined;
  /**
   * Who owns the node, when the project file says so. A node with none has its nearest parent's. Nothing
   * in the config or the manifest declares an owner yet, so this is read from a project file that has one.
   */
  owner?: string | undefined;
}

export interface Run {
  v: 1;
  id: string;
  startedAt: number;
  finishedAt?: number | undefined;
  durationMs: number;
  /** `testRunFinished` was seen. */
  finished: boolean;
  /** `testRunFinished.success`. */
  success?: boolean | undefined;
  meta: RunMeta;
  features: FeatureInfo[];
  scenarios: Scenario[];
  stepDefs: StepDef[];
  attachments: Record<string, Attachment>;
  /** Attachments of the run itself (attached to no scenario). */
  runAttachments: string[];
  /** Run-level hooks that did not pass, in the order they ran. */
  problems: RunProblem[];
  totals: StatusCounts;
  stepTotals: StatusCounts;
  nodes?: NodeInfo[] | undefined;
  /**
   * The node the project listing puts each feature file on, by its uri: what places a file the run has no feature for,
   * such as a load scenario's (D-217).
   */
  featureNodes?: Record<string, string> | undefined;
  /** The streams a combined run was made from, in the order they started. Absent for a run of one stream. */
  shards?: ShardInfo[] | undefined;
}

/** What one stream of a combined run says of itself. */
export interface ShardInfo {
  /** The file's name, with as many of its folders as tell it from the others. A stream carries no shard name. */
  label: string;
  /** The stream's own `testRunStarted.id`. */
  id: string;
  startedAt: number;
  durationMs: number;
  finished: boolean;
  success?: boolean | undefined;
  meta: RunMeta;
  totals: StatusCounts;
}

/** What `buildReport` embeds besides the run. */
export interface ReportConfig {
  title?: string | undefined;
  /** The accent colour, chosen when the report is built. Left out, the report is indigo. */
  accent?: ReportAccent | undefined;
  /** A link template for source files: `{path}`, `{line}` and `{commit}`. */
  sourceUrl?: string | undefined;
  /** A link template for `@issue:` tags: `{}` is the id. */
  issueUrl?: string | undefined;
  /** A link template for `@tms:` tags: `{}` is the id. */
  tmsUrl?: string | undefined;
}

/** The JSON a report file carries. */
export interface ReportData {
  v: 1;
  run: Run;
  config: ReportConfig;
  /** The coverage documents the report was given. Absent when there were none: the report then has no Coverage tab. */
  coverage?: CoverageDoc[] | undefined;
  /**
   * The history the report was given, oldest first, with this run as the newest point. Absent when
   * there was none: the report then has no History tab and no trends.
   */
  history?: HistoryPoint[] | undefined;
  /**
   * The panel modules the report was built with (`reporting.report.panels`), each bundled to one
   * script. Absent when there were none.
   */
  panels?: EmbeddedPanel[] | undefined;
}
