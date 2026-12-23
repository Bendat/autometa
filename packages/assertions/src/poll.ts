/**
 * The retry core shared by `ensure.eventually` and `HTTP.poll`: a budget (a time limit, an
 * attempt limit, or both), a wait between attempts, and nothing else. What an attempt does and
 * what a failed budget means belong to the caller.
 */

export type DurationUnit = "ms" | "s" | "m" | "h";

/**
 * A length of time: milliseconds as a number, a string such as `'500ms'`, `'30s'`, `'2m'` or
 * `'1.5h'`, or the `{ duration, unit }` form the step timeouts use.
 */
export type Duration =
  | number
  | `${number}${DurationUnit}`
  | { readonly duration: number; readonly unit: DurationUnit };

const UNIT_TO_MILLISECONDS: Record<DurationUnit, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

const DURATION_PATTERN = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)\s*$/;

/**
 * Converts a {@link Duration} to milliseconds. Throws a `TypeError` that names `what` when the value is not a
 * duration, so a misspelt `'30sec'` fails loudly instead of waiting zero time.
 *
 * @example
 * ```ts
 * import { toMilliseconds } from "@autometa/assertions";
 *
 * const budget: number = toMilliseconds("1.5s", "timeout");
 * ```
 */
export function toMilliseconds(value: Duration, what = "duration"): number {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      throw new TypeError(`${what} must be a non-negative number of milliseconds, received ${value}`);
    }
    return value;
  }
  if (typeof value === "string") {
    const match = DURATION_PATTERN.exec(value);
    if (!match) {
      throw new TypeError(
        `${what} "${value}" is not a duration: use a number of milliseconds or a string such as ` +
          `'500ms', '30s', '2m' or '1h'`
      );
    }
    return Number(match[1]) * UNIT_TO_MILLISECONDS[match[2] as DurationUnit];
  }
  if (typeof value === "object" && value !== null) {
    const { duration, unit } = value as { duration?: unknown; unit?: unknown };
    const multiplier = UNIT_TO_MILLISECONDS[unit as DurationUnit];
    if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0 && multiplier) {
      return duration * multiplier;
    }
  }
  throw new TypeError(`${what} is not a duration: ${String(value)}`);
}

/** How long to wait, and how many times to try. At least one of `timeout` and `attempts` is required. */
export interface PollBudget {
  /** Overall time budget. Once spent, the poll gives up. */
  readonly timeout?: Duration;
  /** The most attempts to make. */
  readonly attempts?: number;
  /**
   * The wait between attempts, or a function receiving the 1-based number of the attempt that
   * just ended. Defaults to one second.
   */
  readonly interval?: Duration | ((attempt: number) => Duration);
}

/** What `pollUntil` tells each attempt. */
export interface PollContext {
  /** 1-based number of this attempt. */
  readonly attempt: number;
  /** Milliseconds since polling started, read at the moment of the call. */
  elapsed(): number;
}

/** What one attempt reports: it passed (with the value to return), or it did not. */
export type PollVerdict<T> =
  | { readonly done: true; readonly value: T }
  | { readonly done: false };

/** Why a poll gave up: the time limit, the attempt limit, or its `signal`. */
export type PollStopReason = "timeout" | "attempts" | "aborted";

/** How a poll ended: the value of the attempt that passed, or why it gave up. Both count attempts and time. */
export type PollResult<T> =
  | { readonly done: true; readonly value: T; readonly attempts: number; readonly elapsedMs: number }
  | {
      readonly done: false;
      readonly reason: PollStopReason;
      readonly attempts: number;
      readonly elapsedMs: number;
    };

/** The budget of a `pollUntil` call, and how it is named and stopped. */
export interface PollOptions extends PollBudget {
  /** Names the poll in budget errors, for example `"HTTP.poll"`. Defaults to `"poll"`. */
  readonly name?: string;
  /** Builds the error thrown for an invalid budget. Defaults to a plain `Error`. */
  readonly invalid?: (message: string) => Error;
  /** Stops the poll early, and wakes it from a wait. Default: none. */
  readonly signal?: AbortSignal;
}

