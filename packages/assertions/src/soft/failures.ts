import { EnsureError } from "../assertion-error";

/**
 * One collected failure. Reporters can list these separately from the aggregated
 * message.
 */
export interface SoftFailure {
  /** Position within the scope (a step or an `ensure.all` block), starting at 0. */
  readonly index: number;
  /**
   * `"assertion"`: a failed matcher. `"error"`: something that is not an assertion
   * (a `TypeError` in the test code, an HTTP error, ...) that ended the block or step
   * after the earlier failures were collected.
   */
  readonly kind: "assertion" | "error";
  /** The matcher that failed, for example `"toBe"`. Absent for `kind: "error"`. */
  readonly matcher?: string;
  /** The `label` of the failed chain, when it had one. */
  readonly label?: string;
  /** The failure message, exactly as the error carried it. */
  readonly message: string;
  /** The original error: an `EnsureError`, or the unexpected error for `kind: "error"`. */
  readonly error: unknown;
}

export type PendingSoftFailure = Omit<SoftFailure, "index">;

export function toPendingFailure(error: unknown): PendingSoftFailure {
  if (error instanceof EnsureError) {
    return {
      kind: "assertion",
      matcher: error.matcher,
      ...(error.label !== undefined ? { label: error.label } : {}),
      message: error.message,
      error,
    };
  }
  const named = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return { kind: "error", message: named, error };
}

/**
 * What a thrown error contributes to a failure list: an aggregated error (from a nested block)
 * contributes its own failures, anything else is one failure.
 */
export function pendingFailuresOf(error: unknown): PendingSoftFailure[] {
  if (error instanceof EnsureAggregateError) {
    return error.failures.map(({ index: _index, ...failure }) => failure);
  }
  return [toPendingFailure(error)];
}

/**
 * Thrown at the end of `ensure.all(...)`, or at the end of a step that collected soft
 * failures. `failures` lists every collected failure in the order it happened.
 */
export class EnsureAggregateError extends Error {
  /** Every collected failure, in the order it happened. */
  public readonly failures: readonly SoftFailure[];

  constructor(failures: readonly SoftFailure[], options: { readonly cause?: unknown } = {}) {
    super(formatAggregateMessage(failures));
    this.name = "EnsureAggregateError";
    this.failures = failures;
    if ("cause" in options) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `${prefix}${line}` : line))
    .join("\n");
}

function formatAggregateMessage(failures: readonly SoftFailure[]): string {
  const count = failures.length;
  const header = `${count} ${count === 1 ? "assertion" : "assertions"} failed`;
  const entries = failures.map((failure) => {
    const number = `${failure.index + 1}) `;
    const heading =
      failure.kind === "assertion"
        ? `${failure.matcher ?? "assertion"}${failure.label ? ` [${failure.label}]` : ""}`
        : "unexpected error";
    return `${number}${heading}\n${indent(failure.message, " ".repeat(number.length))}`;
  });
  return [header, ...entries].join("\n\n");
}
