import { resolve as resolvePath } from "node:path";

import { EnvError } from "@autometa/env";
import { isDiagnosticError } from "@autometa/errors";
import {
  AM2524,
  exitCodeOfDiagnostics,
  formatDiagnostic,
  loadProject,
  resolveLoadedProject,
  type LoadedProject,
  type ProjectDiagnostic,
  type ProjectModel,
  type SelectionInput,
} from "@autometa/project";

import { firstLine, fromProjectDiagnostic, thrownDiagnostics } from "../report/diagnostics";
import { documentHead, numberDiagnostics, stoppedRoot, type CommandDocumentHead, type Diagnostic, type DocumentSelection, type RawDiagnostic } from "../report/document";
import { loadFailure } from "../runtime/step-load-error";
import { missingFeaturePaths, selectionPaths } from "../utils/project-manifest";
import { effectiveTags } from "../utils/tag-filter";
import { AM2111, projectLines } from "../verify/stages";
import { releaseVersion } from "../version";

import { checkNodes, inputOf, treeNodesOf, type EnvCheckInput, type NodeCheck } from "./nodes";
import {
  ENV_CHECK_SCHEMA,
  envCheckDocument,
  formatEnvCheckText,
  type EnvCheckReport,
  type EnvCheckRow,
} from "./report";
import { lowerDecoratedSource } from "../loaders/decorated-source";

/** The command's options: `verify`'s, less the ones that only a verification has (`strict`, `changed`, `since`, `allStages`). */
export interface EnvCheckOptions {
  readonly cwd?: string;
  /** `-c`: an explicit config file, relative to `cwd`. */
  readonly configPath?: string;
  /** `-e`: the profile. */
  readonly environment?: string;
  /** `-g`: limit the check to these groups. */
  readonly groups?: readonly string[];
  /** `-m`: limit the check to these modules. */
  readonly modules?: readonly string[];
  /** `-t`: the tag expression; else `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter`. */
  readonly tags?: string;
  /** Feature files, folders or globs, relative to `cwd`, as `autometa run` takes them. */
  readonly paths?: readonly string[];
  /** The process environment: what the profile's files are read under, and the last layer of the pool. */
  readonly env?: NodeJS.ProcessEnv;
}

/** What the command hands back: the document, and the text it prints without `--json`. */
export interface EnvCheckResult {
  /**
   * The `autometa.env-check/v1` document. A command that was stopped by a config, selection or load error (exit code 2 or
   * 3) gives the head alone, with the error in `diagnostics` and none of the command's own fields (D-112).
   */
  readonly report: EnvCheckReport | StoppedEnvCheck;
  readonly text: string;
}

/** The document of a check that could not start: the head, with the error in `diagnostics`. */
export type StoppedEnvCheck = CommandDocumentHead;

/** Whether the check ran to the end, as opposed to being stopped by an error that is not about a node's env. */
export const hasStatus = (report: EnvCheckResult["report"]): report is EnvCheckReport => "status" in report;

/** The lines under a node's row: the reason in the run's own words, one per line. A pool notice is not one; it is printed once. */
const reasonsOf = (check: NodeCheck): string[] => {
  const { node, outcome } = check;
  if (outcome === undefined || outcome.status === "ok") {
    return [];
  }
  if (outcome.status === "skipped") {
    return [node.unmet ?? outcome.reason];
  }
  if (outcome.code === "AM2525") {
    return [`AM2525: ${node.unmet ?? outcome.unmet}`];
  }
  return outcome.error.message
    .split("\n")
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("note:"))
    .map((line) => `AM2524: ${line}`);
};

