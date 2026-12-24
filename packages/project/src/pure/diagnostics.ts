/**
 * The diagnostic shape and the codes the project model reports. This file imports only the shape the lists
 * of findings share, from `@autometa/errors` (which imports nothing), so the pure core can use it anywhere.
 * `ProjectError`, which throws diagnostics, lives one folder up.
 */

import { formatDiagnostic, type Diagnostic, type DiagnosticSeverity } from "@autometa/errors";

export { formatDiagnostic, type DiagnosticSeverity };

/**
 * Codes the model reports, as listed in the error-code registry.
 *
 * AM1: config and project
 * - `AM1001`: no config found, or the config named with `-c` / `AUTOMETA_CONFIG` is missing.
 * - `AM1002`: the config file threw while it was loading (an exception from its own code or its imports).
 * - `AM1004`: a config key Autometa does not know.
 * - `AM1006`: a relative path now resolves against the config's folder, not the working folder.
 * - `AM1015`: a synchronous host (`featureEntrySync`) was given a loader that returned a promise.
 * - `AM1010`: the manifest is stale: the step definitions a worker loaded differ from the manifest's.
 * - `AM1011`: the manifest is unreadable, or names a schema version this package does not know.
 * - `AM1027`: an entry of `test.serial` matches no feature file (a warning; `--strict` fails on it). The CLI finds it.
 * - `AM1028`: a feature, rule, scenario, outline or Examples block carries a `@perf` or `@perf:...` tag, which are reserved for the performance mode (a warning; `--strict` fails on it).
 * - `AM3604`: a `@perf:weight=` tag whose value is not a number above 0. `autometa perf` refuses it when it loads the scenarios.
 * - `AM1101`: a project file opened a network connection or started a server while it was loading.
 * - `AM1102`: a project file read an environment variable while it was loading.
 * - `AM1103`: a project file started a process while it was loading.
 * - `AM1104`: a project file wrote a file outside the cache and temp folders while it was loading.
 * - `AM1105`: a project file left a timer, listener or socket running once it had loaded.
 * - `AM1108`: an Autometa API that needs a running scenario was called while loading.
 * - `AM1109`: a project file threw something that is not a diagnostic while it was loading. A diagnostic a file throws while
 *   it loads (`AM2502`, `AM4501`, `AM2533`, ...) is reported under its own code, marked `loading` (a load error, exit code 3).
 * - `AM1110`: a project file could not be checked because Autometa's loader cannot resolve or load what the test runner can.
 * - `AM1201`: unknown group in `-g`.
 * - `AM1202`: unknown module in `-m`.
 * - `AM1203`: ambiguous module suffix in `-m`.
 * - `AM1204`: an explicit path falls entirely outside the selected groups or modules.
 * - `AM1205`: the selection matches no scenarios.
 * - `AM1206`: a tag expression does not parse. Thrown as `TagExpressionError` (`./tag-expression-error`).
 * - `AM1207`: a feature path given on the command line does not exist. The CLI reports it before a run starts.
 *
 * AM2: discovery and plan-time checks
 * - `AM2101`: a step in a scenario has no definition (undefined step).
 * - `AM2102`: a step matches more than one definition on the same node (ambiguous step).
 * - `AM2103`: a step matches a definition that is not in scope for the node its feature runs on.
 * - `AM2104`: the same, where the definition is in a sibling module under the same parent (a group or a module).
 * - `AM2106`: a Cucumber expression that does not compile.
 * - `AM2107`: two definitions with the same expression on one node.
 * - `AM2108`: a feature cannot be placed on the node its path or `@scope` tag names.
 * - `AM2109`: a step definition no selected scenario uses.
 * - `AM2113`: a block of a selected feature holds nothing to run: a scenario or outline with no steps, an outline with no example rows, a Rule with no scenarios, a feature with no scenarios, or a Background with no steps (a warning; `--strict` fails on it).
 * - `AM2114`: two scenarios of a feature share a rule and a name and carry no `@id:` tag, so nothing tells them apart (a warning; `--strict` fails on it).
 * - `AM2115`: one `@id:` value is on two or more scenarios of the project (an error; a run goes on, `verify` exits 4).
 * - `AM2301`: a step declares a table the feature step does not give (plan time, from `verify`; the same code when the step starts).
 * - `AM2302`: a feature step has a table, and the step definition it binds to declares none (plan time and step start).
 * - `AM2303`: a column the step declares that the feature step's table has no header for (plan time, from `verify`; the same code when the step starts).
 * - `AM2304`: a header of the feature step's table that no column the step declares reads (plan time and step start).
 * - `AM2309`: a doc string the step declares and the feature step does not give, or one the feature step gives and the definition does not declare.
 * - `AM2312`: two headers of the feature step's table read as one declared column (plan time and step start).
 * - `AM2402`: a feature, rule, scenario or Examples block is tagged `@failing` or `@fails`, which do nothing since 1.0 (a warning; `--strict` fails on it).
 * - `AM2504`: the suite tree declares a node the config does not (the node's steps cannot be placed).
 * - `AM2519`: a fixture's text reads a name its own layer overrides (a warning; the read is `AM2518` when it runs).
 * - `AM2523`: a node's `requires` names a requirement set the config's `env.requirements` does not define.
 * - `AM2524`: a selected node's env cannot be resolved for the profile: a required key is missing or a value does not parse (`autometa run`'s preflight reports it before a host starts; the run fails that node's scenarios with the same code).
 * - `AM2525`: a selected node's `requires` is not met and the profile's `env.onMissing` is `fail` (reported by the preflight; the run fails that node's scenarios).
 * - `AM2526`: a requirement set a node names lists a key that no env of the node or above declares (a warning).
 * - `AM2531`: a fixture or a process hook appears to read a fixture of a narrower scope (a warning; the read is `AM2513` when it runs).
 * - `AM2532`: a selected feature runs on a config group or module that the suite tree gives no node (a warning; its steps and hooks are the nearest declared node's).
 * - `AM2533`: a second `defineSuite()` from another file while the suite tree holds a root (thrown while a step file loads, so a load error, exit code 3; the message names both call sites).
 * - `AM2506`: a feature cannot run because the loaded suite tree has no executor (`ProjectError`, a load error).
 *
 * AM7: test integrity (the quarantine file, `autometa.quarantine.json`)
 * - `AM7001`: the quarantine file is not valid: not JSON, a wrong shape, an unknown key, a missing `reason`, `owner` or `since`, a bad date, and so on (an error that stops the command, exit code 2).
 * - `AM7002`: an entry has expired, so it holds nothing (an error; the plan reports it, `run` goes on, `--strict` stops).
 * - `AM7003`: an entry matches no scenario (a warning; `--strict` fails on it).
 * - `AM7004`: an entry matches more than one scenario, or two entries match one, so neither holds anything (an error, as AM7002).
 */
