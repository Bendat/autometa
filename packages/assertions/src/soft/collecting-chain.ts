import { EnsureError } from "../assertion-error";
import { awaitedChain, makeAwaitable } from "../async/awaited";
import { resolvedChainAtFailure } from "../async/resolves";
import { trackAsync } from "../async/tracking";
import { enteredFrom } from "../record/assertion";
import type { FailureSink } from "./scope";

export interface CollectingChainOptions {
  /** Where a failed matcher goes instead of being thrown. */
  readonly sink: FailureSink;
  /**
   * Whether the chain is a hard one whose failure is collected: a plain `ensure(...)` inside `ensure.all`, or the `ensure`
   * of a host that collects (`ensure.soft.readable`). It has `.value`, and it is still a hard chain: its first failed
   * check ends it. What is chained after that check does not run (its subject is not what the chain was typed as), and
   * reading `.value` from it throws the failure, so nothing is read from a proof that failed. The code goes on at the
   * next statement. A soft chain (`ensure.soft`) runs every check and has no `.value`.
   */
  readonly exposeValue: boolean;
  /** Recognises a hard chain, so a method's returned chain can be wrapped too. */
  readonly isChain: (candidate: unknown) => boolean;
}

/** Methods that move to another value. If one fails, later matchers have nothing to check. */
const NAVIGATION = new Set(["map", "pluck", "prop", "each"]);

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * Wraps a hard chain so that a failing matcher is handed to a sink and the chain carries
 * on, instead of throwing. Everything that is not an assertion failure still throws.
 */
export function collectingChain(hard: object, options: CollectingChainOptions): object {
  const wrap = (chain: object): object => collectingChain(chain, options);
  // What a failed check leaves behind. A hard chain that is collected ends there, and says why when `.value` is read.
  const dead = (failure?: unknown): object => deadChain(options.exposeValue && failure instanceof EnsureError ? failure : undefined);

  // The chain of an asynchronous matcher, awaited: a failure that is already listed does not throw.
  const awaiting = (result: PromiseLike<unknown>, self: object, collected: boolean): object => {
    const view = new Proxy(
      {},
      { get: (target, property) => Reflect.get(property in target ? target : self, property) }
    );
    makeAwaitable(
      view,
      () =>
        Promise.resolve(result).then(
          () => self,
          (error: unknown) => {
            const next = options.exposeValue ? dead(error) : self;
            if (!collected) {
              return recordOrThrow(error, options.sink, next);
            }
            if (error instanceof EnsureError) {
              return next;
            }
            throw error;
          }
        ),
      { collected: false }
    );
    return view;
  };

  const settle = (result: unknown, self: object): unknown => {
    const pending = awaitedChain(result);
    if (pending) {
      return awaiting(result as PromiseLike<unknown>, self, pending.collected);
    }
    if (result === hard) {
      return self;
    }
    return options.isChain(result) ? wrap(result as object) : result;
  };

  // `rejects` and `resolves`: the hard chain does the awaiting and the matching, this view
  // turns a failed matcher into a collected failure. The promise it returns is tracked, so a
  // forgotten `await` fails the step.
  const asyncView = (kind: "rejects" | "resolves", source: object): object =>
    new Proxy(
      {},
      {
        get(_target, name) {
          if (typeof name === "symbol" || name === "then") {
            return undefined;
          }
          if (kind === "resolves" && name === "not") {
            return asyncView(kind, (source as { not: object }).not);
          }
          const method: unknown = Reflect.get(source, name);
          if (typeof method !== "function") {
            return undefined;
          }
          const call = (...args: unknown[]): Promise<unknown> =>
            trackAsync(
              `${kind}.${name}`,
              async () => {
                try {
                  const next = await enteredFrom(call, () => (method as AnyFunction).apply(source, args) as Promise<unknown>);
                  return settle(next, proxy);
                } catch (error) {
                  if (kind === "resolves") {
                    // Carry on with the resolved value when there was one, else with nothing.
                    const resolved = resolvedChainAtFailure(error);
                    return recordOrThrow(error, options.sink, resolved && !options.exposeValue ? wrap(resolved) : dead(error));
                  }
                  return recordOrThrow(error, options.sink, options.exposeValue ? dead(error) : proxy);
                }
              },
              call
            );
          return call;
        },
      }
    );

  const proxy: object = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === "value") {
          return options.exposeValue ? (hard as { value: unknown }).value : undefined;
        }
        if (property === "not") {
          return wrap((hard as { not: object }).not);
        }
        if (property === "rejects" || property === "resolves") {
          return asyncView(property, (hard as Record<string, object>)[property] as object);
        }

        const member: unknown = Reflect.get(hard, property);
        if (typeof member !== "function") {
          return member;
        }

        if (property === "each") {
          return function each(fn: (element: object, index: number) => void, eachOptions?: unknown) {
            try {
              enteredFrom(each, () =>
                (member as AnyFunction).call(
                  hard,
                  (element: object, index: number) => fn(wrap(element), index),
                  eachOptions
                )
              );
            } catch (error) {
              return recordOrThrow(error, options.sink, dead(error));
            }
            return proxy;
          };
        }

        return function call(...args: unknown[]) {
          let result: unknown;
          try {
            result = enteredFrom(call, () => (member as AnyFunction).apply(hard, args));
          } catch (error) {
            const next = options.exposeValue || NAVIGATION.has(String(property)) ? dead(error) : proxy;
            return recordOrThrow(error, options.sink, next);
          }
          return settle(result, proxy);
        };
      },
    }
  );
  return proxy;
}

function recordOrThrow<Next>(error: unknown, sink: FailureSink, next: Next): Next {
  if (error instanceof EnsureError) {
    sink.record(error);
    return next;
  }
  throw error;
}

/**
 * Stands in for a chain whose subject could not be reached (`prop` on a non-object, `map` on
 * a non-array). The failure that explains it is already recorded, so every further call is a
 * no-op that returns the same chain instead of piling up failures about a missing value.
 */
export function deadChain(failure?: EnsureError): object {
  const self: object = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === "value" && failure !== undefined) {
          // A hard chain that was collected: the check this value depends on failed. The failure is thrown as it is (it is
          // already recorded, and a scope lists it once), so the code that needs the value stops here.
          throw failure;
        }
        if (typeof property === "symbol" || property === "then" || property === "value") {
          return undefined;
        }
        if (property === "not") {
          return self;
        }
        if (property === "rejects" || property === "resolves") {
          return new Proxy(
            {},
            { get: (_view, name) => (name === "then" ? undefined : name === "not" ? self : async () => self) }
          );
        }
        return () => self;
      },
    }
  );
  return self;
}
