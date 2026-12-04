import { Command, CommanderError, Option } from "commander";
import { EXIT, formatJson, formatText } from "./report";
import { NoFilesError, runCodemod } from "./runner";
import { findRule, rules } from "./rules";
import type { ReportFormat, Rule } from "./types";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
}

interface V0ToV1Options {
  dryRun?: boolean;
  only?: string[];
  listRules?: boolean;
  report: ReportFormat;
  tsconfig?: string;
  strict?: boolean;
}

class UsageError extends Error {}

function listRules(): string {
  const width = Math.max(...rules.map((rule) => rule.name.length));
  return (
    rules
      .map(
        (rule) =>
          `${rule.name.padEnd(width)}  ${rule.since.padEnd(5)}  ${rule.description}`
      )
      .join("\n") + "\n"
  );
}

function selectRules(only: string[] | undefined): readonly Rule[] {
  if (!only || only.length === 0) return rules;
  const selected: Rule[] = [];
  for (const name of only) {
    const rule = findRule(name);
    if (!rule) {
      throw new UsageError(
        `Unknown rule "${name}". Run with --list-rules to see the available rules.`
      );
    }
    selected.push(rule);
  }
  return selected;
}

/**
 * Parses `argv` (without the node and script entries) and runs the command.
 * Returns the exit code instead of exiting, so tests can call it directly.
 */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  let exitCode: number = EXIT.ok;
  const program = new Command();
  program
    .name("autometa-codemod")
    .description("Migrate Autometa suites between major versions")
    .exitOverride()
    .configureOutput({
      writeOut: (text) => io.stdout(text),
      writeErr: (text) => io.stderr(text),
    });

  program
    .command("v0-to-v1")
    .description("Migrate a v0 suite to the redesigned v1 API")
    .argument("[globs...]", "files to migrate, for example \"src/**/*.ts\"")
    .option("--dry-run", "print a unified diff and leave files untouched")
    .option(
      "--only <rules>",
      "run only these rules (comma-separated, see --list-rules)",
      (value: string, previous: string[] = []) => [
        ...previous,
        ...value.split(",").map((name) => name.trim()).filter(Boolean),
      ]
    )
    .option("--list-rules", "list the available rules and exit")
    .addOption(
      new Option("--report <format>", "leftovers report format")
        .choices(["text", "json"])
        .default("text")
    )
    .option("--tsconfig <path>", "load compiler options from this tsconfig")
    .option(
      "--strict",
      `exit with ${EXIT.leftovers} when leftovers are found (default: exit 0)`
    )
    .action((globs: string[], options: V0ToV1Options) => {
      if (options.listRules) {
        io.stdout(listRules());
        return;
      }
      if (globs.length === 0) {
        throw new UsageError("Pass at least one glob, for example \"src/**/*.ts\".");
      }
      const selected = selectRules(options.only);
      const dryRun = options.dryRun === true;
      const result = runCodemod({
        globs,
        cwd: io.cwd,
        rules: selected,
        ...(options.tsconfig ? { tsConfigFilePath: options.tsconfig } : {}),
        dryRun,
      });
      if (options.report === "json") {
        io.stdout(formatJson(result, dryRun));
      } else {
        if (dryRun && result.diff) io.stdout(result.diff + "\n");
        io.stdout(formatText(result, dryRun));
      }
      if (options.strict && result.leftovers.length > 0) {
        exitCode = EXIT.leftovers;
      }
    });

  try {
    await program.parseAsync([...argv], { from: "user" });
  } catch (error) {
    if (error instanceof CommanderError) {
      // Help and version are successes; every other commander error is usage.
      return error.exitCode === 0 ? EXIT.ok : EXIT.usage;
    }
    if (error instanceof UsageError || error instanceof NoFilesError) {
      io.stderr(`error: ${error.message}\n`);
      return EXIT.usage;
    }
    io.stderr(`error: ${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.load;
  }
  return exitCode;
}