export const AM1001 = "AM1001";
export const AM1002 = "AM1002";
export const AM1004 = "AM1004";
export const AM1006 = "AM1006";
export const AM1015 = "AM1015";
export const AM1010 = "AM1010";
export const AM1011 = "AM1011";
export const AM1027 = "AM1027";
export const AM1028 = "AM1028";
export const AM1101 = "AM1101";
export const AM1102 = "AM1102";
export const AM1103 = "AM1103";
export const AM1104 = "AM1104";
export const AM1105 = "AM1105";
export const AM1108 = "AM1108";
export const AM1109 = "AM1109";
export const AM1110 = "AM1110";
export const AM1201 = "AM1201";
export const AM1202 = "AM1202";
export const AM1203 = "AM1203";
export const AM1204 = "AM1204";
export const AM1205 = "AM1205";
export const AM1207 = "AM1207";
export const AM2101 = "AM2101";
export const AM2102 = "AM2102";
export const AM2103 = "AM2103";
export const AM2104 = "AM2104";
export const AM2106 = "AM2106";
export const AM2107 = "AM2107";
export const AM2108 = "AM2108";
export const AM2109 = "AM2109";
export const AM2113 = "AM2113";
export const AM2114 = "AM2114";
export const AM2115 = "AM2115";
export const AM2301 = "AM2301";
export const AM2302 = "AM2302";
export const AM2303 = "AM2303";
export const AM2304 = "AM2304";
export const AM2309 = "AM2309";
export const AM2312 = "AM2312";
export const AM2402 = "AM2402";
export const AM2504 = "AM2504";
export const AM2506 = "AM2506";
export const AM2519 = "AM2519";
export const AM2523 = "AM2523";
export const AM2524 = "AM2524";
export const AM2525 = "AM2525";
export const AM2526 = "AM2526";
export const AM2531 = "AM2531";
export const AM2532 = "AM2532";
export const AM2533 = "AM2533";
export const AM3604 = "AM3604";
export const AM7001 = "AM7001";
export const AM7002 = "AM7002";
export const AM7003 = "AM7003";
export const AM7004 = "AM7004";

export type ProjectDiagnosticCode =
  | typeof AM1001
  | typeof AM1002
  | typeof AM1004
  | typeof AM1006
  | typeof AM1015
  | typeof AM1010
  | typeof AM1011
  | typeof AM1027
  | typeof AM1028
  | typeof AM1101
  | typeof AM1102
  | typeof AM1103
  | typeof AM1104
  | typeof AM1105
  | typeof AM1108
  | typeof AM1109
  | typeof AM1110
  | typeof AM1201
  | typeof AM1202
  | typeof AM1203
  | typeof AM1204
  | typeof AM1205
  | typeof AM1207
  | typeof AM2101
  | typeof AM2102
  | typeof AM2103
  | typeof AM2104
  | typeof AM2106
  | typeof AM2107
  | typeof AM2108
  | typeof AM2109
  | typeof AM2113
  | typeof AM2114
  | typeof AM2115
  | typeof AM2301
  | typeof AM2302
  | typeof AM2303
  | typeof AM2304
  | typeof AM2309
  | typeof AM2312
  | typeof AM2402
  | typeof AM2504
  | typeof AM2506
  | typeof AM2519
  | typeof AM2523
  | typeof AM2524
  | typeof AM2525
  | typeof AM2526
  | typeof AM2531
  | typeof AM2532
  | typeof AM2533
  | typeof AM3604
  | typeof AM7001
  | typeof AM7002
  | typeof AM7003
  | typeof AM7004;

