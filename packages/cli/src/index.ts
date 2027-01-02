import { Command, CommanderError } from "commander";

import { registerCoverageCommand } from "./commands/coverage";
import { registerEnvCommand } from "./commands/env";
import { registerGenerateCommand } from "./commands/generate";
import { registerListCommand } from "./commands/list";
import { registerPerfCommand } from "./commands/perf";
import { registerRunCommand } from "./commands/run";
import { registerStepsCommand } from "./commands/steps";
import { registerVerifyCommand } from "./commands/verify";
import { releaseParts, releaseVersion } from "./version";

/** Exit code for a usage error the argument parser reports: an unknown option, a missing argument. */
export const USAGE_ERROR_EXIT_CODE = 2;

export async function createCliProgram(): Promise<Command> {
  return buildProgram({});
}

function buildProgram(options: { readonly ownsProcess?: boolean }): Command {
  const program = new Command();
  program
    .name("autometa")
    .description("Autometa command-line runner")
    // The release the project is on; the CLI's own version where the umbrella package is not installed.
    .version(releaseVersion(process.cwd()), "-V, --version", "output the version number; with --verbose, each part's too")
    // Throw instead of calling process.exit, so bin.ts can map a usage error to exit code 2.
    .exitOverride();

  registerRunCommand(program, options);
  registerPerfCommand(program);
  registerListCommand(program);
  registerStepsCommand(program);
  registerVerifyCommand(program);
  registerEnvCommand(program);
  registerGenerateCommand(program);
  registerCoverageCommand(program);

  return program;
}

/**
 * Runs the `autometa` command on `argv` and sets `process.exitCode`. The `autometa` bin in
 * `@autometa/cli` and the one in `@autometa/autometa` both call it, so the two cannot differ.
 */
export async function runCli(argv: readonly string[] = process.argv): Promise<void> {
  // Read before the parser: `--verbose` is not an option of the program (`run` has its own), and `--version` exits at once.
  const given = argv.slice(2);
  if (given.includes("--verbose") && given.every((arg) => ["--verbose", "--version", "-V"].includes(arg)) && given.some((arg) => arg !== "--verbose")) {
    console.log([releaseVersion(process.cwd()), ...releaseParts(process.cwd())].join("\n"));
    process.exitCode = 0;
    return;
  }
  const program = buildProgram({ ownsProcess: true });
  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      // Commander already printed the usage message. Help and version exit 0; an unknown option
      // or a missing argument is a usage error (2).
      process.exitCode = error.exitCode === 0 ? 0 : USAGE_ERROR_EXIT_CODE;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exitCode = 1;
  }
}

export { runFeatures, StepLoadError, LOAD_ERROR_EXIT_CODE } from "./commands/run";
export { listProject, type ListOptions, type ListResult } from "./commands/list";
export {
  generateOpenapi,
  type GenerateOpenapiOptions,
  type GenerateOpenapiOutcome,
} from "./commands/generate";
export {
  coverageOpenapi,
  type CoverageOpenapiOptions,
  type CoverageOpenapiOutcome,
} from "./commands/coverage";
export { stepsProject, type StepsOptions } from "./commands/steps";
export { verifyProject, type VerifyOptions, type VerifyResult } from "./commands/verify";
export { checkEnv, type EnvCheckOptions, type EnvCheckResult, type StoppedEnvCheck } from "./env/check";
export {
  ENV_CHECK_SCHEMA,
  ENV_PARTIAL_EXIT_CODE,
  ENV_UNAVAILABLE_EXIT_CODE,
  type EnvCheckCounts,
  type EnvCheckNode,
  type EnvCheckReport,
  type EnvCheckStatus,
  type EnvNodeStatus,
} from "./env/report";
export {
  STAGE_NAMES,
  VERIFY_SCHEMA,
  type StageName,
  type StageReport,
  type VerifyChanged,
  type VerifyDiagnostic,
  type VerifyReport,
  type VerifySelection,
} from "./verify/types";
export type { CommandDocumentHead, Diagnostic, DocumentSelection } from "./report/document";
export type { StepCounts } from "./steps/diagnostics";
export {
  STEPS_SCHEMA,
  buildStepsReport,
  exitCodeFor,
  formatStepsText,
  stepsDocument,
  type DefinitionRef,
  type ReportWarning,
  type StepFinding,
  type StepsCounts,
  type StepsDocument,
  type StepsReport,
} from "./steps/report";
export {
  LISTING_SCHEMA,
  buildListing,
  buildMatrix,
  listDocument,
  type GithubMatrix,
  type ListDocument,
  type Listing,
} from "./listing/listing";
