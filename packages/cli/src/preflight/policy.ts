import {
  AM1004,
  AM1110,
  AM2101,
  AM2102,
  AM2103,
  AM2104,
  AM2108,
  AM2115,
  AM3604,
  AM2301,
  AM2302,
  AM2303,
  AM2304,
  AM2309,
  AM2312,
  AM2524,
  AM2525,
  AM7002,
  AM7004,
  exitCodeOfDiagnostics,
  type ProjectDiagnostic,
} from "@autometa/project";

/** Exit code when `--strict` stops a run on a warning or a step finding (D-33). */
export const STRICT_EXIT_CODE = 4;

/** `AUTOMETA_PREFLIGHT=0` (or `false`, `off`, `no`) turns the preflight off, as `--no-preflight` does. */
export const PREFLIGHT_ENV_VAR = "AUTOMETA_PREFLIGHT";

/**
 * The step diagnostics of the plan. Until 1.0 they are printed and the run goes on, so the scenarios
 * that use them fail as they do today (Q-56, D-46).
 */
const STEP_CODES: ReadonlySet<string> = new Set([AM2101, AM2102, AM2103, AM2104, AM2301, AM2302, AM2303, AM2304, AM2309, AM2312]);

/**
 * Whether `autometa run` runs its preflight. `--no-preflight` is `flag === false`. The environment
 * variable is the opt-out for a CI job that cannot change its command line. The opt-out is for one
 * minor release: the preflight is what makes the run's errors appear before the first service starts.
 */
export const preflightEnabled = (flag: boolean | undefined, env: NodeJS.ProcessEnv = process.env): boolean => {
  if (flag === false) {
    return false;
  }
  return !/^(0|false|off|no)$/iu.test(env[PREFLIGHT_ENV_VAR]?.trim() ?? "");
};

/**
 * Errors about which scenario is which, not ones to stop a run for: the scenario runs as any other and fails the run by
 * itself when it fails. A quarantine entry that holds nothing has expired (AM7002) or names more than one scenario
 * (AM7004) (D-128); one `@id:` value on two scenarios is AM2115 (D-196). A `@perf:weight=` the load cannot use is AM3604
 * (D-204): `autometa run` treats the scenario as any other, and `autometa perf` refuses it. `verify` exits 4 for them, and
 * `--strict` stops a run on them.
 */
const INTEGRITY_ERRORS: ReadonlySet<string> = new Set([AM2115, AM3604, AM7002, AM7004]);

export const isIntegrityError = (diagnostic: ProjectDiagnostic): boolean => INTEGRITY_ERRORS.has(diagnostic.code);

export const isStepDiagnostic = (diagnostic: ProjectDiagnostic): boolean => STEP_CODES.has(diagnostic.code);

/**
 * A node whose env would fail (AM2524, AM2525): a required key is missing or does not parse, or a `requires` is not met under
 * `env.onMissing: "fail"`. The scenarios of that node fail when they start (D-118). One a file threw while it loaded is
 * not: it is a load error at that file (D-137).
 */
export const isEnvFailure = (diagnostic: ProjectDiagnostic): boolean =>
  (diagnostic.code === AM2524 || diagnostic.code === AM2525) && diagnostic.severity === "error" && diagnostic.loading !== true;

/**
 * An error about one feature, or the features of one node. A feature that cannot be placed (AM2108) and a node whose env would
 * fail (AM2524, AM2525) fail their own scenarios when they start, as they do under Vitest, Jest and Playwright when they run
 * without the CLI (D-63, D-118), so the run goes on. The preflight still prints them, and `--strict` still stops on them.
 */
export const isFeatureFailure = (diagnostic: ProjectDiagnostic): boolean =>
  diagnostic.loading !== true && ((diagnostic.code === AM2108 && diagnostic.severity === "error") || isEnvFailure(diagnostic));

/**
 * The findings that stop the run whatever else is true: errors that are not step diagnostics. A
 * config, selection or load error cannot be run past (a load error means a file's steps are unknown),
 * so they stop before any service starts. AM1004 is left out because `autometa run` has already
 * printed or thrown it before the preflight starts. A feature that cannot be placed (AM2108) and a node
 * whose env would fail (AM2524, AM2525) are left out too: they fail those scenarios, not the run,
 * unless a file threw one while it loaded (`loading`), which stops the run as any load error does. So are
 * a quarantine entry that holds nothing (AM7002, AM7004), a duplicated `@id:` (AM2115) and a perf weight the load cannot
 * use (AM3604): the scenarios run.
 */
export const stoppingErrors = (diagnostics: readonly ProjectDiagnostic[]): ProjectDiagnostic[] =>
  diagnostics.filter(
    (diagnostic) =>
      diagnostic.severity === "error" &&
      diagnostic.code !== AM1004 &&
      // A diagnostic a file threw while it loaded stops the run whatever its code: the file did not finish loading,
      // so its steps are unknown (D-137). Only findings made from a model that loaded are a step's, an integrity error
      // or a feature's.
      (diagnostic.loading === true ||
        (!isStepDiagnostic(diagnostic) && !isIntegrityError(diagnostic) && !isFeatureFailure(diagnostic)))
  );

export type PreflightDecision =
  | { readonly stop: false }
  | {
      readonly stop: true;
      /** 3 for a load error, 2 for a config or selection error, 4 under `--strict`. Exit 3 outranks 2. */
      readonly exitCode: number;
      /** What stopped it: an error to fix, or `--strict` refusing a warning or a step finding. */
      readonly reason: "error" | "strict";
      /** The diagnostics that stopped it. */
      readonly diagnostics: readonly ProjectDiagnostic[];
    };

/**
 * What the preflight does with a set of diagnostics. Errors that are not step diagnostics stop the
 * run (exit 3 for a load error, else 2), except a feature that cannot be placed (AM2108) and a node whose env would
 * fail (AM2524, AM2525), which print and fail their own scenarios. Step diagnostics and warnings print and the run continues,
 * unless `--strict`, which stops on any warning or error that is left (exit 4), except AM1110 (a file
 * the preflight's loader could not import, that the runner may). Information never fails.
 */
export const decidePreflight = (
  diagnostics: readonly ProjectDiagnostic[],
  options: { readonly strict?: boolean } = {}
): PreflightDecision => {
  const errors = stoppingErrors(diagnostics);
  if (errors.length > 0) {
    return { stop: true, exitCode: exitCodeOfDiagnostics(errors), reason: "error", diagnostics: errors };
  }
  if (options.strict) {
    // AM1110 is a limit of the preflight's loader, not a fault of the project, so strictness does not turn it into a failure.
    const left = diagnostics.filter(
      (diagnostic) => diagnostic.severity !== "info" && diagnostic.code !== AM1004 && diagnostic.code !== AM1110
    );
    if (left.length > 0) {
      return { stop: true, exitCode: STRICT_EXIT_CODE, reason: "strict", diagnostics: left };
    }
  }
  return { stop: false };
};