/** One error for a node that would fail, with the code the run would give it (AM2524 or AM2525). A skipped node is not a finding. */
const diagnosticOf = (check: NodeCheck): RawDiagnostic[] => {
  const { node, outcome } = check;
  if (outcome === undefined || outcome.status !== "failed") {
    return [];
  }
  // The error's own words: its message is the code, a colon and then this.
  const { line, rest } = firstLine(typeof outcome.error.detail === "string" ? outcome.error.detail : outcome.error.message);
  return [
    {
      code: outcome.code,
      severity: "error",
      message: line,
      scope: node.node,
      ...(rest.length > 0 ? { details: { detail: rest } } : {}),
    },
  ];
};

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

const selectionOf = async (loaded: LoadedProject, options: EnvCheckOptions, cwd: string, env: NodeJS.ProcessEnv): Promise<{ readonly input: SelectionInput; readonly tags: string | undefined }> => {
  const { tags } = effectiveTags(loaded, options.tags, env);
  return {
    tags,
    input: {
      ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
      ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
      ...(tags !== undefined ? { tags } : {}),
      paths: await selectionPaths({ cwd, projectRoot: loaded.root, patterns: options.paths }),
    },
  };
};

/** The document and text of a check that was stopped by an error that is about the project, not about a node's env. */
const stopped = (
  cwd: string,
  diagnostics: readonly RawDiagnostic[],
  lines: readonly string[],
  exitCode: number
): EnvCheckResult => ({
  report: documentHead({
    schema: ENV_CHECK_SCHEMA,
    version: releaseVersion(cwd),
    exitCode,
    profile: null,
    tags: null,
    selection: { groups: [], modules: [], paths: [] },
    diagnostics: numberDiagnostics(diagnostics),
  }),
  text: `${lines.join("\n")}\n`,
});

const stoppedByProject = (cwd: string, findings: readonly ProjectDiagnostic[], exitCode: number, root: string | undefined): EnvCheckResult => {
  const shown = findings.filter((entry) => entry.severity !== "info");
  return stopped(
    cwd,
    shown.map((entry) => fromProjectDiagnostic(entry, root)),
    // The blocks `verify` prints for a project's findings: a file that threw is named with its stack.
    projectLines(shown).slice(1),
    exitCode
  );
};

/**
 * Can this machine, in this profile, run this selection? (D-118.) It loads the project as `verify`'s `parse` stage does
 * (introspection: no scenario runs and no service is touched), resolves the selection, reads the env layers once for
 * the profile, and asks `envOutcome`, the function the run asks at a feature's first scenario, once per node that a selected
 * scenario runs on. A node outside the selection is not read.
 *
 * - `ok` (exit 0): every selected node's `requires` are met and its env resolves.
 * - `partial` (exit 7): some selected node is `ok` and some is not.
 * - `unavailable` (exit 78): no selected node is `ok`.
 *
 * Whether a node that cannot run is skipped or fails is the project's policy (`requires`, `env.onMissing`) and is in the
 * report, not in the exit code. A config, selection or load error is the exit code `verify` gives it (2, or 3 for a file that
 * threw), and so is a `.env` file that does not parse (AM2524, 2). No value is ever in the report.
 */
