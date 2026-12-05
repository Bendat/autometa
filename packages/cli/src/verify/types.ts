import type { LoadedProject, SelectionInput } from "@autometa/project";
import type { ProjectModel, ProjectPlan } from "@autometa/project/pure";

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

export type VerifySeverity = "error" | "warning";

/** The A2 diagnostic, minus fixes: `fixes` is always empty until the machine-readable fixes exist. */
export interface VerifyDiagnostic {
  /** `d1`, `d2`, ... stable within one report: findings are sorted by stage, file, line and code. */
  readonly id: string;
  readonly stage: StageName;
  readonly code: string;
  readonly severity: VerifySeverity;
  /** One line. The text report adds the detail. */
  readonly message: string;
  /** Where the finding is, relative to the project root with forward slashes. */
  readonly location?: { readonly file: string; readonly line?: number; readonly column?: number };
  /** The node the finding is about, for example `admin-api/contract-repair`. */
  readonly scope?: string;
  /** Structured facts: `step`, `candidates`, `detail`, `key`, `suggestion`. */
  readonly details?: { readonly [key: string]: unknown };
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

export interface VerifySummary {
  /** Features with at least one scenario in the verified set. */
  readonly features: number;
  readonly scenarios: number;
  readonly steps: {
    readonly resolved: number;
    readonly undefined: number;
    readonly ambiguous: number;
    readonly outOfScope: number;
  };
}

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

export interface VerifyReport {
  readonly schema: typeof VERIFY_SCHEMA;
  readonly autometaVersion: string;
  /** The project model's `rev` for the selection given on the command line, or `null` when the project could not be loaded. */
  readonly rev: string | null;
  readonly ok: boolean;
  readonly exitCode: number;
  readonly selection: {
    readonly profile: string | null;
    readonly tags: string | null;
    readonly groups: readonly string[];
    readonly modules: readonly string[];
    readonly paths: readonly string[];
    readonly changed: VerifyChanged | null;
  };
  readonly stages: readonly StageReport[];
  readonly summary: VerifySummary;
  readonly diagnostics: readonly VerifyDiagnostic[];
  readonly next: readonly { readonly do: "rerun"; readonly argv: readonly string[] }[];
}

/** A finding before it gets its id and stage. */
export type RawDiagnostic = Omit<VerifyDiagnostic, "id" | "stage" | "fixes">;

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
