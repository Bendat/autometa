import type { ExecutorConfig } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";

import { resolveTimeout } from "./timeouts";

/**
 * Environment variable that sets how many times a scenario that fails is run again, overriding `test.retries`.
 * `autometa run --retries <n>` sets it for a native runner, so every worker sees the same number; a host started
 * directly reads it too.
 */
export const RETRIES_ENV_VAR = "AUTOMETA_RETRIES";

/** The code of retries that cannot be used: no `test.timeout` to bound each attempt, or a value that is not a whole number. */
export const RETRIES_ERROR_CODE = "AM1022";

/** Where a retry count came from, so the error that refuses it can name the setting to change. */
export type RetriesSource = "test.retries" | typeof RETRIES_ENV_VAR | "--retries";

export interface ResolvedRetries {
  /** How many more attempts a failed scenario gets. `0`: none. */
  readonly retries: number;
  readonly source: RetriesSource;
}

const parseRetries = (text: string, source: RetriesSource): number => {
  const trimmed = text.trim();
  if (!/^\d+$/u.test(trimmed)) {
    throw new DiagnosticError(
      RETRIES_ERROR_CODE,
      `${source} must be a whole number of retries, 0 or more (it is ${JSON.stringify(text)}).`,
      { exitCode: 2 }
    );
  }
  return Number(trimmed);
};

/**
 * How many times a scenario that fails is run again: `AUTOMETA_RETRIES` when it is set (`autometa run --retries` sets it),
 * else `test.retries`, else 0.
 *
 * @throws DiagnosticError `AM1022` (exit code 2) for an `AUTOMETA_RETRIES` that is not a whole number.
 */
export function resolveRetries(
  config: ExecutorConfig,
  env: Record<string, string | undefined> | undefined = globalThis.process?.env
): ResolvedRetries {
  const fromEnv = env?.[RETRIES_ENV_VAR];
  if (fromEnv !== undefined && fromEnv.trim().length > 0) {
    return { retries: parseRetries(fromEnv, RETRIES_ENV_VAR), source: RETRIES_ENV_VAR };
  }
  return { retries: config.test?.retries ?? 0, source: "test.retries" };
}

/**
 * Refuses retries that have no `test.timeout` to bound each attempt (D-127 item 7). Without it a host's own default
 * (5 seconds on Vitest and Jest) would cut the loop short with an error that names neither.
 *
 * @throws DiagnosticError `AM1022` (exit code 2).
 */
export function assertRetriesHaveTimeout(config: ExecutorConfig, { retries, source }: ResolvedRetries): void {
  if (retries <= 0 || resolveTimeout(undefined, config).milliseconds !== undefined) {
    return;
  }
  throw new DiagnosticError(
    RETRIES_ERROR_CODE,
    `${source} is ${retries} but no test.timeout is set. Each attempt is bounded by the scenario's timeout, ` +
      `so retries need one: set test.timeout in the config (for example test: { timeout: "30s" }).`,
    { exitCode: 2 }
  );
}
