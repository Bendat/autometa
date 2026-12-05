import { createRequire } from "node:module";

import { Command } from "commander";

import { registerGenerateCommand } from "./commands/generate";
import { registerListCommand } from "./commands/list";
import { registerRunCommand } from "./commands/run";
import { registerStepsCommand } from "./commands/steps";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version?: string };

/** Exit code for a usage error the argument parser reports: an unknown option, a missing argument. */
export const USAGE_ERROR_EXIT_CODE = 2;

export async function createCliProgram(): Promise<Command> {
  const program = new Command();
  program
    .name("autometa")
    .description("Autometa command-line runner")
    .version(version ?? "0.0.0")
    // Throw instead of calling process.exit, so bin.ts can map a usage error to exit code 2.
    .exitOverride();

  registerRunCommand(program);
  registerListCommand(program);
  registerStepsCommand(program);
  registerGenerateCommand(program);

  return program;
}

export { runFeatures, StepLoadError, LOAD_ERROR_EXIT_CODE } from "./commands/run";
export { listProject, type ListOptions } from "./commands/list";
export {
  generateOpenapi,
  type GenerateOpenapiOptions,
  type GenerateOpenapiOutcome,
} from "./commands/generate";
export { stepsProject, type StepsOptions } from "./commands/steps";
export {
  STEPS_SCHEMA,
  buildStepsReport,
  exitCodeFor,
  formatStepsText,
  type DefinitionRef,
  type ReportWarning,
  type StepFinding,
  type StepsReport,
} from "./steps/report";
export { LISTING_SCHEMA, buildListing, buildMatrix, type Listing, type GithubMatrix } from "./listing/listing";
