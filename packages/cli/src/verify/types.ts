import type { LoadedProject, SelectionInput } from "@autometa/project";
import type { ProjectModel, ProjectPlan } from "@autometa/project/pure";

import type { CommandDocumentHead, Diagnostic, DiagnosticSeverity, DocumentSelection, RawDiagnostic } from "../report/document";
import type { StepCounts } from "../steps/diagnostics";
import type { StepsReport } from "../steps/report";

import type { GitChanges } from "./changed";

/** The `schema` value of the JSON report. It changes only when a field is removed or changes meaning. */
export const VERIFY_SCHEMA = "autometa.verify/v1";

/**
 * The stages, in the order they run. `types`, `lint`, `guard` and `run` (06a A1) slot in here: add the
 * name, a stage to `STAGES` in `stages.ts`, and nothing else in the report changes.
 */
export const STAGE_NAMES = ["parse", "resolve", "bind"] as const;
export type StageName = (typeof STAGE_NAMES)[number];

/** Exit code when a stage found an error, or `--strict` met a warning (project-model D-33). */
export const DIAGNOSTICS_EXIT_CODE = 4;

export type VerifySeverity = DiagnosticSeverity;

export type { RawDiagnostic };

/**
 * The document's diagnostic, with the stage that found it and `fixes`, which is always empty until the
 * machine-readable fixes exist. `id`: `d1`, `d2`, ... stable within one report: findings are sorted by stage,
 * file, line and code.
 */
export interface VerifyDiagnostic extends Diagnostic {
  readonly stage: StageName;
  readonly fixes: readonly never[];
}

export type StageReport =
  | {
      readonly name: StageName;
      readonly ok: boolean;
      readonly ms: number;
      /** Findings of this stage, warnings included. Left out when there are none. */
      readonly diagnostics?: number;
      /** What the stage could not check, in sentences. Left out when empty. */
      readonly notes?: readonly string[];
    }
  | {
      readonly name: StageName;
      /** `blocked-by:<stage>`. */
      readonly skipped: string;
    };

export interface VerifyChanged {
  /** `HEAD`, or the ref given to `--since`. */
  readonly since: string;
  /** The files git reports as changed under the project root, relative to it. */
  readonly files: readonly string[];
  /** The features the changes reach, relative to the project root. */
  readonly features: readonly string[];
  /** Why more than the changed features are verified, or why a file was left out. */
  readonly notes: readonly string[];
}

/** What was asked for, as typed, and what `--changed` made of it. */
export interface VerifySelection extends DocumentSelection {
  readonly changed: VerifyChanged | null;
}

/**
 * The `autometa.verify/v1` document: the head every command's document starts with, then `rev`, the stages, the
 * counts and the command that repeats the run.
 */
export interface VerifyReport extends CommandDocumentHead<VerifySelection, VerifyDiagnostic> {
  /** The project model's `rev` for the selection given on the command line, or `null` when the project could not be loaded. */
  readonly rev: string | null;
  readonly stages: readonly StageReport[];
  readonly counts: StepCounts;
  readonly next: readonly { readonly do: "rerun"; readonly argv: readonly string[] }[];
}

/** What a stage that ran hands back. */
export interface StageResult {
  readonly diagnostics: readonly RawDiagnostic[];
  /** The text report's lines for this stage's findings: sections, each led by a blank line. */
  readonly lines: readonly string[];
  readonly notes?: readonly string[];
}

/** What a stage returns: its result, or the stage whose missing output stopped it. */
export type StageOutcome = { readonly ran: StageResult } | { readonly blocked: StageName };

/** What the stages share while one `verify` runs. */
export interface VerifyState {
  loaded?: LoadedProject;
  /** The model for the selection typed on the command line, before `--changed` narrows it. */
  model?: ProjectModel;
  /** The selection typed on the command line (`-g`, `-m`, `-t`, paths). */
  selection?: SelectionInput;
  /** What git reports as changed, with `--changed`. */
  changes?: GitChanges;
  /** True when `--changed` reached no feature: the later stages have nothing to check. */
  empty?: boolean;
  /** The model and plan of the set being verified. */
  verifiedModel?: ProjectModel;
  plan?: ProjectPlan;
  stepsReport?: StepsReport;
  changed?: VerifyChanged;
  /** The profile name, kept for the report even when the project did not load. */
  profile?: string;
  tags?: string;
  /** True when the model cannot be trusted (a selection error): later stages are blocked even under `--all-stages`. */
  unusable?: boolean;
}
