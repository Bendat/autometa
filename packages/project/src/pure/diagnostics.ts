/**
 * The diagnostic shape and the codes the project model reports. This file imports nothing, so the
 * pure core can use it anywhere. `ProjectError`, which throws diagnostics, lives one folder up.
 */

/**
 * Codes the model reports, as listed in the error-code registry.
 *
 * AM1: config and project
 * - `AM1001`: no config found, or the config named with `-c` / `AUTOMETA_CONFIG` is missing.
 * - `AM1002`: the config file threw while it was loading (an exception from its own code or its imports).
 * - `AM1004`: a config key Autometa does not know.
 * - `AM1006`: a relative path now resolves against the config's folder, not the working folder.
 * - `AM1010`: the manifest is stale: the step definitions a worker loaded differ from the manifest's.
 * - `AM1011`: the manifest is unreadable, or names a schema version this package does not know.
 * - `AM1201`: unknown group in `-g`.
 * - `AM1202`: unknown module in `-m`.
 * - `AM1203`: ambiguous module suffix in `-m`.
 * - `AM1204`: an explicit path falls entirely outside the selected groups or modules.
 * - `AM1205`: the selection matches no scenarios.
 * - `AM1206`: a tag expression does not parse. Thrown as `TagExpressionError` (`./tag-expression-error`).
 *
 * AM2: discovery and plan-time checks
 * - `AM2101`: a step in a scenario has no definition (undefined step).
 * - `AM2102`: a step matches more than one definition on the same node (ambiguous step).
 * - `AM2103`: a step matches a definition that is not in scope for the node its feature runs on.
 * - `AM2104`: the same, where the definition is in a sibling module of the same group.
 * - `AM2105`: a step file's folder implies one node, but its steps are registered on another node's environment.
 * - `AM2106`: a Cucumber expression that does not compile.
 * - `AM2107`: two definitions with the same expression on one node.
 * - `AM2108`: a feature cannot be placed on the node its path or `@scope` tag names.
 * - `AM2109`: a step definition no selected scenario uses.
 */
export const AM1001 = "AM1001";
export const AM1002 = "AM1002";
export const AM1004 = "AM1004";
export const AM1006 = "AM1006";
export const AM1010 = "AM1010";
export const AM1011 = "AM1011";
export const AM1201 = "AM1201";
export const AM1202 = "AM1202";
export const AM1203 = "AM1203";
export const AM1204 = "AM1204";
export const AM1205 = "AM1205";
export const AM2101 = "AM2101";
export const AM2102 = "AM2102";
export const AM2103 = "AM2103";
export const AM2104 = "AM2104";
export const AM2105 = "AM2105";
export const AM2106 = "AM2106";
export const AM2107 = "AM2107";
export const AM2108 = "AM2108";
export const AM2109 = "AM2109";

export type ProjectDiagnosticCode =
  | typeof AM1001
  | typeof AM1002
  | typeof AM1004
  | typeof AM1006
  | typeof AM1010
  | typeof AM1011
  | typeof AM1201
  | typeof AM1202
  | typeof AM1203
  | typeof AM1204
  | typeof AM1205
  | typeof AM2101
  | typeof AM2102
  | typeof AM2103
  | typeof AM2104
  | typeof AM2105
  | typeof AM2106
  | typeof AM2107
  | typeof AM2108
  | typeof AM2109;

/** `info` is a finding that never fails a command (AM2109). */
export type DiagnosticSeverity = "error" | "warning" | "info";

/** One finding about the project. Errors stop the command; warnings are printed. */
export interface ProjectDiagnostic {
  readonly code: ProjectDiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  /** The config file the finding is about, when known. */
  readonly configPath?: string;
  /** For AM1004: the key's full path, for example `default.modules.stepScopping`. */
  readonly key?: string;
  /** For AM1004: the known key the unknown one most likely misspells. */
  readonly suggestion?: string;
  /** For AM2108 and AM1204: the feature file or path the finding is about, relative to the project root. */
  readonly uri?: string;
  /** For AM1010 and AM1011: the manifest file the finding is about. */
  readonly manifestPath?: string;
  /** For AM1010: the project files whose step definitions differ from the manifest's. */
  readonly files?: readonly string[];
  /** For model findings: the node the finding is about, for example `admin-api/contract-repair`. */
  readonly node?: string;
  /** For plan findings: the line in `uri` (a step in a feature) or in `file` (a step definition). */
  readonly line?: number;
  /** For plan findings about a definition: its file, relative to the project root. */
  readonly file?: string;
  /** For plan findings about a step in a feature: the step as written, keyword included. */
  readonly step?: string;
  /** For AM2102, AM2103 and AM2104: the ids of the definitions involved, in the order they are tried. */
  readonly candidates?: readonly string[];
}

/** `AM1004 error: ...`, the one-line form the CLI prints. */
export const formatDiagnostic = (diagnostic: ProjectDiagnostic): string =>
  `${diagnostic.code} ${diagnostic.severity}: ${diagnostic.message}`;