/**
 * Any Autometa code: `AM` and a number. A diagnostic a project file throws while it loads keeps its own code, which
 * may be any package's, so a finding's code is not limited to {@link ProjectDiagnosticCode}.
 */
export type AutometaCode = `AM${number}`;

/** One finding about the project. Errors stop the command; warnings are printed. */
export interface ProjectDiagnostic extends Diagnostic {
  readonly code: ProjectDiagnosticCode | AutometaCode;
  /**
   * True for a diagnostic a project file threw while it loaded, reported under its own code (`AM2502`, `AM4501`, ...).
   * It is a load error whatever the code: the file did not finish loading, so what else it defines is unknown, and the
   * exit code is 3. Absent on every other finding.
   */
  readonly loading?: boolean;
  /** The config file the finding is about, when known. */
  readonly configPath?: string;
  /** For AM1004: the key's full path, for example `default.modules.stepScopping`. */
  readonly key?: string;
  /** For AM1004: the known key the unknown one most likely misspells. */
  readonly suggestion?: string;
  /** For AM2108 and AM1204: the feature file or path the finding is about, relative to the project root. */
  readonly uri?: string;
  /** For AM1101 to AM1109: what was found, for example `127.0.0.1:5432`, `BASE_URL`, or the error's stack. A `loading` finding has none: its message is the diagnostic's own text. */
  readonly detail?: string;
  /** For AM1010 and AM1011: the manifest file the finding is about. */
  readonly manifestPath?: string;
  /** For AM1010: the project files whose step definitions differ from the manifest's. */
  readonly files?: readonly string[];
  /** For model findings: the node the finding is about, for example `back-office/refunds`. */
  readonly node?: string;
  /** For AM2524 and AM2525: how many selected scenarios run on `node`, and so fail. */
  readonly scenarios?: number;
  /** For plan findings: the line in `uri` (a step in a feature) or in `file` (a step definition). */
  readonly line?: number;
  /** For plan findings about a definition: its file, relative to the project root. */
  readonly file?: string;
  /** For plan findings about a step in a feature: the step as written, keyword included. */
  readonly step?: string;
  /** For AM7001 to AM7004: the index of the entry in the quarantine file's `entries`. Absent for a finding about the file as a whole. */
  readonly entry?: number;
  /** For AM2102, AM2103 and AM2104: the ids of the definitions involved, in the order they are tried. */
  readonly candidates?: readonly string[];
}

/**
 * What each introspection finding means and how to fix it, in words a person can act on. The CLI
 * prints one block per code, then the files: the explanation is the same for every file.
 */
export const INTROSPECTION_RULES: Readonly<Record<string, { readonly summary: string; readonly fix: string }>> = {
  AM1101: {
    summary: "A project file opened a connection or started a server while Autometa was loading it",
    fix: "Build clients in a hook or a step, which run for a scenario, and start servers in a hook.",
  },
  AM1102: {
    summary: "A project file read an environment variable while Autometa was loading it",
    fix: "Read the variable in a hook or a step, where the profile is chosen.",
  },
  AM1103: {
    summary: "A project file started a process while Autometa was loading it",
    fix: "Start the process in a hook.",
  },
  AM1104: {
    summary: "A project file wrote a file while Autometa was loading it",
    fix: "Write in a hook or a step. Writes under the cache folder and the temp folder are allowed.",
  },
  AM1105: {
    summary: "A project file left a timer, listener or socket running after it loaded",
    fix: "Start it in a hook (BeforeFeature, say) and close it in the matching After hook, so the loading process can exit on its own.",
  },
  AM1108: {
    summary: "An Autometa API that needs a running scenario was called while Autometa was loading the project",
    fix: "Call it from a hook or a step.",
  },
  AM1109: {
    summary: "A project file threw while Autometa was loading it",
    fix: "Fix the error the stack shows.",
  },
  AM1110: {
    summary: "Autometa's loader could not import a project file the test runner may be able to",
    fix: "No change is needed if the runner loads the file. The steps this file defines were not checked; `--no-preflight` skips the check.",
  },
};

/**
 * The introspection codes. A diagnostic a file throws while it loads is not among them: it keeps its own code and is
 * marked `loading` on the finding. AM1108 and AM1109 are errors always, AM1110 a warning always; the others follow the strictness schedule.
 */
export const INTROSPECTION_CODES: readonly string[] = Object.keys(INTROSPECTION_RULES);
