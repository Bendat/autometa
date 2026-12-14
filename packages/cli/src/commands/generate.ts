import { existsSync, readFileSync } from "node:fs";
import { dirname, join as joinPath, resolve as resolvePath } from "node:path";

import type { Command } from "commander";
import { DiagnosticError } from "@autometa/errors";
import { formatDiagnostic, loadProject } from "@autometa/project";

import { reportCommandError } from "../utils/report-command-error";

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

/** What generated code imports `createSpec` and `schemaFor` from when the project has no `@autometa/autometa`. */
const STANDALONE_IMPORT = "@autometa/openapi";
/** What it imports from when the project has `@autometa/autometa`, which every project of the umbrella package can resolve. */
const UMBRELLA_IMPORT = "@autometa/autometa/openapi";

/**
 * The package generated code imports from: `@autometa/autometa/openapi` when `@autometa/autometa` is installed for the project
 * (found by walking up from the project root, as Node does, and with an `./openapi` export), else `@autometa/openapi`, because
 * `@autometa/cli` also supports a project that installs it with `@autometa/openapi` and not the umbrella. The folders are
 * read, not resolved with `require.resolve`: that would also find a package a package manager hoisted somewhere the project
 * cannot import from (`NODE_PATH` under a pnpm shim), and that is the one answer this must not give.
 */
export const resolveRuntimeImport = (root: string): string => {
  for (let dir = resolvePath(root); ; dir = dirname(dir)) {
    const manifest = joinPath(dir, "node_modules", "@autometa", "autometa", "package.json");
    if (existsSync(manifest)) {
      try {
        const { exports } = JSON.parse(readFileSync(manifest, "utf8")) as { exports?: Record<string, unknown> };
        return exports && typeof exports === "object" && "./openapi" in exports ? UMBRELLA_IMPORT : STANDALONE_IMPORT;
      } catch {
        return STANDALONE_IMPORT;
      }
    }
    if (dirname(dir) === dir) return STANDALONE_IMPORT;
  }
};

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
      throw new DiagnosticError(AM4412, "@autometa/openapi is not installed. Add it to the project: pnpm add -D @autometa/openapi", {
        exitCode: 2,
      });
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
    // `--check` makes the same choice, so it compares with what the command would write now.
    runtimeImport: resolveRuntimeImport(loaded.root),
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
        reportCommandError(error);
      }
    });
  return generate;
}
