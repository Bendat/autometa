import type { Command } from "commander";

import { checkEnv } from "../env/check";
import { ENV_CHECK_SCHEMA } from "../env/report";
import { reportCommandError } from "../utils/report-command-error";

function collectRepeatedString(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/**
 * `autometa env`: the commands that look at the environment a project runs in. `env check` is the first. `autometa env`
 * alone prints its help.
 */
export function registerEnvCommand(program: Command): Command {
  const env = program
    .command("env")
    .description("Look at the environment the project runs in (see `autometa env check`)");

  env
    .command("check")
    .description("Check that this machine, in this profile, has the env the selected scenarios need, without running anything")
    .argument("[paths...]", "Feature files, folders or glob patterns to check (default: the whole project)")
    .option("--json", `Print JSON (schema ${ENV_CHECK_SCHEMA})`)
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment (the profile whose .env files are read)")
    .option("-t, --tags <expression>", "Tag expression; only nodes with a matching scenario are checked")
    .option("-g, --group <group>", "Only check these groups. Repeatable.", collectRepeatedString, [] as string[])
    .option("-m, --module <module>", "Only check these modules. Repeatable.", collectRepeatedString, [] as string[])
    .action(
      async (
        paths: string[],
        flags: {
          json?: boolean;
          config?: string;
          environment?: string;
          tags?: string;
          group?: string[];
          module?: string[];
        }
      ) => {
        try {
          const { report, text } = await checkEnv({
            cwd: process.cwd(),
            ...(flags.config ? { configPath: flags.config } : {}),
            ...(flags.environment ? { environment: flags.environment } : {}),
            ...(flags.tags ? { tags: flags.tags } : {}),
            ...(flags.group && flags.group.length > 0 ? { groups: flags.group } : {}),
            ...(flags.module && flags.module.length > 0 ? { modules: flags.module } : {}),
            ...(paths.length > 0 ? { paths } : {}),
          });
          if (flags.json) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(JSON.stringify(report, null, 2));
          } else {
            process.stdout.write(text);
          }
          process.exitCode = report.exitCode;
        } catch (error) {
          reportCommandError(error);
        }
      }
    );

  return env;
}