export async function checkEnv(options: EnvCheckOptions = {}): Promise<EnvCheckResult> {
  const cwd = resolvePath(options.cwd ?? process.cwd());
  const processEnv = options.env ?? process.env;

  // AM1207: a feature path typed on the command line that does not exist, checked before the config loads.
  const missing = missingFeaturePaths(cwd, options.paths ?? []);
  if (missing.length > 0) {
    return stoppedByProject(cwd, missing, exitCodeOfDiagnostics(missing), cwd);
  }

  let loaded: LoadedProject | undefined;
  let model: ProjectModel;
  let tags: string | undefined;
  try {
    loaded = await loadProject({
      cwd,
      ...(nonEmpty(options.configPath) ? { config: options.configPath } : {}),
      ...(nonEmpty(options.environment) ? { profile: options.environment } : {}),
      env: processEnv,
      definitions: true,
      // Step files are compiled for the run by esbuild; the ones with decorators are read the same way here.
      transformSource: lowerDecoratedSource,
      // As `verify`'s parse stage loads: a file is imported to see what it declares, and what it did that it should not have is a warning.
      mode: "introspect",
      detectors: "warn",
      writable: [],
      fingerprints: false,
      parseErrors: "collect",
    });
    const selection = await selectionOf(loaded, options, cwd, processEnv);
    tags = selection.tags;
    model = resolveLoadedProject(loaded, selection.input);
  } catch (error) {
    const stop = thrownDiagnostics(error);
    if (stop) {
      return stoppedByProject(cwd, stop.diagnostics, stop.exitCode, loaded?.root ?? stoppedRoot(cwd, options.configPath, processEnv));
    }
    if (loaded === undefined) {
      // The loader failed on something it does not code (a step file it could not run at all): AM1109, or the diagnostic's own code when it threw one, as `verify` reports it.
      const wrapped = thrownDiagnostics(loadFailure(error));
      if (wrapped) {
        return stoppedByProject(cwd, wrapped.diagnostics, wrapped.exitCode, cwd);
      }
    }
    throw error;
  }

  const problems = model.diagnostics.filter((entry) => entry.severity === "error");
  const unparsed = loaded.unparsed ?? [];
  if (problems.length > 0 || unparsed.length > 0) {
    const raw: RawDiagnostic[] = [
      ...problems.map((entry) => fromProjectDiagnostic(entry, loaded?.root)),
      ...unparsed.map(
        (feature): RawDiagnostic => ({
          code: AM2111,
          severity: "error",
          message: `The feature file does not parse: ${firstLine(feature.errors[0]?.message ?? "").line}`,
          location: { file: feature.uri },
        })
      ),
    ];
    const lines = [
      ...projectLines(problems).slice(1),
      ...unparsed.map((feature) => `${AM2111} error: The feature file ${feature.uri} does not parse.`),
    ];
    return stopped(cwd, raw, lines, problems.length > 0 ? exitCodeOfDiagnostics(problems) : 2);
  }

  let input: EnvCheckInput;
  try {
    input = inputOf(loaded, model, processEnv);
  } catch (error) {
    if (error instanceof EnvError) {
      // A `.env` file that does not parse: the message names the file and the line.
      const message = typeof error.detail === "string" ? error.detail : error.message;
      return stopped(cwd, [{ code: AM2524, severity: "error", message }], [`${AM2524} error: ${message}`], 2);
    }
    throw error;
  }

  const treeNodes = treeNodesOf(loaded);
  let checks: NodeCheck[];
  try {
    checks = checkNodes(model, treeNodes, input);
  } catch (error) {
    // AM2523, a `requires` that names a set the config does not define: the load reports it too, so this is for a loader that did not.
    const stop = isDiagnosticError(error) ? thrownDiagnostics(error) : undefined;
    if (stop === undefined) {
      throw error;
    }
    return stoppedByProject(cwd, stop.diagnostics, stop.exitCode, loaded.root);
  }

  const warnings = model.diagnostics.filter((entry) => entry.severity === "warning");
  const diagnostics: Diagnostic[] = numberDiagnostics([
    ...warnings.map((entry) => fromProjectDiagnostic(entry, loaded?.root)),
    ...checks.flatMap(diagnosticOf),
  ]);
  const report = envCheckDocument({
    version: releaseVersion(cwd),
    profile: input.environment,
    tags: tags ?? null,
    selection: { groups: options.groups ?? [], modules: options.modules ?? [], paths: model.selection.paths ?? [] } satisfies DocumentSelection,
    diagnostics,
    files: input.pool.files,
    notices: input.pool.notices,
    nodes: checks.map((check) => check.node),
  });
  const rows: EnvCheckRow[] = checks.map((check) => ({ node: check.node, reasons: reasonsOf(check) }));
  return { report, text: formatEnvCheckText(report, rows, warnings.map((entry) => formatDiagnostic(entry))) };
}
