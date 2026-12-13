import type { ExecutorConfig } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";

import { resolveTimeout } from "./timeouts";

/**
 * Environment variable that sets how many times a scenario that fails is run again, overriding `test.retries`.
 * `autometa run --retries <n>` sets it for a native runner, so every worker sees the same number; a host started
 * directly reads it too.
 */
export const RETRIES_ENV_VAR = "AUTOMETA_RETRIES";

/**
 * Environment variable that sets how many times each scenario is run in one run, overriding `test.repeat`.
 * `autometa run --repeat <n>` sets it for a native runner, so every worker sees the same number; a host started
 * directly reads it too.
 */
export const REPEAT_ENV_VAR = "AUTOMETA_REPEAT";

/**
 * The code of retries or repetitions that cannot be used: no `test.timeout` to bound each attempt, or a value that is
 * not a whole number.
 */
export const RETRIES_ERROR_CODE = "AM1022";

/** Where a retry count came from, so the error that refuses it can name the setting to change. */
export type RetriesSource = "test.retries" | typeof RETRIES_ENV_VAR | "--retries";

/** Where a repeat count came from, so the error that refuses it can name the setting to change. */
export type RepeatSource = "test.repeat" | typeof REPEAT_ENV_VAR | "--repeat";

export interface ResolvedRepeat {
  /** How many times each scenario is run. `1`: once, as it always was. */
  readonly repeat: number;
  readonly source: RepeatSource;
}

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

const parseRepeat = (text: string, source: RepeatSource): number => {
  const trimmed = text.trim();
  const count = /^\d+$/u.test(trimmed) ? Number(trimmed) : 0;
  if (count < 1) {
    throw new DiagnosticError(
      RETRIES_ERROR_CODE,
      `${source} must be a whole number of repetitions, 1 or more (it is ${JSON.stringify(text)}).`,
      { exitCode: 2 }
    );
  }
  return count;
};

/**
 * How many times each scenario is run: `AUTOMETA_REPEAT` when it is set (`autometa run --repeat` sets it), else
 * `test.repeat`, else 1.
 *
 * @throws DiagnosticError `AM1022` (exit code 2) for an `AUTOMETA_REPEAT` that is not a whole number of 1 or more.
 */
export function resolveRepeat(
  config: ExecutorConfig,
  env: Record<string, string | undefined> | undefined = globalThis.process?.env
): ResolvedRepeat {
  const fromEnv = env?.[REPEAT_ENV_VAR];
  if (fromEnv !== undefined && fromEnv.trim().length > 0) {
    return { repeat: parseRepeat(fromEnv, REPEAT_ENV_VAR), source: REPEAT_ENV_VAR };
  }
  return { repeat: config.test?.repeat ?? 1, source: "test.repeat" };
}

/**
 * Refuses a repeat above 1 that has no `test.timeout` to bound each attempt (D-131 item 9): the same reason as for
 * retries, since the host's test gets the scenario's timeout for every attempt of every repetition.
 *
 * @throws DiagnosticError `AM1022` (exit code 2).
 */
export function assertRepeatHasTimeout(config: ExecutorConfig, { repeat, source }: ResolvedRepeat): void {
  if (repeat <= 1 || resolveTimeout(undefined, config).milliseconds !== undefined) {
    return;
  }
  throw new DiagnosticError(
    RETRIES_ERROR_CODE,
    `${source} is ${repeat} but no test.timeout is set. Each attempt of each repetition is bounded by the ` +
      `scenario's timeout, so repeating needs one: set test.timeout in the config (for example test: { timeout: "30s" }).`,
    { exitCode: 2 }
  );
}
