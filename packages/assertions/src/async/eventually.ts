import { inspect } from "node:util";

import { EnsureError, namesMatcher } from "../assertion-error";
import { collectingChain, deadChain } from "../soft/collecting-chain";
import { HARD_SINK, type FailureSink } from "../soft/scope";
import { toMilliseconds, pollUntil, type Duration, type PollBudget } from "../poll";
import { callSite, recordFailure, recordPass, type MatcherCall } from "../record/assertion";
import { recordMode, unrecorded } from "../record/modes";
import { messageText, VALUE_LIMIT } from "../record/render";
import { NOT_ASYNC_MATCHERS } from "./resolves";
import { trackAsync } from "./tracking";

/** The budget of an `ensure.eventually` call. At least one of `timeout` and `attempts` is required. */
export interface EventuallyOptions extends PollBudget {
  /** Names the subject in the failure message, like `ensure(x, { label })`. Default: no label. */
  readonly label?: string;
}

/**
 * The failure of `ensure.eventually(...)`: the producer never produced a value the matcher
 * accepted within the budget. An `EnsureError`, so `ensure.soft` and `ensure.all` collect it
 * like any other failed matcher.
 */
export class EventuallyError extends EnsureError {
  /** How many times the producer was called. */
  public readonly attempts: number;
  /** Milliseconds from the first attempt until it gave up. */
  public readonly elapsedMs: number;
  /** Which budget ran out. */
  public readonly reason: "timeout" | "attempts";
  /**
   * The last value the producer returned, when its last attempt returned one, as it was. It is not enumerable and is never
   * printed: a matcher chooses what of a failing value is shown (`actual`), and that may be less than the value (an HTTP
   * response holds its request's headers).
   */
  public readonly lastValue?: unknown;
  /** What the producer threw on its last attempt, when it threw. */
  public readonly lastError?: unknown;
  /** The matcher's own failure for the last value, when the last attempt returned one. */
  public readonly lastFailure?: EnsureError;

  constructor(details: {
    readonly matcher: string;
    readonly negated: boolean;
    readonly attempts: number;
    readonly elapsedMs: number;
    readonly reason: "timeout" | "attempts";
    readonly timeoutMs: number | undefined;
    readonly last: LastAttempt;
    readonly label?: string;
  }) {
    super({
      matcher: details.matcher,
      message: formatMessage(details),
      ...(details.label !== undefined ? { receivedLabel: details.label } : {}),
    });
    this.name = "EventuallyError";
    this.attempts = details.attempts;
    this.elapsedMs = details.elapsedMs;
    this.reason = details.reason;
    if (details.last.kind === "value") {
      Object.defineProperty(this, "lastValue", { value: details.last.value, enumerable: false, configurable: true });
      // What the matcher showed of the last value: the value itself for the built-in matchers, and what a custom matcher's
      // verdict chose for one (its `actual`), never more than the matcher would print.
      (this as { actual?: unknown }).actual = shownOf(details.last);
      if (details.last.failure) {
        // With the matcher's own `expected`, the failure has the two sides of a diff, as the assertion made once does.
        (this as { expected?: unknown }).expected = details.last.failure.expected;
        this.lastFailure = details.last.failure;
      }
    } else if (details.last.kind === "error") {
      this.lastError = details.last.error;
    }
  }
}

/** What of the last value a failure may show: the matcher's own `actual` when it failed on it, else the value. */
function shownOf(last: { readonly value: unknown; readonly failure?: EnsureError }): unknown {
  return last.failure !== undefined ? last.failure.actual : last.value;
}

type LastAttempt =
  | { readonly kind: "value"; readonly value: unknown; readonly failure?: EnsureError }
  | { readonly kind: "error"; readonly error: unknown }
  | { readonly kind: "none" };

/** The built-in matchers whose sentence is made of the matcher and what was expected, never of what was received. */
const VALUE_FREE_SENTENCE = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toMatchObject",
  "toContain",
  "toContainEqual",
  "toHaveProperty",
  "toMatch",
  "toStartWith",
  "toEndWith",
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toHaveStatus",
]);

