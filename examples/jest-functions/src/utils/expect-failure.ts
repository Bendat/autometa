import { EnsureError } from "@autometa/autometa/assert";

/**
 * Helpers for verifying that an `ensure(...)` assertion fails, and fails with a
 * message a reader can act on.
 *
 * They are deliberately written with plain `try`/`catch` and string checks so
 * they do not depend on the matchers whose failures they verify.
 */

// Colour codes appear when the runner detects colour support (for example on CI).
// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

function toEnsureError(error: unknown): EnsureError {
  if (error instanceof EnsureError) {
    return error;
  }
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  throw new Error(`Expected the assertion to fail with an EnsureError, but it threw ${detail}`);
}

/** Runs an assertion that must fail and returns the EnsureError it raised. */
export function captureEnsureFailure(assertion: () => unknown): EnsureError {
  try {
    assertion();
  } catch (error) {
    return toEnsureError(error);
  }
  throw new Error("Expected the assertion to fail, but it passed");
}

/** Async counterpart of {@link captureEnsureFailure} for `rejects.*` assertions. */
export async function captureEnsureFailureAsync(
  assertion: () => Promise<unknown>
): Promise<EnsureError> {
  try {
    await assertion();
  } catch (error) {
    return toEnsureError(error);
  }
  throw new Error("Expected the assertion to fail, but it passed");
}

export interface FailureShape {
  /** The matcher name recorded on the error (`EnsureError#matcher`). */
  readonly matcher: string;
  /** Fragments that must all appear in the (colour-stripped) message. */
  readonly includes: readonly string[];
}

/** Checks the matcher name and message fragments of a captured failure. */
export function assertFailureShape(failure: EnsureError, shape: FailureShape): void {
  const message = stripAnsi(failure.message);
  const problems: string[] = [];

  if (failure.matcher !== shape.matcher) {
    problems.push(`matcher was "${failure.matcher}", expected "${shape.matcher}"`);
  }
  for (const fragment of shape.includes) {
    if (!message.includes(fragment)) {
      problems.push(`message is missing ${JSON.stringify(fragment)}`);
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `Assertion failed, but not in the expected shape:\n- ${problems.join("\n- ")}\n\nFull message:\n${message}`
    );
  }
}
