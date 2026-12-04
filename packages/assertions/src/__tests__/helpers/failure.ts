import { EnsureAggregateError, EnsureError } from "../../index";

// eslint-disable-next-line no-control-regex
const ANSI = /\u001B\[[0-9;]*m/g;

/** A failure message as plain text, whether or not the terminal that ran the tests had colours. */
export const plain = (message: string): string => message.replace(ANSI, "");

/** The `EnsureError` a check throws; fails the test if it does not throw one. */
export function failureOf(run: () => unknown): EnsureError {
  try {
    run();
  } catch (error) {
    if (error instanceof EnsureError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the check to fail, but it passed");
}

/** The same, for a check that returns a promise. */
export async function asyncFailureOf(run: () => Promise<unknown>): Promise<EnsureError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof EnsureError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected the check to fail, but it passed");
}

/** The failures an `ensure.all` block reports. */
export function collectedBy(run: () => unknown): readonly EnsureError[] {
  try {
    run();
  } catch (error) {
    if (error instanceof EnsureAggregateError) {
      return error.failures.map((failure) => failure.error as EnsureError);
    }
    throw error;
  }
  return [];
}
