import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The example project the CLI runs against (this package). */
export const EXAMPLE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);

/** Variables a project reads from the environment. Removed from the inherited environment, so each test says which apply. */
const CONTROLLED_ENV = [
  "AUTOMETA_CONFIG",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_CACHE_DIR",
] as const;

export interface CliRun {
  readonly exitCode: number;
  /** stdout and stderr combined, without ANSI colour codes. */
  readonly output: string;
}

export interface CliOptions {
  /** Working folder for this invocation, relative to the example project. Defaults to the example root. */
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
}

function baseEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NO_COLOR: "1",
    FORCE_COLOR: "0",
  };
  for (const name of Object.keys(env)) {
    // The outer Vitest process running this file must not leak into the spawned CLI.
    if (name.startsWith("VITEST") || name === "TEST" || name === "NODE_ENV") {
      delete env[name];
    }
  }
  for (const name of CONTROLLED_ENV) {
    delete env[name];
  }
  return env;
}

/**
 * Absolute path of the built `autometa` bin script, read from the `bin` field of the installed @autometa/cli package.
 * It is run with node directly, which is what the `.bin` shim does.
 */
function autometaBin(): string {
  const packageDir = join(EXAMPLE_ROOT, "node_modules", "@autometa", "cli");
  const manifest = JSON.parse(
    readFileSync(join(packageDir, "package.json"), "utf8")
  ) as { bin?: Record<string, string> };
  const relativeBin = manifest.bin?.autometa;
  if (!relativeBin) {
    throw new Error("@autometa/cli does not declare an 'autometa' bin");
  }
  const bin = join(packageDir, relativeBin);
  if (!existsSync(bin)) {
    throw new Error(
      `${bin} does not exist. Build the CLI first: pnpm turbo run build --filter=@autometa/cli`
    );
  }
  return bin;
}

/** Runs the real, built `autometa` CLI, as `pnpm exec autometa <args>` would, in the example project (or `cwd`). */
export function autometa(
  args: readonly string[],
  options: CliOptions = {}
): Promise<CliRun> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [autometaBin(), ...args], {
      cwd: options.cwd ? resolve(EXAMPLE_ROOT, options.cwd) : EXAMPLE_ROOT,
      env: baseEnv(),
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
      reject(
        new Error(`Timed out: autometa ${args.join(" ")}\n${stripAnsi(output)}`)
      );
    }, options.timeoutMs ?? 120_000);

    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      resolvePromise({ exitCode: code ?? 1, output: stripAnsi(output) });
    });
  });
}