const DEFAULT_INTERVAL_MS = 1000;

/**
 * Runs `attempt` until it reports `done`, the budget is spent, or `signal` aborts.
 *
 * - The wait between attempts never goes past the deadline: when the time left is shorter than the interval, the poll
 *   waits for what is left and makes one last attempt right at it.
 * - An error thrown by `attempt` ends the poll and propagates. An attempt that should count as failed (a producer that
 *   threw, say) catches its own error and reports `done: false`.
 * - Running out of budget is not an error: it returns `done: false`. A missing or invalid budget throws.
 *
 * @example
 * ```ts
 * import { pollUntil } from "@autometa/assertions";
 *
 * const result = await pollUntil<string>(
 *   ({ attempt }) => (attempt > 1 ? { done: true, value: "ready" } : { done: false }),
 *   { attempts: 3, interval: "10ms" }
 * );
 * ```
 */
export async function pollUntil<T>(
  attempt: (context: PollContext) => PollVerdict<T> | Promise<PollVerdict<T>>,
  options: PollOptions
): Promise<PollResult<T>> {
  const name = options.name ?? "poll";
  const invalid = options.invalid ?? ((message: string) => new Error(message));

  const hasTimeout = options.timeout !== undefined;
  const hasAttempts = options.attempts !== undefined;
  if (!hasTimeout && !hasAttempts) {
    throw invalid(
      `${name} requires at least one of \`timeout\` or \`attempts\` so that polling cannot run forever`
    );
  }
  let timeoutMs = 0;
  if (hasTimeout) {
    try {
      timeoutMs = toMilliseconds(options.timeout as Duration, `${name} \`timeout\``);
    } catch (error) {
      throw invalid((error as Error).message);
    }
    if (!(timeoutMs > 0)) {
      throw invalid(`${name} \`timeout\` must be a positive duration`);
    }
  }
  const maxAttempts = options.attempts as number;
  if (hasAttempts && !(Number.isInteger(maxAttempts) && maxAttempts >= 1)) {
    throw invalid(`${name} \`attempts\` must be an integer of at least 1`);
  }

  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;

  for (let number = 1; ; number += 1) {
    if (options.signal?.aborted) {
      return { done: false, reason: "aborted", attempts: number - 1, elapsedMs: elapsed() };
    }

    const verdict = await attempt({ attempt: number, elapsed });
    if (verdict.done) {
      return { done: true, value: verdict.value, attempts: number, elapsedMs: elapsed() };
    }

    const elapsedMs = elapsed();
    const outOfAttempts = hasAttempts && number >= maxAttempts;
    const outOfTime = hasTimeout && elapsedMs >= timeoutMs;
    if (outOfAttempts || outOfTime) {
      return {
        done: false,
        reason: outOfTime ? "timeout" : "attempts",
        attempts: number,
        elapsedMs,
      };
    }

    let wait = intervalFor(options.interval, number, name, invalid);
    if (hasTimeout) {
      wait = Math.min(wait, timeoutMs - elapsedMs);
    }
    if (wait > 0) {
      await sleep(wait, options.signal);
    }
  }
}

function intervalFor(
  interval: PollBudget["interval"],
  attempt: number,
  name: string,
  invalid: (message: string) => Error
): number {
  const raw = typeof interval === "function" ? interval(attempt) : (interval ?? DEFAULT_INTERVAL_MS);
  let ms: number;
  try {
    ms = toMilliseconds(raw, `${name} \`interval\``);
  } catch (error) {
    // A function that returned a negative or NaN wait is treated as no wait, as before.
    if (typeof raw === "number") {
      return 0;
    }
    throw invalid((error as Error).message);
  }
  return ms > 0 ? ms : 0;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    // Held in an object: a timer that fires synchronously (a faked setTimeout) runs `finish`
    // before the handle exists.
    const wait: { timer?: ReturnType<typeof setTimeout> } = {};
    const finish = () => {
      if (wait.timer !== undefined) {
        clearTimeout(wait.timer);
      }
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    signal?.addEventListener("abort", finish, { once: true });
    wait.timer = setTimeout(finish, ms);
  });
}
