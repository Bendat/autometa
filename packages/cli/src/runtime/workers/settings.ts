import { availableParallelism } from "node:os";

import type { ExecutorConfig } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";

/** The environment variable that sets how many worker processes run feature files, overriding `test.workers`. */
export const WORKERS_ENV_VAR = "AUTOMETA_WORKERS";

/** The code of a worker count that cannot be used (D-145 item 6). */
export const WORKERS_ERROR_CODE = "AM1024";

/** Where a worker count came from, so the error that refuses it can name the setting to change. */
export type WorkersSource = "test.workers" | typeof WORKERS_ENV_VAR | "--workers";

export interface ResolvedWorkers {
  /** How many worker processes the run may use. `1` runs in the command's own process, as it always has. */
  readonly workers: number;
  readonly source: WorkersSource;
}

/** The value of `--workers`: a whole number of 1 or more, or `auto`. A usage error (exit code 2) otherwise. */
export type WorkersSetting = number | "auto";

const INVALID = 'it must be a whole number of workers, 1 or more, or "auto".';

/** How many workers `auto` stands for: half the processors Node reports, rounded down, and at least 1. */
export const autoWorkers = (processors: number = availableParallelism()): number => Math.max(1, Math.floor(processors / 2));

/**
 * The value of `--workers`, as the argument parser reads it.
 *
 * @throws Error with the text the argument parser prints as a usage error.
 */
export function parseWorkersFlag(value: string): WorkersSetting {
  const text = value.trim();
  if (text === "auto") {
    return "auto";
  }
  const count = /^\d+$/u.test(text) ? Number(text) : 0;
  if (count < 1) {
    throw new Error(INVALID);
  }
  return count;
}

const workersOf = (setting: WorkersSetting, processors: number): number =>
  setting === "auto" ? autoWorkers(processors) : setting;

/**
 * How many worker processes the run may use: `--workers`, else `AUTOMETA_WORKERS`, else `test.workers`, else 1
 * (D-145). `auto` is half the processors.
 *
 * @throws DiagnosticError `AM1024` (exit code 2) for an `AUTOMETA_WORKERS` that is not a whole number of 1 or more, or `auto`.
 */
export function resolveWorkers(
  config: ExecutorConfig,
  flag: WorkersSetting | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
  processors: number = availableParallelism()
): ResolvedWorkers {
  if (flag !== undefined) {
    return { workers: workersOf(flag, processors), source: "--workers" };
  }
  const fromEnv = env[WORKERS_ENV_VAR];
  if (fromEnv !== undefined && fromEnv.trim().length > 0) {
    try {
      return { workers: workersOf(parseWorkersFlag(fromEnv), processors), source: WORKERS_ENV_VAR };
    } catch {
      throw new DiagnosticError(
        WORKERS_ERROR_CODE,
        `${WORKERS_ENV_VAR} must be a whole number of workers, 1 or more, or "auto" (it is ${JSON.stringify(fromEnv)}).`,
        { exitCode: 2 }
      );
    }
  }
  return { workers: workersOf(config.test?.workers ?? 1, processors), source: "test.workers" };
}