/**
 * What a poll that passed says of the last attempt that did not: a passing record holds no value an attempt received. So
 * it is the sentence of a matcher that is known to put none in it (the paragraph before the values), and otherwise only
 * which matcher failed, or the kind of error the producer threw. Where values are withheld, only the matcher is named:
 * a sentence can quote an argument, such as a property's path.
 */
function lastFailureOf(
  name: string,
  negated: boolean,
  custom: boolean,
  last: Exclude<LastAttempt, { readonly kind: "none" }>
): string {
  const unnamed = `${negated ? "not." : ""}${name} did not pass`;
  if (recordMode().withheld) {
    return unnamed;
  }
  if (last.kind === "error") {
    const kind = last.error instanceof Error ? last.error.constructor.name : typeof last.error;
    return messageText(`the producer threw ${kind}`, VALUE_LIMIT);
  }
  if (!custom && last.failure && VALUE_FREE_SENTENCE.has(name)) {
    return messageText(last.failure.message.split("\n\n", 1)[0] as string, VALUE_LIMIT);
  }
  return unnamed;
}

/** `850ms`, `29.9s`, `30s`, `1m 5s`. */
export function formatElapsed(ms: number): string {
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }
  if (ms < 60_000) {
    return `${Number((ms / 1000).toFixed(1))}s`;
  }
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `  ${line}` : line))
    .join("\n");
}

function formatMessage(details: {
  readonly matcher: string;
  readonly negated: boolean;
  readonly attempts: number;
  readonly elapsedMs: number;
  readonly reason: "timeout" | "attempts";
  readonly timeoutMs: number | undefined;
  readonly last: LastAttempt;
}): string {
  const budget =
    details.reason === "timeout"
      ? `the ${formatElapsed(details.timeoutMs ?? details.elapsedMs)} timeout was reached`
      : "the maximum number of attempts was reached";
  const name = `${details.negated ? "not." : ""}${details.matcher}`;
  const lines = [
    `ensure.eventually: ${name} did not pass after ${details.attempts} ${
      details.attempts === 1 ? "attempt" : "attempts"
    } over ${formatElapsed(details.elapsedMs)} (${budget})`,
    "",
  ];
  const { last } = details;
  if (last.kind === "value") {
    const shown = shownOf(last);
    if (shown !== undefined) {
      lines.push(`Last value: ${inspect(shown, { depth: 4, maxArrayLength: 10, breakLength: 60, sorted: true })}`);
    }
    if (last.failure) {
      lines.push("", "The matcher failed on it with:", indent(last.failure.message));
    }
  } else if (last.kind === "error") {
    const error = last.error;
    const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    lines.push(`Last attempt threw: ${text}`);
  } else {
    lines.push("The producer was never called.");
  }
  // The first line already names the matcher, so the `Matcher:` line is said only when it does not.
  if (!namesMatcher(lines[0] ?? "", details.matcher)) {
    lines.push("", `Matcher: eventually.${details.matcher}`);
  }
  return lines.join("\n");
}

/** What `ensure.eventually` needs from `ensure.ts`, which owns the hard chain. */
export interface EventuallyHost {
  /** A hard chain over a produced value; one per attempt. */
  chainOf(value: unknown, negated: boolean, label: string | undefined, owned?: boolean, sink?: FailureSink): object;
  isChain(candidate: unknown): boolean;
  isMatcher(name: string): boolean;
  /** The verdict of an asynchronous matcher an attempt started, when it has one: the attempt waits for it. */
  settled?(chain: object): Promise<unknown> | undefined;
  /**
   * Where a final failure goes: an `ensure.soft` sink, an enclosing `ensure.all`'s collector,
   * or nothing (then the failure is thrown).
   */
  readonly sink: FailureSink | undefined;
  /** The noun a matcher of the project's own gives its subject, for a call with no label. */
  subjectOf?(name: string): string | undefined;
  /** Whether `name` is a matcher of the project's own, whose record never writes the value. */
  isCustom?(name: string): boolean;
}

type Producer = () => unknown;

