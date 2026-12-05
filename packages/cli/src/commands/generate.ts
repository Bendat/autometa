import { resolve as resolvePath } from "node:path";

import type { Command } from "commander";
import { ProjectError, formatDiagnostic, loadProject } from "@autometa/project";

/** The code for "`@autometa/openapi` is not installed". */
export const AM4412 = "AM4412";

export interface GenerateOpenapiOptions {
  readonly cwd?: string;
  /** `-c`: an explicit config file, relative to `cwd`. */
  readonly configPath?: string;
  /** `-e`: the profile. */
  readonly environment?: string;
  /** The spec names to generate. Default: every spec in `openapi.specs`. */
  readonly specs?: readonly string[];
  /** `--check`: compare with the files on disk and write nothing. */
  readonly check?: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface GenerateOpenapiOutcome {
  /** 0, or 1 when `check` found generated files that differ from the spec. */
  readonly exitCode: number;
  /** What the command prints on stdout. */
  readonly stdout: readonly string[];
  /** Config warnings, warnings from loading the specs, and the drift findings of `--check`, for stderr. */
  readonly stderr: readonly string[];
}

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

type RunnerModule = typeof import("@autometa/openapi/runner");

/**
 * `@autometa/openapi` is an optional peer: a project that has no specs does not need it. A missing
 * package is AM4412 with exit code 2; any other failure to load it is passed on as it is.
 */
export const loadOpenapiRunner = async (
  importRunner: () => Promise<RunnerModule> = () => import("@autometa/openapi/runner")
): Promise<RunnerModule> => {
  try {
    return await importRunner();
  } catch (error) {
    const code = (error as { code?: unknown } | undefined)?.code;
    if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") {
      throw Object.assign(
        new Error(`${AM4412} @autometa/openapi is not installed. Add it to the project: pnpm add -D @autometa/openapi`),
        { exitCode: 2 }
      );
    }
    throw error;
  }
};

/**
 * Generates typed code from the specs in the config's `openapi.specs`, into
 * `src/generated/openapi/<name>/`; with `check`, only compares. A spec that cannot be loaded, or a
 * name that is not configured, throws with exit code 2; drift under `check` is exit code 1.
 */
export async function generateOpenapi(options: GenerateOpenapiOptions = {}): Promise<GenerateOpenapiOutcome> {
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

  const { runGenerateOpenapi, formatRunDiagnostics } = await loadOpenapiRunner();
  const result = await runGenerateOpenapi({
    root: loaded.root,
    specs: loaded.resolved.openapi?.specs ?? {},
    ...(options.specs && options.specs.length > 0 ? { only: options.specs } : {}),
    ...(options.check ? { check: true } : {}),
  });
  // Config warnings (AM1004: a key that is ignored) come first, so a setting that does nothing is not silent.
  const configWarnings = (loaded.input.diagnostics ?? [])
    .filter((entry) => entry.severity === "warning")
    .map((entry) => formatDiagnostic(entry));
  return {
    exitCode: result.exitCode,
    stdout: result.lines,
    stderr: [...configWarnings, ...formatRunDiagnostics(result, loaded.root)],
  };
}

export function registerGenerateCommand(program: Command): Command {
  const generate = program.command("generate").description("Generate code from a project's specs");
  generate
    .command("openapi")
    .description("Generate typed code from the OpenAPI specs in the config, into src/generated/openapi/<spec>/")
    .argument("[specs...]", "Only these specs, by their name in `openapi.specs`")
    .option("--check", "Write nothing; exit 1 when the generated files differ from what the specs produce")
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-e, --environment <environment>", "Select config environment")
    .action(async (specs: string[], flags: { check?: boolean; config?: string; environment?: string }) => {
      try {
        const outcome = await generateOpenapi({
          cwd: process.cwd(),
          specs,
          ...(flags.check ? { check: true } : {}),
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
    });
  return generate;
}
