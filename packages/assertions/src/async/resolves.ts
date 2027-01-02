import type { FailureDetails } from "../core/context";
import { buildFailureMessage } from "../core/messages";
import { callSite, recordedAsync, type MatcherCall } from "../record/assertion";
import { trackAsync } from "./tracking";

/** What `resolves` needs from the chain it was taken from. */
export interface ResolvesHost {
  /** The subject: a promise, or a function returning one. */
  readonly subject: unknown;
  readonly negated: boolean;
  /** A hard chain over the resolved value, with the host's label. */
  chainOf(value: unknown, negated: boolean): object;
  /** Whether `name` is a matcher a resolved value can be checked with. */
  isMatcher(name: string): boolean;
  /**
   * The verdict of an asynchronous matcher the chain started, when it has one: the call waits for it, so a failure
   * rejects the call as a synchronous one throws.
   */
  settled?(chain: object): Promise<unknown> | undefined;
  /** Waited for before the subject: the verdicts of asynchronous matchers earlier on the chain. */
  before?(): Promise<void>;
  /** The call of the matcher `name` on the resolved value, for its record; `subject` is read from the value. */
  callOf(name: string, args: readonly unknown[], negated: boolean): MatcherCall;
  /** The host's `fail`, which throws an `EnsureError` carrying its label. */
  fail(matcher: string, details: FailureDetails): never;
}

/** Names that are chain navigation, not matchers: a resolved value is checked, not walked. */
export const NOT_ASYNC_MATCHERS = new Set([
  "not",
  "tap",
  "map",
  "each",
  "pluck",
  "prop",
  "value",
  "rejects",
  "resolves",
]);

/**
 * When a matcher fails on the resolved value, the chain over that value, keyed by the error.
 * A collecting wrapper (`ensure.soft`, `ensure.all`) records the failure and carries on with
 * this chain, as a soft check carries on with the value it was given.
 */
const chainsAtFailure = new WeakMap<object, object>();

export function resolvedChainAtFailure(error: unknown): object | undefined {
  return typeof error === "object" && error !== null ? chainsAtFailure.get(error) : undefined;
}

function isThenable(candidate: unknown): candidate is PromiseLike<unknown> {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof (candidate as { then?: unknown }).then === "function"
  );
}

/**
 * Settles the subject of `resolves`: a promise is awaited, a function is called and what it
 * returns is awaited (a function that throws counts as a rejection). A promise that rejects
 * fails the assertion, with or without `.not`: `.not.resolves` means "resolves to something
 * other than", never "does not resolve".
 */
async function resolvedValueOf(host: ResolvesHost, matcher: string): Promise<unknown> {
  let pending: unknown = host.subject;
  let thrown: { readonly reason: unknown } | undefined;

  if (typeof pending === "function") {
    try {
      pending = (pending as () => unknown)();
    } catch (reason) {
      thrown = { reason };
    }
  }

  if (thrown === undefined && !isThenable(pending)) {
    host.fail(matcher, {
      message: buildFailureMessage(
        matcher,
        "Expected value to be a promise or a function returning a promise",
        { actual: host.subject }
      ),
      actual: host.subject,
    });
  }

  if (thrown === undefined) {
    try {
      return await (pending as PromiseLike<unknown>);
    } catch (reason) {
      thrown = { reason };
    }
  }

  const { reason } = thrown as { readonly reason: unknown };
  return host.fail(matcher, {
    message: buildFailureMessage(matcher, "Expected promise to resolve, but it rejected", {
      actual: reason,
      actualLabel: "Rejected with",
    }),
    actual: reason,
  });
}

/**
 * The object behind `ensure(promise).resolves`: every matcher awaits the subject, then runs on
 * a chain over the resolved value. `.not` works on either side, `resolves.not.toBe(1)` and
 * `not.resolves.toBe(1)`. Each call returns a promise that is tracked in a running step, so a
 * forgotten `await` fails the step.
 */
export function createResolvesView(host: ResolvesHost): object {
  const view: object = new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property === "symbol" || property === "then") {
          // Never thenable itself: `await ensure(p).resolves` would otherwise hang.
          return undefined;
        }
        if (property === "not") {
          return createResolvesView({ ...host, negated: !host.negated });
        }
        if (NOT_ASYNC_MATCHERS.has(property) || !host.isMatcher(property)) {
          return undefined;
        }

        const call = (...args: unknown[]): Promise<unknown> => {
          const matcher = `resolves.${property}`;
          let resolved: unknown;
          const asserted: MatcherCall = { ...host.callOf(property, args, host.negated), subject: () => resolved };
          const source = callSite(call);
          const run = async (): Promise<unknown> => {
              await host.before?.();
              const value = await resolvedValueOf(host, matcher);
              resolved = value;
              const chain = host.chainOf(value, host.negated) as Record<string, unknown>;
              try {
                const next = (chain[property] as (...a: unknown[]) => unknown).apply(chain, args);
                await host.settled?.(chain);
                return next;
              } catch (error) {
                if (typeof error === "object" && error !== null) {
                  chainsAtFailure.set(error, chain);
                }
                // The chain is the one a collecting wrapper carries on with: the view's ownership of it ends here.
                host.settled?.(chain)?.catch(() => undefined);
                throw error;
              }
          };
          return trackAsync(matcher, () => recordedAsync(asserted, source, run), call);
        };
        return call;
      },
    }
  );
  return view;
}
