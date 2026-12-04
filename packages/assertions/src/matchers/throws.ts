import { type MatcherContext, shouldFail } from "../core/context";
import { buildFailureMessage } from "../core/messages";

/**
 * What `toThrow` / `rejects.toThrow` accept, mirroring jest:
 * - `string`: the error message must contain the string
 * - `RegExp`: the error message must match
 * - error class: the thrown value must be an instance of it
 * - error instance: the error message must equal the instance's message
 */
export type ThrowMatcher =
  | string
  | RegExp
  | Error
  | (abstract new (...args: never[]) => unknown);

interface Outcome {
  readonly threw: boolean;
  readonly error?: unknown;
  /** Set when a rejects-style matcher resolved; carried into failure messages. */
  readonly resolvedValue?: unknown;
}

function messageOf(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") {
      return message;
    }
  }
  return typeof error === "string" ? error : String(error);
}

function matches(error: unknown, matcher: ThrowMatcher | undefined): boolean {
  if (matcher === undefined) {
    return true;
  }
  if (typeof matcher === "string") {
    return messageOf(error).includes(matcher);
  }
  if (matcher instanceof RegExp) {
    matcher.lastIndex = 0;
    const result = matcher.test(messageOf(error));
    matcher.lastIndex = 0;
    return result;
  }
  if (typeof matcher === "function") {
    return error instanceof (matcher as abstract new (...args: never[]) => unknown);
  }
  return messageOf(error) === matcher.message;
}

function describeMatcher(matcher: ThrowMatcher): unknown {
  if (typeof matcher === "function") {
    return `instance of ${matcher.name || "anonymous class"}`;
  }
  if (matcher instanceof Error) {
    return `error with message ${JSON.stringify(matcher.message)}`;
  }
  return matcher;
}

function evaluate<T>(
  ctx: MatcherContext<T>,
  matcherName: string,
  outcome: Outcome,
  matcher: ThrowMatcher | undefined,
  verb: "throw" | "reject"
): unknown {
  const pass = outcome.threw && matches(outcome.error, matcher);
  if (shouldFail(pass, ctx.negated)) {
    const hasMatcher = matcher !== undefined;
    let baseMessage: string;
    if (ctx.negated) {
      baseMessage = hasMatcher
        ? `Expected not to ${verb} an error matching the expectation, but one did`
        : `Expected not to ${verb}, but an error was ${verb === "throw" ? "thrown" : "raised"}`;
    } else if (!outcome.threw) {
      baseMessage =
        verb === "throw"
          ? "Expected function to throw, but it returned normally"
          : "Expected promise to reject, but it resolved";
    } else {
      baseMessage = `The ${verb === "throw" ? "thrown" : "rejected"} error did not match the expectation`;
    }

    const details = {
      message: buildFailureMessage(matcherName, baseMessage, {
        ...(hasMatcher ? { expected: describeMatcher(matcher) } : {}),
        ...(outcome.threw
          ? { actual: outcome.error, actualLabel: verb === "throw" ? "Thrown" : "Rejected with" }
          : {
              actual: outcome.resolvedValue !== undefined ? outcome.resolvedValue : ctx.value,
              actualLabel: verb === "throw" ? "Returned" : "Resolved with",
            }),
      }),
      ...(hasMatcher ? { expected: describeMatcher(matcher) } : {}),
      actual: outcome.threw
        ? outcome.error
        : outcome.resolvedValue !== undefined
          ? outcome.resolvedValue
          : ctx.value,
    };
    ctx.fail(matcherName, details);
  }
  return outcome.error;
}

/**
 * Invokes the received function and asserts that it throws synchronously.
 * Returns the thrown value (or `undefined` when negated and nothing was thrown).
 * Using a non-function value is a usage error and fails regardless of `.not`.
 */
export function assertToThrow<T>(ctx: MatcherContext<T>, matcher?: ThrowMatcher): unknown {
  if (typeof ctx.value !== "function") {
    ctx.fail("toThrow", {
      message: buildFailureMessage("toThrow", "Expected value to be a function", {
        actual: ctx.value,
      }),
      actual: ctx.value,
    });
  }

  let outcome: Outcome;
  try {
    const returned = (ctx.value as unknown as () => unknown)();
    outcome = { threw: false, resolvedValue: returned };
  } catch (error) {
    outcome = { threw: true, error };
  }
  return evaluate(ctx, "toThrow", outcome, matcher, "throw");
}

function isThenable(candidate: unknown): candidate is PromiseLike<unknown> {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof (candidate as { then?: unknown }).then === "function"
  );
}

/**
 * Awaits the received promise (or the promise returned by the received
 * function) and asserts that it rejects. A function that throws synchronously
 * counts as a rejection. Returns the rejection reason.
 * Using a value that is neither thenable nor a function is a usage error and
 * fails regardless of `.not`.
 */
export async function assertRejectsToThrow<T>(
  ctx: MatcherContext<T>,
  matcher?: ThrowMatcher
): Promise<unknown> {
  const matcherName = "rejects.toThrow";
  let pending: unknown = ctx.value;
  let syncOutcome: Outcome | undefined;

  if (typeof pending === "function") {
    try {
      pending = (pending as () => unknown)();
    } catch (error) {
      syncOutcome = { threw: true, error };
    }
  }

  if (syncOutcome === undefined && !isThenable(pending)) {
    ctx.fail(matcherName, {
      message: buildFailureMessage(
        matcherName,
        "Expected value to be a promise or a function returning a promise",
        { actual: ctx.value }
      ),
      actual: ctx.value,
    });
  }

  let outcome: Outcome;
  if (syncOutcome !== undefined) {
    outcome = syncOutcome;
  } else {
    try {
      const resolvedValue = await (pending as PromiseLike<unknown>);
      outcome = { threw: false, resolvedValue };
    } catch (error) {
      outcome = { threw: true, error };
    }
  }

  return evaluate(ctx, matcherName, outcome, matcher, "reject");
}
