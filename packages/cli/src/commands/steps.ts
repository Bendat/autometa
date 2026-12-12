import { resolve as resolvePath } from "node:path";

import type { Command } from "commander";
import { ProjectError, loadProject, planProject, resolveLoadedProject } from "@autometa/project";

import { dropUnverifiable } from "../preflight";
import { stoppedDocument, stoppedRoot } from "../report/document";
import { StepLoadError } from "../runtime/step-load-error";
import { formatStopErrors } from "../steps/introspection-text";
import {
  STEPS_SCHEMA,
  buildStepsReport,
  exitCodeFor,
  formatStepsText,
  stepsDocument,
  type StepsReport,
} from "../steps/report";
import { missingFeaturePaths, selectionPaths } from "../utils/project-manifest";
import { effectiveTags } from "../utils/tag-filter";
import { cliVersion } from "../version";

export interface StepsOptions {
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
  /** `--strict`: unknown config keys are errors (AM1004), as for `run`. */
  readonly strict?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Loads the project with its step definitions, resolves the selection and plans it: the
 * three stages `autometa run` uses, without running anything. The step, support and event files are
 * imported (their top level runs, nothing else), so the report can say which steps are undefined,
 * ambiguous, defined out of scope or unused.
 *
 * The files are imported in introspection mode (project-model 5): the same guard and detectors as the
 * `run` preflight, so importing a step file cannot start a service. What a file did that it should not
 * have is a warning (AM1101 to AM1105) in the report.
 *
 * Config, selection and tag errors are thrown as `ProjectError` (AM1xxx, AM2108; exit code 2), and a feature path
 * typed on the command line that does not exist is AM1207, also exit code 2. A step
 * or support file that throws while it loads, or that calls something Autometa refuses during a load
 * (AM1108), is an error naming the file (AM1109, AM1108; exit code 3). Findings about steps are not
 * errors here: they are the report (the exit code is 4 when one is an error, as for `verify`).
 */
export async function stepsProject(options: StepsOptions = {}): Promise<StepsReport> {
  const cwd = resolvePath(options.cwd ?? process.cwd());
  const env = options.env ?? process.env;

  // AM1207: a feature path typed on the command line that does not exist stops the check before the config loads, as `run` does.
  const missingPaths = missingFeaturePaths(cwd, options.paths ?? []);
  if (missingPaths.length > 0) {
    throw new ProjectError(missingPaths);
  }

  let loaded: Awaited<ReturnType<typeof loadProject>>;
  try {
    loaded = await loadProject({
      cwd,
      ...(nonEmpty(options.configPath) ? { config: options.configPath } : {}),
      ...(nonEmpty(options.environment) ? { profile: options.environment } : {}),
      env,
      definitions: true,
      // Importing a step file must not touch a service: connect, spawn, listen and writes outside temp
      // and cache folders are blocked, and each is a finding (AM1101 to AM1105) naming the file. The
      // findings are warnings here, as in the run's preflight, until 1.0 (Q-53).
      mode: "introspect",
      detectors: "warn",
      writable: [],
      fingerprints: false,
      strict: options.strict === true,
    });
  } catch (error) {
    // A ProjectError (no config, unknown key, a config that throws) already has its code and exit code.
    if (ProjectError.isProjectError(error) || (error as { exitCode?: unknown } | undefined)?.exitCode !== undefined) {
      throw error;
    }
    throw new StepLoadError(error);
  }

  const { tags } = effectiveTags(loaded, options.tags, env);
  const model = resolveLoadedProject(loaded, {
    ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
    ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
    ...(tags !== undefined ? { tags } : {}),
    paths: await selectionPaths({ cwd, projectRoot: loaded.root, patterns: options.paths }),
  });

  // A selection that names something that does not exist (AM1201 to AM1203, AM2108) cannot be checked.
  const errors = model.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0) {
    throw new ProjectError(errors);
  }

  // A file that was stopped half-way (a blocked connect, say) may define steps we never saw, so an
  // undefined step under the nodes it feeds is not reported; the report says which files and how many.
  const { plan, unchecked } = dropUnverifiable(planProject(model, { live: loaded.live }), model, loaded);
  return buildStepsReport(model, plan, unchecked);
}

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

const exitCodeOf = (error: unknown): number | undefined => {
  const code = (error as { exitCode?: unknown } | undefined)?.exitCode;
  return typeof code === "number" && Number.isInteger(code) ? code : undefined;
};

export function registerStepsCommand(program: Command): Command {
  return program
    .command("steps")
    .description("Report undefined, ambiguous, out-of-scope and unused steps across the project, without running anything")
    .argument("[paths...]", "Feature files, folders or glob patterns to check (default: the whole project)")
    .option("--json", `Print JSON (schema ${STEPS_SCHEMA})`)
    .option("--strict", "Warnings fail too (exit code 4), and unknown config keys become errors. An undefined, ambiguous or out-of-scope step is exit code 4 without it")
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .option("-t, --tags <expression>", "Tag expression; only matching scenarios are checked")
    .option("-g, --group <group>", "Only check these groups. Repeatable.", collectRepeatedString, [] as string[])
    .option("-m, --module <module>", "Only check these modules. Repeatable.", collectRepeatedString, [] as string[])
    .action(
      async (
        paths: string[],
        flags: {
          json?: boolean;
          strict?: boolean;
          config?: string;
          environment?: string;
          tags?: string;
          group?: string[];
          module?: string[];
        }
      ) => {
        try {
          const report = await stepsProject({
            cwd: process.cwd(),
            ...(flags.config ? { configPath: flags.config } : {}),
            ...(flags.environment ? { environment: flags.environment } : {}),
            ...(flags.tags ? { tags: flags.tags } : {}),
            ...(flags.group && flags.group.length > 0 ? { groups: flags.group } : {}),
            ...(flags.module && flags.module.length > 0 ? { modules: flags.module } : {}),
            ...(paths.length > 0 ? { paths } : {}),
            ...(flags.strict ? { strict: true } : {}),
          });
          if (flags.json) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(stepsDocument(report, { strict: flags.strict === true, version: cliVersion }), null, 2));
          } else {
            process.stdout.write(formatStepsText(report));
          }
          process.exitCode = exitCodeFor(report, flags.strict === true);
        } catch (error) {
          // Under --json, a config, selection or load error is a document too: the head, with the error in `diagnostics`.
          const stopped = flags.json ? stoppedDocument(STEPS_SCHEMA, cliVersion, error, stoppedRoot(process.cwd(), flags.config)) : undefined;
          if (stopped !== undefined) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(stopped, null, 2));
            process.exitCode = stopped.exitCode;
            return;
          }
          if (ProjectError.isProjectError(error)) {
            // eslint-disable-next-line no-console -- CLI error reporting
            console.error(formatStopErrors(error.diagnostics));
            process.exitCode = error.exitCode;
            return;
          }
          const code = exitCodeOf(error);
          if (error instanceof Error && code !== undefined) {
            // eslint-disable-next-line no-console -- CLI error reporting
            console.error(error.message);
            process.exitCode = code;
            return;
          }
          // eslint-disable-next-line no-console -- CLI error reporting
          console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
          process.exitCode = 1;
        }
      }
    );
}
