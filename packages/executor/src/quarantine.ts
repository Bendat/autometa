import type { QuarantineUse, ScenarioEventStatus, ScenarioOutcome } from "@autometa/events";
import { statusFailsRun } from "@autometa/events";
import { DiagnosticError } from "@autometa/errors";
import { QUARANTINE_FILE, type QuarantineHold } from "@autometa/project/pure";
import type { ScenarioExecution, ScenarioNode, ScenarioOutlineExample } from "@autometa/test-builder";

/**
 * Environment variable that makes a quarantined scenario that passes fail the run (D-129 item 6). `autometa run --strict`
 * sets it for a native runner, so every worker sees it; a host started directly reads it too.
 */
export const STRICT_ENV_VAR = "AUTOMETA_STRICT";

/** The code of a quarantine entry that has nothing left to hold: a warning, or under `--strict` the scenario's own error. */
export const QUARANTINE_PASSED_CODE = "AM7005";

const FALSY_VALUES = new Set(["", "0", "false", "no", "off"]);

/** Whether the run is strict, as the executor reads it: `AUTOMETA_STRICT` set to anything but a falsy word. */
export function isStrictEnabled(
  env: Record<string, string | undefined> | undefined = globalThis.process?.env
): boolean {
  const raw = env?.[STRICT_ENV_VAR];
  return raw !== undefined && !FALSY_VALUES.has(raw.trim().toLowerCase());
}

/**
 * The entries of the quarantine file that hold in one feature, looked up by scenario. The project matched each entry to a
 * scenario's line (and an outline's rows) when it loaded; the executor only reads the answer.
 */
export interface QuarantineLookup {
  /** True under `--strict`: a quarantined scenario that passes fails the run. */
  readonly strict: boolean;
  /** The entry that holds this scenario, if one does. Always `undefined` in a dry run, which applies no entry. */
  holdFor<World>(execution: ScenarioExecution<World>): QuarantineHold | undefined;
}

/** What `registerFeaturePlan` reads: nothing holds, and the run is not strict. */
export const NO_QUARANTINE: QuarantineLookup = { strict: false, holdFor: () => undefined };

/** The line a scenario starts on, and for an outline's row its position among the rows, across the Examples blocks. */
function positionOf<World>(execution: ScenarioExecution<World>): { readonly line: number; readonly row?: number } | undefined {
  if (execution.type === "example") {
    const example = execution as ScenarioOutlineExample<World>;
    const { outline } = example.outline;
    const line = outline.location?.line;
    if (line === undefined) {
      return undefined;
    }
    const group = outline.exampleGroups.findIndex((candidate) => candidate.id === example.exampleGroup.id);
    const before = outline.exampleGroups
      .slice(0, Math.max(group, 0))
      .reduce((total, candidate) => total + candidate.tableBody.length, 0);
    return { line, row: before + example.exampleIndex };
  }
  const line = (execution as ScenarioNode<World>).gherkin.location?.line;
  return line === undefined ? undefined : { line };
}

export function createQuarantineLookup(
  holds: readonly QuarantineHold[] | undefined,
  options: { readonly dryRun: boolean; readonly strict: boolean }
): QuarantineLookup {
  if (options.dryRun || holds === undefined || holds.length === 0) {
    return { strict: options.strict, holdFor: () => undefined };
  }
  return {
    strict: options.strict,
    holdFor(execution) {
      const position = positionOf(execution);
      if (position === undefined) {
        return undefined;
      }
      return holds.find(
        (hold) =>
          hold.line === position.line &&
          (hold.rows === undefined || (position.row !== undefined && hold.rows.includes(position.row)))
      );
    },
  };
}

/** The facts of an entry the outcome carries (`QuarantineUse` without the state). */
const factsOf = ({ entry }: QuarantineHold): Omit<QuarantineUse, "state"> => ({
  reason: entry.reason,
  owner: entry.owner,
  since: entry.since,
  ...(entry.expires !== undefined ? { expires: entry.expires } : {}),
  ...(entry.issue !== undefined ? { issue: entry.issue } : {}),
});

/** What an entry did to a scenario, with the error a strict run fails it with. */
export interface QuarantineVerdict {
  readonly outcome: ScenarioOutcome;
  /** `held`: the entry held a scenario that would have failed the run, or one that is flaky. `unneeded`: it passed. */
  readonly kind: "held" | "unneeded";
  /** Set when the entry is unneeded and the run is strict: the scenario fails with it. */
  readonly strictFailure?: DiagnosticError;
}

/**
 * What the quarantine entry does to a scenario's outcome (D-129).
 * - The outcome would fail the run: the entry holds it. The status stays what it was.
 * - It passed, and an attempt of it failed on the way (flaky): still held, because it is showing its problem.
 * - It passed first time in every repetition: the entry has nothing left to hold, AM7005. Under `--strict` the outcome
 *   fails with it.
 * - It was skipped or pending: it did not run, so the entry is not used.
 */
export function applyQuarantine(
  outcome: ScenarioOutcome,
  hold: QuarantineHold,
  title: string,
  strict: boolean
): QuarantineVerdict | undefined {
  const facts = factsOf(hold);
  if (statusFailsRun(outcome.status) || (outcome.status === "passed" && outcome.flaky === true)) {
    return { kind: "held", outcome: { ...outcome, quarantine: { state: "held", ...facts } } };
  }
  if (outcome.status !== "passed") {
    return undefined;
  }
  const quarantine = { state: "passed" as const, ...facts };
  if (!strict) {
    return { kind: "unneeded", outcome: { ...outcome, quarantine } };
  }
  return {
    kind: "unneeded",
    outcome: { ...outcome, status: "failed", quarantine },
    strictFailure: new DiagnosticError(
      QUARANTINE_PASSED_CODE,
      `${describeUnneeded(title, hold)} The run is strict (--strict), so a quarantined scenario that passes fails it.`,
      { exitCode: 1 }
    ),
  };
}

const describeFacts = ({ entry }: QuarantineHold): string =>
  `Owner: ${entry.owner}, since ${entry.since}${entry.issue !== undefined ? `, ${entry.issue}` : ""}. Reason: ${entry.reason}.`;

const where = (hold: QuarantineHold): string => `${QUARANTINE_FILE}, entries[${hold.index}]`;

/** The AM7005 text: which scenario, which entry, and what to do. */
export function describeUnneeded(title: string, hold: QuarantineHold): string {
  return (
    `"${title}" passed in every repetition, first time, so its quarantine entry (${where(hold)}) holds nothing. ` +
    `Remove the entry. ${describeFacts(hold)}`
  );
}

/** The warning a host shows for a scenario whose entry has nothing left to hold. */
export const unneededLine = (title: string, hold: QuarantineHold): string =>
  `${QUARANTINE_PASSED_CODE} warning: ${describeUnneeded(title, hold)}`;

/** The line a host that cannot skip a running test shows for a held scenario, so the test is not simply green. */
export function heldLine(title: string, status: ScenarioEventStatus, hold: QuarantineHold): string {
  const result = status === "passed" ? "passed only after a retry" : status;
  return (
    `quarantined: "${title}" ${result} and is held by ${where(hold)}, so the run does not fail for it. ` +
    describeFacts(hold)
  );
}

/** What a host that can skip a running test shows beside the skipped test. */
export const heldSkipReason = (hold: QuarantineHold): string => `quarantined: ${hold.entry.reason}`;
