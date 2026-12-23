import { documentHead, type CommandDocumentHead, type Diagnostic, type DocumentSelection } from "../report/document";
import { plural } from "../steps/plural";

/** The `schema` value of the JSON document. It changes only when a field is removed or changes meaning. */
export const ENV_CHECK_SCHEMA = "autometa.env-check/v1";

/** Exit code when some selected node can run and some cannot (D-118). */
export const ENV_PARTIAL_EXIT_CODE = 7;

/** Exit code when no selected node can run (D-118). */
export const ENV_UNAVAILABLE_EXIT_CODE = 78;

/**
 * What a node's scenarios would do on this machine, in this profile: `ok` runs them, `pending` leaves them pending, as
 * the run reports them, because a `requires` is not met and `onMissing` is `skip`, `failed` fails them (AM2525 for a
 * `requires` under `onMissing: "fail"`, AM2524 for a missing or invalid key).
 */
export type EnvNodeStatus = "ok" | "pending" | "failed";

/** The command's answer: `ok` (every selected node is ok), `partial` (some are) or `unavailable` (none is). */
export type EnvCheckStatus = "ok" | "partial" | "unavailable";

export interface EnvCheckNode {
  /** The node's id: `root`, `payments` or `loyalty/gold`. A config node with no node in the tree is reported as its nearest ancestor that has one. */
  readonly node: string;
  readonly status: EnvNodeStatus;
  /** The selected scenarios that run on the node, an outline counting one per kept Examples row. `test.skipTag`'s are not among them. */
  readonly scenarios: number;
  /** For a `pending` node, or one that `failed` on a `requires`: the requirement as a sentence. Names the node when it is an ancestor's. */
  readonly unmet?: string;
  /** Required keys that no layer sets and that have no default. */
  readonly missing: readonly string[];
  /** Values that do not parse: the key and what was wrong, never a secret's value. */
  readonly invalid: readonly { readonly key: string; readonly message: string }[];
}

export interface EnvCheckCounts {
  /** The selected scenarios. */
  readonly scenarios: number;
  /** The scenarios on `ok` nodes. */
  readonly runnable: number;
  readonly pending: number;
  readonly failed: number;
}

/**
 * The `autometa.env-check/v1` document: the head every command's document starts with, then the status, the files that
 * were read, the pool's notices, the counts and each node. No value is in it.
 */
export interface EnvCheckReport extends CommandDocumentHead<DocumentSelection, Diagnostic> {
  readonly status: EnvCheckStatus;
  /** The `.env` files read, in order, relative to the project root. The process environment is always read after them. */
  readonly files: readonly string[];
  /** One-line notices for the person running (a `.local` file skipped under `CI`). */
  readonly notices: readonly string[];
  readonly counts: EnvCheckCounts;
  readonly nodes: readonly EnvCheckNode[];
}

/** What a node holds for the text: its row, and the lines under it. */
export interface EnvCheckRow {
  readonly node: EnvCheckNode;
  /** The lines that say why the node is not ok, in the run's own words. */
  readonly reasons: readonly string[];
}

export const statusOf = (nodes: readonly EnvCheckNode[]): EnvCheckStatus => {
  const runnable = nodes.filter((node) => node.status === "ok").length;
  return runnable === nodes.length ? "ok" : runnable === 0 ? "unavailable" : "partial";
};

export const exitCodeOfStatus = (status: EnvCheckStatus): number =>
  status === "ok" ? 0 : status === "partial" ? ENV_PARTIAL_EXIT_CODE : ENV_UNAVAILABLE_EXIT_CODE;

export const countsOf = (nodes: readonly EnvCheckNode[]): EnvCheckCounts => {
  const sum = (status: EnvNodeStatus): number => nodes.filter((node) => node.status === status).reduce((total, node) => total + node.scenarios, 0);
  const [runnable, pending, failed] = [sum("ok"), sum("pending"), sum("failed")];
  return { scenarios: runnable + pending + failed, runnable, pending, failed };
};

export interface EnvCheckDocumentInput {
  readonly version: string;
  readonly profile: string;
  readonly tags: string | null;
  readonly selection: DocumentSelection;
  readonly diagnostics: readonly Diagnostic[];
  readonly files: readonly string[];
  readonly notices: readonly string[];
  readonly nodes: readonly EnvCheckNode[];
}

/** The document: the head, with its keys in the fixed order, then the command's own fields. */
export const envCheckDocument = (input: EnvCheckDocumentInput): EnvCheckReport => {
  const status = statusOf(input.nodes);
  return {
    ...documentHead({
      schema: ENV_CHECK_SCHEMA,
      version: input.version,
      exitCode: exitCodeOfStatus(status),
      profile: input.profile,
      tags: input.tags,
      selection: input.selection,
      diagnostics: input.diagnostics,
    }),
    status,
    files: input.files,
    notices: input.notices,
    counts: countsOf(input.nodes),
    nodes: input.nodes,
  };
};

/** The sentence under the table: what the run would do with the selected scenarios. */
export const closingLine = (report: Pick<EnvCheckReport, "status" | "counts">): string => {
  const { scenarios, runnable, pending, failed } = report.counts;
  const would = [pending > 0 ? `${pending} would be pending` : undefined, failed > 0 ? `${failed} would fail` : undefined].filter(
    (part): part is string => part !== undefined
  );
  if (report.status === "ok") {
    return `ok: the env of every selected node is complete (${plural(scenarios, "scenario")}).`;
  }
  if (report.status === "partial") {
    return `partial: ${runnable} of ${plural(scenarios, "scenario")} can run; ${would.join(" and ")}.`;
  }
  return scenarios === 1
    ? `unavailable: the selected scenario cannot run; it would be ${pending > 0 ? "pending" : "failed"}.`
    : `unavailable: none of the ${scenarios} selected scenarios can run; ${would.join(" and ")}.`;
};

const pad = (text: string, width: number): string => text.padEnd(width, " ");

/** Where a reason starts: under the node's name, after the status column. */
const REASON_INDENT = " ".repeat(11);

/**
 * The text report: the profile and the layers read, one row per node with the reason under each node that is not ok,
 * the notices, any warnings the selection raised, and the closing line.
 */
export const formatEnvCheckText = (
  report: EnvCheckReport,
  rows: readonly EnvCheckRow[],
  warnings: readonly string[]
): string => {
  const layers = [...report.files, "the process environment"].join(", ");
  const lines: string[] = [`Env for the profile "${report.profile ?? "default"}": ${layers}`, ""];
  const nameWidth = Math.max(0, ...rows.map((row) => row.node.node.length)) + 2;
  const countWidth = Math.max(0, ...rows.map((row) => String(row.node.scenarios).length));
  for (const { node, reasons } of rows) {
    lines.push(`  ${pad(node.status, 9)}${pad(node.node, nameWidth)}${String(node.scenarios).padStart(countWidth)} ${node.scenarios === 1 ? "scenario" : "scenarios"}`);
    for (const reason of reasons) {
      lines.push(`${REASON_INDENT}${reason}`);
    }
  }
  if (rows.length > 0) {
    lines.push("");
  }
  for (const notice of report.notices) {
    lines.push(`note: ${notice}`);
  }
  for (const warning of warnings) {
    lines.push(warning);
  }
  if (report.notices.length > 0 || warnings.length > 0) {
    lines.push("");
  }
  lines.push(closingLine(report));
  return `${lines.join("\n")}\n`;
};
