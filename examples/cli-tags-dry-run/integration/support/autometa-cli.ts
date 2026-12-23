import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The example project the CLI runs against (this package). */
export const EXAMPLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const BIN_DIR = join(EXAMPLE_ROOT, "node_modules", ".bin");
const isWindows = process.platform === "win32";

/**
 * Variables the feature under test reads. They are removed from the inherited environment so
 * each test states exactly which ones apply, the way a user would on the command line.
 */
const CONTROLLED_ENV = [
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_CONFIG",
] as const;

export interface CliRun {
  readonly command: string;
  readonly exitCode: number;
  /** stdout and stderr combined, without ANSI colour codes. */
  readonly output: string;
  /** Every journal line written by step handlers and hooks, in order. */
  readonly journal: readonly string[];
  /** Names of the scenarios whose BeforeScenario hook ran, sorted. */
  readonly scenarios: readonly string[];
}

export interface CliOptions {
  /** Environment variables set for this invocation only (for example AUTOMETA_TAGS). */
  readonly env?: Record<string, string>;
  /** Working folder for this invocation, relative to the example project. Defaults to the example root. */
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) {
    // Do not let the outer Vitest process (running this file) leak into the spawned runner.
    if (name.startsWith("VITEST") || name === "TEST" || name === "NODE_ENV") {
      delete env[name];
    }
  }
  // The CLI cache must stay inside the project (default: node_modules/.cache/autometa) so the
  // compiled step bundle can resolve the project's dependencies.
  delete env.AUTOMETA_CACHE_DIR;
  for (const name of CONTROLLED_ENV) {
    delete env[name];
  }
  return env;
}

function spawnAndCollect(
  command: string,
  executable: string,
  args: readonly string[],
  options: CliOptions & { readonly shell?: boolean }
): Promise<CliRun> {
  const journalFile = join(mkdtempSync(join(tmpdir(), "autometa-playbook-")), "journal.log");
  const env: NodeJS.ProcessEnv = {
    ...baseEnv(),
    PLAYBOOK_JOURNAL: journalFile,
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    ...options.env,
  };

  return new Promise((resolvePromise, reject) => {
    const child = spawn(executable, [...args], {
      cwd: options.cwd ? resolve(EXAMPLE_ROOT, options.cwd) : EXAMPLE_ROOT,
      env,
      shell: options.shell ?? false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });

    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Timed out: ${command}\n${stripAnsi(output)}`));
    }, options.timeoutMs ?? 120_000);

    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      const journal = existsSync(journalFile)
        ? readFileSync(journalFile, "utf8").split("\n").filter((line) => line.length > 0)
        : [];
      const scenarios = journal
        .filter((line) => line.startsWith("scenario:"))
        .map((line) => line.slice("scenario:".length))
        .sort();
      resolvePromise({
        command,
        exitCode: code ?? 1,
        output: stripAnsi(output),
        journal,
        scenarios,
      });
    });
  });
}

function describeCommand(env: Record<string, string> | undefined, words: readonly string[]): string {
  const prefix = Object.entries(env ?? {})
    .map(([name, value]) => `${name}=${JSON.stringify(value)}`)
    .join(" ");
  const quoted = words.map((word) => (/[\s()]/.test(word) ? JSON.stringify(word) : word));
  return [prefix, ...quoted].filter((part) => part.length > 0).join(" ");
}

/**
 * Absolute path of the built `autometa` bin script, read from the `bin` field of the installed
 * @autometa/cli package. pnpm only links node_modules/.bin/autometa when the bin file exists at
 * install time (CI installs before building), so the script is run with node directly; this is
 * exactly what the .bin shim does.
 */
function autometaBin(): string {
  const packageDir = join(EXAMPLE_ROOT, "node_modules", "@autometa", "cli");
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
    bin?: Record<string, string>;
  };
  const relativeBin = manifest.bin?.autometa;
  if (!relativeBin) {
    throw new Error("@autometa/cli does not declare an 'autometa' bin");
  }
  const bin = join(packageDir, relativeBin);
  if (!existsSync(bin)) {
    throw new Error(`${bin} does not exist. Build the CLI first: pnpm turbo run build --filter=@autometa/cli`);
  }
  return bin;
}

/**
 * Runs the real, built `autometa` CLI (as `pnpm autometa <args>` would) with the example
 * project as the working directory.
 */
export function autometa(args: readonly string[], options: CliOptions = {}): Promise<CliRun> {
  return spawnAndCollect(
    describeCommand(options.env, ["autometa", ...args]),
    process.execPath,
    [autometaBin(), ...args],
    options
  );
}

/** Runs Vitest directly (no Autometa CLI), as a user who calls `vitest run` themselves. */
export function vitestRun(args: readonly string[] = [], options: CliOptions = {}): Promise<CliRun> {
  const executable = join(BIN_DIR, isWindows ? "vitest.cmd" : "vitest");
  const fullArgs = ["run", ...args];
  return spawnAndCollect(describeCommand(options.env, ["vitest", ...fullArgs]), executable, fullArgs, {
    ...options,
    shell: isWindows,
  });
}

/** 1-based line number of the first line in a feature file that contains `text`. */
export function lineOf(featurePath: string, text: string): number {
  const lines = readFileSync(join(EXAMPLE_ROOT, featurePath), "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(text));
  if (index < 0) {
    throw new Error(`'${text}' not found in ${featurePath}`);
  }
  return index + 1;
}

/**
 * Parses the standalone runtime's closing summary line, for example
 * "Environment: default | Total: 4 | Passed: 4 | Not selected: 7 | Duration: 47 ms".
 */
export function standaloneSummary(output: string): Record<string, number> {
  const line = output.split("\n").find((candidate) => candidate.includes("| Total:"));
  if (!line) {
    throw new Error(`No standalone summary line found in output:\n${output}`);
  }
  const counts: Record<string, number> = {};
  for (const match of line.matchAll(/(Total|Passed|Failed|Skipped|Pending|Not selected): (\d+)/g)) {
    counts[match[1] as string] = Number(match[2]);
  }
  return counts;
}

/** Journal lines written by step handlers or hooks (anything a dry run must never produce). */
export function executedWork(run: CliRun): readonly string[] {
  return run.journal.filter((line) => line.startsWith("step:") || line.startsWith("hook:") || line.startsWith("scenario:"));
}
