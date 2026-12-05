import { resolve as resolvePath } from "node:path";

import type { Command } from "commander";
import { ProjectError, formatDiagnostic, loadProject } from "@autometa/project";

import { loadOpenapiRunner } from "./generate";

export interface CoverageOpenapiOptions {
  readonly cwd?: string;
  /** `-c`: an explicit config file, relative to `cwd`. */
  readonly configPath?: string;
  /** `-e`: the profile. */
  readonly environment?: string;
  /** `--messages`: run streams (`run.ndjson`), relative to `cwd`. Their exchanges are merged. */
  readonly messages: readonly string[];
  /** `--spec`: the spec names to measure. Default: every spec in `openapi.specs`. */
  readonly specs?: readonly string[];
  /** `--out`: the folder for `<spec>.coverage.json` and `<spec>.coverage.md`, relative to `cwd`. Default `reports`. */
  readonly out?: string;
  /** `--threshold operations=80`. */
  readonly thresholds?: readonly string[];
  /** `--fail-on undocumented-operation`. */
  readonly failOn?: readonly string[];
  readonly env?: NodeJS.ProcessEnv;
}

export interface CoverageOpenapiOutcome {
  /** 0, or 8 when a report gate failed. */
  readonly exitCode: number;
  /** What the command prints on stdout. */
  readonly stdout: readonly string[];
  /** Config warnings and warnings from loading the specs, for stderr. */
  readonly stderr: readonly string[];
}

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * Measures the configured OpenAPI specs against the HTTP exchanges recorded in one or more run
 * streams, and writes `<spec>.coverage.json` and `<spec>.coverage.md`. A failed gate is exit code 8;
 * a spec that cannot be loaded, a stream that cannot be read, or an option that cannot be used
 * throws with exit code 2.
 */
export async function coverageOpenapi(options: CoverageOpenapiOptions): Promise<CoverageOpenapiOutcome> {
  const cwd = resolvePath(options.cwd ?? process.cwd());
  const loaded = await loadProject({
    cwd,
    ...(nonEmpty(options.configPath) ? { config: options.configPath } : {}),
    ...(nonEmpty(options.environment) ? { profile: options.environment } : {}),
    env: options.env ?? process.env,
    definitions: false,
    fingerprints: false,
    features: false,
  });

  const { runCoverageOpenapi, formatCoverageDiagnostics } = await loadOpenapiRunner();
  const result = await runCoverageOpenapi({
    root: loaded.root,
    cwd,
    specs: loaded.resolved.openapi?.specs ?? {},
    ...(options.specs && options.specs.length > 0 ? { only: options.specs } : {}),
    messages: options.messages,
    ...(options.out ? { out: options.out } : {}),
    ...(options.thresholds ? { thresholds: options.thresholds } : {}),
    ...(options.failOn ? { failOn: options.failOn } : {}),
  });
  const configWarnings = (loaded.input.diagnostics ?? [])
    .filter((entry) => entry.severity === "warning")
    .map((entry) => formatDiagnostic(entry));
  return {
    exitCode: result.exitCode,
    stdout: result.lines,
    stderr: [...configWarnings, ...formatCoverageDiagnostics(result, loaded.root)],
  };
}

export function registerCoverageCommand(program: Command): Command {
  const coverage = program.command("coverage").description("Measure what a run covered");
  coverage
    .command("openapi")
    .description("Measure the OpenAPI specs in the config against the HTTP exchanges recorded in run streams")
    .requiredOption("--messages <files...>", "Run stream(s) written with `autometa run --format messages:<file>`; several are merged")
    .option("--spec <names...>", "Only these specs, by their name in `openapi.specs`")
    .option("--out <dir>", "Folder for <spec>.coverage.json and <spec>.coverage.md", "reports")
    .option("--threshold <measure=percent...>", "Fail with exit code 8 below this percent, for example operations=80 statuses=50")
    .option("--fail-on <finding...>", "Fail with exit code 8 on a finding: undocumented-operation, undeclared-status, ambiguous-match")
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .action(
      async (flags: {
        messages: string[];
        spec?: string[];
        out?: string;
        threshold?: string[];
        failOn?: string[];
        config?: string;
        environment?: string;
      }) => {
        try {
          const outcome = await coverageOpenapi({
            cwd: process.cwd(),
            messages: flags.messages,
            ...(flags.spec ? { specs: flags.spec } : {}),
            ...(flags.out ? { out: flags.out } : {}),
            ...(flags.threshold ? { thresholds: flags.threshold } : {}),
            ...(flags.failOn ? { failOn: flags.failOn } : {}),
            ...(flags.config ? { configPath: flags.config } : {}),
            ...(flags.environment ? { environment: flags.environment } : {}),
          });
          for (const line of outcome.stderr) {
            // eslint-disable-next-line no-console -- CLI diagnostics, on stderr so stdout stays parseable
            console.error(line);
          }
          for (const line of outcome.stdout) {
            // eslint-disable-next-line no-console -- the command's output
            console.log(line);
          }
          process.exitCode = outcome.exitCode;
        } catch (error) {
          if (ProjectError.isProjectError(error)) {
            // eslint-disable-next-line no-console -- CLI error reporting
            console.error(error.message);
            process.exitCode = error.exitCode;
            return;
          }
          const code = (error as { exitCode?: unknown } | undefined)?.exitCode;
          if (error instanceof Error && typeof code === "number" && Number.isInteger(code)) {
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
  return coverage;
}
