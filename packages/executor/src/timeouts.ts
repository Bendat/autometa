import type { ExecutorConfig, TimeoutSetting } from "@autometa/config";
import type { TimeoutSpec, TimeoutUnit } from "@autometa/scopes";

const UNIT_TO_MILLISECONDS: Record<TimeoutUnit, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
};

type TimeoutInput = TimeoutSpec | TimeoutSetting | undefined;

export type TimeoutSource = "scenario" | "hook" | "config" | "default";

export interface TimeoutResolution {
  milliseconds: number | undefined;
  source: TimeoutSource;
}

const normalizeSpec = (spec: TimeoutInput): number | undefined => {
  if (spec === undefined || spec === null) {
    return undefined;
  }

  if (typeof spec === "number") {
    return spec <= 0 ? undefined : spec;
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
  const explicitMs = normalizeSpec(explicit);
  if (explicitMs !== undefined) {
    return { milliseconds: explicitMs, source: explicitSource };
  }

  const configMs = normalizeSpec(config.test?.timeout as TimeoutSetting | undefined);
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
export const timeoutToMilliseconds = (spec: TimeoutSpec | undefined): number | undefined =>
  normalizeSpec(spec);

export type TimeoutSubject = "hook" | "step";

/** Raised when a hook or step handler exceeds its configured timeout. */
export class ExecutionTimeoutError extends Error {
  readonly subject: TimeoutSubject;
  readonly label: string;
  readonly timeoutMs: number;

  constructor(subject: TimeoutSubject, label: string, timeoutMs: number) {
    super(`${subject === "hook" ? "Hook" : "Step"} ${label} timed out after ${timeoutMs}ms`);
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
