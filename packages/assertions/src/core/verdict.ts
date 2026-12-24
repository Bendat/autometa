/**
 * One judgement behind both a built-in matcher and its check in `assertionChecks`. A comparing matcher is written once,
 * as a function of its values that returns a verdict; the chain's method settles that verdict (negation, label, the
 * matcher call line), and the public check hands it out as it is.
 */
import { EnsureError } from "../assertion-error";
import { MATCHER_CALL } from "./constants";
import { type FailureDetails, type MatcherContext } from "./context";

/**
 * What a check answers. It has the shape of the suite tree's `MatcherVerdict`, without importing it: `message` is a
 * function of whether the check was negated, and `actual` and `expected` are what the built-in matcher reports.
 */
export interface AssertionCheckVerdict {
  /** Whether the value passes, before any negation. */
  readonly pass: boolean;
  /**
   * The failure message, given whether the check was negated: the built-in matcher's text after its matcher call line,
   * with its `Expected:`, `Received:` and diff sections.
   */
  readonly message: (negated: boolean) => string;
  /** The received value; `undefined` when the message says everything (a table diff). */
  readonly actual: unknown;
  /** The expected value, when the matcher has one to report. */
  readonly expected?: unknown;
}

/** A call a matcher cannot judge (a value of the wrong kind, an argument that makes no sense). It fails either way. */
export class Refusal {
  public constructor(
    public readonly matcher: string,
    public readonly details: FailureDetails
  ) {}
}

export function refuse(matcher: string, details: FailureDetails): never {
  throw new Refusal(matcher, details);
}

/** Runs `judge` for a chain: a refusal becomes the chain's failure, with the chain's label. */
export function attempt<T, R>(ctx: MatcherContext<T>, judge: () => R): R {
  try {
    return judge();
  } catch (error) {
    if (error instanceof Refusal) {
      return ctx.fail(error.matcher, error.details);
    }
    throw error;
  }
}

/** Fails the chain when the verdict of `judge` is not what the chain asks for. */
export function settle<T>(ctx: MatcherContext<T>, matcher: string, judge: () => AssertionCheckVerdict): void {
  const verdict = attempt(ctx, judge);
  if (verdict.pass !== ctx.negated) {
    return;
  }
  ctx.fail(matcher, {
    message: `${MATCHER_CALL}.${matcher}(expected)\n${verdict.message(ctx.negated)}`,
    actual: verdict.actual,
    expected: verdict.expected,
  });
}

/** `judge` as a public check: a refusal is thrown as the `EnsureError` the built-in matcher throws. */
export function asCheck<A extends unknown[]>(
  judge: (...args: A) => AssertionCheckVerdict
): (...args: A) => AssertionCheckVerdict {
  return (...args) => {
    try {
      return judge(...args);
    } catch (error) {
      if (error instanceof Refusal) {
        throw new EnsureError({
          matcher: error.matcher,
          message: error.details.message,
          ...(error.details.actual !== undefined ? { actual: error.details.actual } : {}),
          ...(error.details.expected !== undefined ? { expected: error.details.expected } : {}),
        });
      }
      throw error;
    }
  };
}
