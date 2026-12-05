import { resolve as resolvePath } from "node:path";

import type { Command } from "commander";

import { STAGES, type StageInput } from "../verify/stages";
import { buildReport, formatVerifyText, rerunArgv, type StageRecord } from "../verify/report";
import { STAGE_NAMES, VERIFY_SCHEMA, type StageName, type VerifyReport, type VerifyState } from "../verify/types";
import { cliVersion } from "../version";

export interface VerifyOptions {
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
  /** `--strict`: a warning fails too (exit 4), and unknown config keys are errors (AM1004). */
  readonly strict?: boolean;
  /** `--changed`: verify the features the files changed against `HEAD` reach. */
  readonly changed?: boolean;
  /** `--since <ref>`: as `changed`, against this ref instead of `HEAD`. */
  readonly since?: string;
  /** `--all-stages`: run the later stages even when an earlier one failed. */
  readonly allStages?: boolean;
  /** Whether the command was asked for JSON; only the rerun command in `next` reads it. */
  readonly json?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface VerifyResult {
  /** The `autometa.verify/v1` document. */
  readonly report: VerifyReport;
  /** The text report: what the command prints without `--json`. */
  readonly text: string;
}

/**
 * Verifies the project in stages and stops at the first stage that fails, unless `allStages` is set; a later
 * stage is then reported as `blocked-by:<stage>`. Nothing is run and no service is touched: the stages load
 * the project in introspection mode and read the plan.
 *
 * - `parse`: the project loads (config, step and support files, features) and the selection is valid.
 * - `resolve`: every step binds to one definition its feature can see.
 * - `bind`: the parameter types convert the arguments the features give.
 *
 * Config, selection and load errors are findings of `parse`, with the exit code `steps` gives them (2, or 3
 * for a file that threw). An error that is not one of those (a bug) is thrown.
 */
export async function verifyProject(options: VerifyOptions = {}): Promise<VerifyResult> {
  const input: StageInput = {
    cwd: resolvePath(options.cwd ?? process.cwd()),
    ...(options.configPath ? { configPath: options.configPath } : {}),
    ...(options.environment ? { environment: options.environment } : {}),
    ...(options.groups ? { groups: options.groups } : {}),
    ...(options.modules ? { modules: options.modules } : {}),
    ...(options.tags ? { tags: options.tags } : {}),
    ...(options.paths ? { paths: options.paths } : {}),
    ...(options.strict ? { strict: true } : {}),
    changed: options.changed === true || (options.since !== undefined && options.since.trim().length > 0),
    ...(options.since ? { since: options.since } : {}),
    env: options.env ?? process.env,
  };

  const state: VerifyState = {};
  const records: StageRecord[] = [];
  let failedStage: StageName | undefined;
  for (const stage of STAGES) {
    if (failedStage !== undefined && options.allStages !== true) {
      records.push({ name: stage.name, blockedBy: failedStage });
      continue;
    }
    const started = performance.now();
    const outcome = await stage.run(state, input);
    if ("blocked" in outcome) {
      records.push({ name: stage.name, blockedBy: outcome.blocked });
      failedStage ??= outcome.blocked;
      continue;
    }
    const { diagnostics, lines, notes = [] } = outcome.ran;
    records.push({
      name: stage.name,
      ran: { ms: Math.round(performance.now() - started), diagnostics, lines, notes },
    });
    if (diagnostics.some((entry) => entry.severity === "error")) {
      failedStage ??= stage.name;
    }
  }

  const argv = rerunArgv({ ...options, changed: input.changed });
  const report = buildReport({
    version: cliVersion,
    records,
    state,
    strict: options.strict === true,
    argv,
    groups: options.groups ?? [],
    modules: options.modules ?? [],
  });
  return { report, text: formatVerifyText(report, records, state) };
}

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

export function registerVerifyCommand(program: Command): Command {
  return program
    .command("verify")
    .description("Verify the project in stages (parse, resolve, bind) without running anything: is this right yet?")
    .argument("[paths...]", "Feature files, folders or glob patterns to verify (default: the whole project)")
    .option("--json", `Print JSON (schema ${VERIFY_SCHEMA})`)
    .option("--strict", "Warnings fail too (exit code 4), and unknown config keys become errors")
    .option("--changed", "Verify only the features reached by files changed against git HEAD (and untracked files)")
    .option("--since <ref>", "Like --changed, against this git ref instead of HEAD")
    .option("--all-stages", `Run every stage even when an earlier one fails (${STAGE_NAMES.join(", ")})`)
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .option("-t, --tags <expression>", "Tag expression; only matching scenarios are verified")
    .option("-g, --group <group>", "Only verify these groups. Repeatable.", collectRepeatedString, [] as string[])
    .option("-m, --module <module>", "Only verify these modules. Repeatable.", collectRepeatedString, [] as string[])
    .action(
      async (
        paths: string[],
        flags: {
          json?: boolean;
          strict?: boolean;
          changed?: boolean;
          since?: string;
          allStages?: boolean;
          config?: string;
          environment?: string;
          tags?: string;
          group?: string[];
          module?: string[];
        }
      ) => {
        try {
          const { report, text } = await verifyProject({
            cwd: process.cwd(),
            ...(flags.config ? { configPath: flags.config } : {}),
            ...(flags.environment ? { environment: flags.environment } : {}),
            ...(flags.tags ? { tags: flags.tags } : {}),
            ...(flags.group && flags.group.length > 0 ? { groups: flags.group } : {}),
            ...(flags.module && flags.module.length > 0 ? { modules: flags.module } : {}),
            ...(paths.length > 0 ? { paths } : {}),
            ...(flags.strict ? { strict: true } : {}),
            ...(flags.changed ? { changed: true } : {}),
            ...(flags.since ? { since: flags.since } : {}),
            ...(flags.allStages ? { allStages: true } : {}),
            ...(flags.json ? { json: true } : {}),
          });
          if (flags.json) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(report, null, 2));
          } else {
            process.stdout.write(text);
          }
          process.exitCode = report.exitCode;
        } catch (error) {
          // eslint-disable-next-line no-console -- CLI error reporting
          console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
          process.exitCode = 1;
        }
      }
    );
}
