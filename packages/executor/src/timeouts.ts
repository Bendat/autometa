import type { ExecutorConfig, TimeoutSetting } from "@autometa/config";
import type { TimeoutSpec, TimeoutUnit } from "@autometa/scopes";

const UNIT_TO_MILLISECONDS: Record<TimeoutUnit, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

// Same grammar as `toMilliseconds` in `@autometa/assertions` (`'500ms'`, `'30s'`, `'2m'`,
// `'1.5h'`). Duplicated rather than imported: the executor does not depend on assertions, and
// the two packages share no lower-level package that parses durations. Keep them in step.
const DURATION_PATTERN = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)\s*$/;

/** Raised for a timeout string that is not a duration, such as `'30sec'`. */
export class InvalidDurationError extends TypeError {
  readonly code = "AUTOMETA_INVALID_DURATION";

  constructor(text: string, owner?: string) {
    super(
      `Timeout "${text}"${owner ? ` of ${owner}` : ""} is not a duration: use a number of ` +
        `milliseconds or a string such as '500ms', '30s', '2m' or '1h'`
    );
    this.name = "InvalidDurationError";
  }
}

/**
 * Parses a duration string such as `'30s'` to milliseconds. Throws an
 * {@link InvalidDurationError} (naming `owner`, when given) otherwise.
 */
export const parseDurationString = (text: string, owner?: string): number => {
  const match = DURATION_PATTERN.exec(text);
  if (!match) {
    throw new InvalidDurationError(text, owner);
  }
  return Number(match[1]) * UNIT_TO_MILLISECONDS[match[2] as TimeoutUnit];
};

type TimeoutInput = TimeoutSpec | TimeoutSetting | undefined;

export type TimeoutSource = "scenario" | "hook" | "config" | "default";

export interface TimeoutResolution {
  milliseconds: number | undefined;
  source: TimeoutSource;
}

const normalizeSpec = (spec: TimeoutInput, owner?: string): number | undefined => {
  if (spec === undefined || spec === null) {
    return undefined;
  }

  if (typeof spec === "number") {
    return spec <= 0 ? undefined : spec;
  }

  if (typeof spec === "string") {
    const milliseconds = parseDurationString(spec, owner);
    return milliseconds <= 0 ? undefined : milliseconds;
  }

  if (Array.isArray(spec)) {
    const [value, unit] = spec;
    if (typeof value !== "number" || value <= 0) {
      return undefined;
    }
    const multiplier = UNIT_TO_MILLISECONDS[unit as TimeoutUnit] ?? 1;
    return value * multiplier;
  }

  if (typeof spec !== "object") {
    return undefined;
  }

  const value = "duration" in spec ? spec.duration : (spec as { value?: number }).value;
  if (typeof value !== "number" || value <= 0) {
    return undefined;
  }
  const unit = "duration" in spec ? spec.unit : (spec as { unit?: TimeoutUnit }).unit;
  if (!unit) {
    return value;
  }
  const multiplier = UNIT_TO_MILLISECONDS[unit as TimeoutUnit] ?? 1;
  return value * multiplier;
};

export const resolveTimeout = (
  explicit: TimeoutSpec | undefined,
  config: ExecutorConfig,
  explicitSource: TimeoutSource = "scenario"
): TimeoutResolution => {
  const explicitMs = normalizeSpec(explicit, `the ${explicitSource}`);
  if (explicitMs !== undefined) {
    return { milliseconds: explicitMs, source: explicitSource };
  }

  const configMs = normalizeSpec(config.test?.timeout as TimeoutSetting | undefined, "config `test.timeout`");
  if (configMs !== undefined) {
    return { milliseconds: configMs, source: "config" };
  }

  return { milliseconds: undefined, source: "default" };
};

export const chooseTimeout = (
  primary: TimeoutSpec | undefined,
  secondary: TimeoutSpec | undefined,
  config: ExecutorConfig
): TimeoutResolution => {
  const secondaryResolution = resolveTimeout(secondary, config, "hook");
  if (secondaryResolution.milliseconds !== undefined) {
    return secondaryResolution;
  }

  return resolveTimeout(primary, config, "scenario");
};

/**
 * Converts an explicit timeout spec to milliseconds. Returns `undefined` when
 * no (or a non-positive) timeout is configured.
 */
export const timeoutToMilliseconds = (
  spec: TimeoutSpec | undefined,
  owner?: string
): number | undefined => normalizeSpec(spec, owner);

/**
 * Whether work started at `startedAt` (a `performance.now()` reading) finished past `milliseconds`. The timer that
 * enforces a limit cannot see this on its own: a handler that never awaits settles in a microtask, which runs before the
 * timer's macrotask, so the race is already won. The clock is read again when the work settles, and work that finished
 * over its limit has timed out, whatever it returned or threw.
 */
export const finishedOverLimit = (startedAt: number, milliseconds: number): boolean =>
  performance.now() - startedAt > milliseconds;

export type TimeoutSubject = "hook" | "step";

/** Raised when a hook or step handler exceeds its configured timeout. */
export class ExecutionTimeoutError extends Error {
  readonly subject: TimeoutSubject;
  readonly label: string;
  readonly timeoutMs: number;

  /**
   * `phrase` replaces the words in front of `timed out`, for a hook the suite tree runs itself and names in the author's
   * own words: `Before hook "warm cache" (file:line)`, and not `Hook beforeScenario "warm cache" (file:line)`.
   */
  constructor(subject: TimeoutSubject, label: string, timeoutMs: number, phrase?: string) {
    super(`${phrase ?? `${subject === "hook" ? "Hook" : "Step"} ${label}`} timed out after ${timeoutMs}ms`);
    this.name = "ExecutionTimeoutError";
    this.subject = subject;
    this.label = label;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Runs `fn`, rejecting with an {@link ExecutionTimeoutError} if it does not
 * settle within `timeoutMs`. Without a timeout the function is simply awaited.
 * The handler itself cannot be cancelled; only its result is abandoned.
 */
export async function withTimeout<T>(
  subject: TimeoutSubject,
  label: string,
  timeoutMs: number | undefined,
  fn: () => T | Promise<T>
): Promise<T> {
  if (timeoutMs === undefined) {
    return await fn();
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ExecutionTimeoutError(subject, label, timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(fn), timeout]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