export function createEventuallyChain(
  producer: Producer,
  options: EventuallyOptions,
  host: EventuallyHost,
  negated = false
): object {
  if (typeof producer !== "function") {
    throw new TypeError(
      "ensure.eventually needs a function that produces the value to check, for example " +
        "ensure.eventually(() => repository.find(id), { timeout: '10s' })"
    );
  }

  return new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property === "symbol" || property === "then") {
          return undefined;
        }
        if (property === "not") {
          return createEventuallyChain(producer, options, host, !negated);
        }
        if (NOT_ASYNC_MATCHERS.has(property) || !host.isMatcher(property)) {
          return undefined;
        }
        const call = (...args: unknown[]): Promise<unknown> => {
          const source = callSite(call);
          return trackAsync(
            `eventually.${property}`,
            (signal) => runEventually(property, args, producer, options, host, negated, signal, source),
            call
          );
        };
        return call;
      },
    }
  );
}

async function runEventually(
  name: string,
  args: unknown[],
  producer: Producer,
  options: EventuallyOptions,
  host: EventuallyHost,
  negated: boolean,
  signal: AbortSignal | undefined,
  source: string | undefined
): Promise<unknown> {
  let last = { kind: "none" } as LastAttempt;

  // The attempts, and what the producer asserts itself, are not recorded: the call is one row, written when it ends.
  const result = await unrecorded(() => pollUntil<unknown>(
    async () => {
      let value: unknown;
      try {
        value = await producer();
      } catch (error) {
        // A producer that throws is a failed attempt, not a failed test: try again.
        last = { kind: "error", error };
        return { done: false };
      }

      // `owned`: the attempt waits for the verdict of the matcher it runs; the chains returned afterwards are ordinary.
      const chain = host.chainOf(value, negated, options.label, true) as Record<string, unknown>;
      try {
        const next = (chain[name] as (...a: unknown[]) => unknown).apply(chain, args);
        await host.settled?.(chain);
        return { done: true, value: host.isChain(next) ? (next as { value: unknown }).value : value };
      } catch (error) {
        if (error instanceof EnsureError) {
          last = { kind: "value", value, failure: error };
          return { done: false };
        }
        throw error;
      }
    },
    {
      name: "ensure.eventually",
      ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
      ...(options.attempts !== undefined ? { attempts: options.attempts } : {}),
      ...(options.interval !== undefined ? { interval: options.interval } : {}),
      ...(signal ? { signal } : {}),
    }
  ));

  const asserted: MatcherCall = {
    name,
    args,
    negated,
    label: options.label ?? host.subjectOf?.(name),
    mode: "polled",
    custom: host.isCustom?.(name) ?? false,
    subject: () => (result.done ? result.value : last.kind === "value" ? last.value : undefined),
  };
  if (result.done) {
    recordPass(asserted, source, {
      attempts: result.attempts,
      ...(result.attempts > 1 && last.kind !== "none" ? { lastFailure: lastFailureOf(name, negated, asserted.custom, last) } : {}),
    });
    return collectingChain(host.chainOf(result.value, negated, options.label, false, host.sink), {
      sink: host.sink ?? HARD_SINK,
      exposeValue: false,
      isChain: host.isChain,
    });
  }
  if (result.reason === "aborted") {
    throw new Error("ensure.eventually stopped: the step it belongs to has ended");
  }

  const error = new EventuallyError({
    matcher: name,
    negated,
    attempts: result.attempts,
    elapsedMs: result.elapsedMs,
    reason: result.reason,
    timeoutMs:
      options.timeout !== undefined ? toMilliseconds(options.timeout as Duration) : undefined,
    last,
    ...(options.label !== undefined ? { label: options.label } : {}),
  });
  recordFailure(asserted, source, error, { attempts: result.attempts });
  if (!host.sink) {
    throw error;
  }
  host.sink.record(error);
  // Collected, not thrown: carry on with the last value when there was one to check.
  return last.kind === "value"
    ? collectingChain(host.chainOf(last.value, negated, options.label, false, host.sink), {
        sink: host.sink,
        exposeValue: false,
        isChain: host.isChain,
      })
    : deadChain();
}
