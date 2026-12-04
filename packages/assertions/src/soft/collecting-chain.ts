import { EnsureError } from "../assertion-error";
import { resolvedChainAtFailure } from "../async/resolves";
import { trackAsync } from "../async/tracking";
import type { FailureSink } from "./scope";

export interface CollectingChainOptions {
  /** Where a failed matcher goes instead of being thrown. */
  readonly sink: FailureSink;
  /**
   * Whether `.value` is readable. Soft chains (`ensure.soft`) hide it: a failed check does not
   * throw, so the value is not guaranteed to be what the chain would have narrowed it to. A
   * plain `ensure(...)` inside `ensure.all` keeps it, as the chain it is.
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
  const dead = (): object => deadChain();

  const settle = (result: unknown, self: object): unknown => {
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
                  const next = await (method as AnyFunction).apply(source, args);
                  return settle(next, proxy);
                } catch (error) {
                  if (kind === "resolves") {
                    // Carry on with the resolved value when there was one, else with nothing.
                    const resolved = resolvedChainAtFailure(error);
                    return recordOrThrow(error, options.sink, resolved ? wrap(resolved) : dead());
                  }
                  return recordOrThrow(error, options.sink, proxy);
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
          return (fn: (element: object, index: number) => void, eachOptions?: unknown) => {
            try {
              (member as AnyFunction).call(
                hard,
                (element: object, index: number) => fn(wrap(element), index),
                eachOptions
              );
            } catch (error) {
              return recordOrThrow(error, options.sink, dead());
            }
            return proxy;
          };
        }

        return (...args: unknown[]) => {
          let result: unknown;
          try {
            result = (member as AnyFunction).apply(hard, args);
          } catch (error) {
            const next = NAVIGATION.has(String(property)) ? dead() : proxy;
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
export function deadChain(): object {
  const self: object = new Proxy(
    {},
    {
      get(_target, property) {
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
