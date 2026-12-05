import { exitCodeOfDiagnostics, type ProjectDiagnostic } from "@autometa/project";

import { plural } from "../steps/report";

import {
  DIAGNOSTICS_EXIT_CODE,
  STAGE_NAMES,
  VERIFY_SCHEMA,
  type RawDiagnostic,
  type StageName,
  type StageReport,
  type VerifyChanged,
  type VerifyDiagnostic,
  type VerifyReport,
  type VerifyState,
  type VerifySummary,
} from "./types";

/** What one stage left behind for the report. */
export interface StageRecord {
  readonly name: StageName;
  readonly ran?: {
    readonly ms: number;
    readonly diagnostics: readonly RawDiagnostic[];
    readonly lines: readonly string[];
    readonly notes: readonly string[];
  };
  readonly blockedBy?: StageName;
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The summary of the verified set: what the plan covers, counted by what each step resolved to. */
export const summarize = (state: VerifyState): VerifySummary => {
  const scenarios = state.plan?.scenarios ?? [];
  const steps = { resolved: 0, undefined: 0, ambiguous: 0, outOfScope: 0 };
  for (const scenario of scenarios) {
    for (const step of scenario.steps) {
      if (step.status === "bound") steps.resolved += 1;
      else if (step.status === "undefined") steps.undefined += 1;
      else if (step.status === "ambiguous") steps.ambiguous += 1;
      else if (step.status === "out-of-scope") steps.outOfScope += 1;
    }
  }
  return { features: new Set(scenarios.map((scenario) => scenario.uri)).size, scenarios: scenarios.length, steps };
};

/**
 * The exit code. A project that did not load, or whose selection is wrong, is the code `steps` gives it:
 * 3 when a file threw while it loaded (or the config threw), else 2. Otherwise an error in any stage is 4,
 * and so is a warning under `--strict`. Information never appears here.
 */
export const exitCodeOf = (records: readonly StageRecord[], strict: boolean): number => {
  const parse = records.find((record) => record.name === "parse")?.ran?.diagnostics ?? [];
  const parseErrors = parse.filter((entry) => entry.severity === "error");
  if (parseErrors.length > 0) {
    return exitCodeOfDiagnostics(parseErrors.map((entry) => ({ code: entry.code, severity: "error", message: entry.message }) as ProjectDiagnostic));
  }
  const all = records.flatMap((record) => record.ran?.diagnostics ?? []);
  return all.some((entry) => entry.severity === "error") || (strict && all.length > 0) ? DIAGNOSTICS_EXIT_CODE : 0;
};

/** The command that repeats this run, as argv: the options as typed, never a shell string. */
export const rerunArgv = (options: {
  readonly paths?: readonly string[] | undefined;
  readonly configPath?: string | undefined;
  readonly environment?: string | undefined;
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  readonly tags?: string | undefined;
  readonly strict?: boolean | undefined;
  readonly changed?: boolean | undefined;
  readonly since?: string | undefined;
  readonly allStages?: boolean | undefined;
  readonly json?: boolean | undefined;
}): string[] => {
  const argv = ["autometa", "verify"];
  if (options.since) argv.push("--since", options.since);
  else if (options.changed) argv.push("--changed");
  if (options.configPath) argv.push("-c", options.configPath);
  if (options.environment) argv.push("-e", options.environment);
  for (const group of options.groups ?? []) argv.push("-g", group);
  for (const module of options.modules ?? []) argv.push("-m", module);
  if (options.tags) argv.push("-t", options.tags);
  if (options.strict) argv.push("--strict");
  if (options.allStages) argv.push("--all-stages");
  if (options.json) argv.push("--json");
  argv.push(...(options.paths ?? []));
  return argv;
};

export interface BuildInput {
  readonly version: string;
  readonly records: readonly StageRecord[];
  readonly state: VerifyState;
  readonly strict: boolean;
  readonly argv: readonly string[];
  readonly groups: readonly string[];
  readonly modules: readonly string[];
}

/** The `autometa.verify/v1` document. Findings are sorted by stage, file, line and code, then numbered. */
export const buildReport = (input: BuildInput): VerifyReport => {
  const { records, state } = input;
  const stages: StageReport[] = STAGE_NAMES.flatMap((name): StageReport[] => {
    const record = records.find((entry) => entry.name === name);
    if (!record) return [];
    if (!record.ran) return [{ name, skipped: `blocked-by:${record.blockedBy}` }];
    const { diagnostics, ms, notes } = record.ran;
    return [
      {
        name,
        ok: !diagnostics.some((entry) => entry.severity === "error"),
        ms,
        ...(diagnostics.length > 0 ? { diagnostics: diagnostics.length } : {}),
        ...(notes.length > 0 ? { notes } : {}),
      },
    ];
  });

  const ordered = STAGE_NAMES.flatMap((name) =>
    (records.find((record) => record.name === name)?.ran?.diagnostics ?? [])
      .map((entry) => ({ name, entry }))
      .sort(
        (a, b) =>
          compare(a.entry.location?.file ?? "", b.entry.location?.file ?? "") ||
          (a.entry.location?.line ?? 0) - (b.entry.location?.line ?? 0) ||
          compare(a.entry.code, b.entry.code) ||
          compare(a.entry.message, b.entry.message)
      )
  );
  const diagnostics: VerifyDiagnostic[] = ordered.map(({ name, entry }, position) => ({
    id: `d${position + 1}`,
    stage: name,
    ...entry,
    fixes: [],
  }));

  const exitCode = exitCodeOf(records, input.strict);
  const changed: VerifyChanged | null = state.changed ?? null;
  return {
    schema: VERIFY_SCHEMA,
    autometaVersion: input.version,
    rev: state.model?.rev ?? null,
    ok: exitCode === 0,
    exitCode,
    selection: {
      profile: state.profile ?? null,
      tags: state.tags ?? null,
      groups: input.groups,
      modules: input.modules,
      paths: state.model?.selection.paths ?? [],
      changed,
    },
    stages,
    summary: summarize(state),
    diagnostics,
    next: exitCode === 0 ? [] : [{ do: "rerun", argv: input.argv }],
  };
};

const pad = (text: string, width: number): string => text.padEnd(width, " ");

/**
 * The text report, in the block style of `autometa steps` and the run's preflight: a stage table, then the
 * findings of each stage that has any (each section only when it has something), then one closing line.
 */
export const formatVerifyText = (report: VerifyReport, records: readonly StageRecord[], state: VerifyState): string => {
  const lines: string[] = [];
  lines.push(`Profile: ${report.selection.profile ?? "unknown"}${report.selection.tags !== null ? `, tags: ${report.selection.tags}` : ""}`);
  const { changed } = report.selection;
  if (changed) {
    lines.push(
      `Changed since ${changed.since}: ${plural(changed.files.length, "file")}, reaching ${plural(changed.features.length, "feature")}.`,
      ...changed.notes.map((note) => `  ${note}`)
    );
  }
  lines.push("");
  for (const stage of report.stages) {
    if ("skipped" in stage) {
      lines.push(`  ${pad(stage.name, 9)}${pad("skipped", 9)}${stage.skipped}`);
    } else {
      const count = stage.diagnostics !== undefined ? `  ${plural(stage.diagnostics, "finding")}` : "";
      lines.push(`  ${pad(stage.name, 9)}${pad(stage.ok ? "ok" : "failed", 9)}${pad(`${stage.ms} ms`, 8)}${count}`.trimEnd());
    }
  }
  for (const record of records) {
    if (record.ran) {
      lines.push(...record.ran.lines);
    }
  }
  const notes = records.flatMap((record) => (record.ran?.notes ?? []).map((note) => `  ${record.name}: ${note}`));
  if (notes.length > 0) {
    lines.push("", "Notes", ...notes);
  }

  const { summary } = report;
  if (state.plan || state.empty) {
    const steps = summary.steps.resolved + summary.steps.undefined + summary.steps.ambiguous + summary.steps.outOfScope;
    lines.push("", `Checked ${plural(steps, "step")} in ${plural(summary.scenarios, "scenario")} across ${plural(summary.features, "feature")}.`);
  }
  lines.push(report.ok ? "ok: nothing to fix." : `Not ok (exit ${report.exitCode}).`);
  for (const next of report.next) {
    lines.push(`Rerun: ${next.argv.join(" ")}`);
  }
  if (report.rev !== null) {
    lines.push(`rev ${report.rev}`);
  }
  return `${lines.join("\n")}\n`;
};
