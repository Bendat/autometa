import { inspect } from "node:util";

import { ensure as baseEnsure, EnsureError, is as baseIs } from "@autometa/assertions";

import { invalid } from "./errors";

/**
 * The world's `ensure` and `is`. There is one assertion engine, `@autometa/assertions`: what is built here is that
 * engine with the node's additions on top, not a second implementation.
 *
 * - `ensure(subject)` is the assertions package's chain: `.not`, every built-in matcher, `resolves` and `rejects`.
 *   `ensure.soft`, `ensure.all` and `ensure.eventually` are the package's own.
 * - A matcher the node (or an ancestor) declared with `defineMatcher` is a method of that chain, and of the chains
 *   `.not` and the navigation methods return, and a value on `is` (`is.toBeEven()`) that `toEqual`
 *   and `toMatchObject` understand at any depth. It fails with the package's `EnsureError`, so a failure looks the
 *   same whoever defined the matcher.
 * - A facet the node declared is a member of `ensure`.
 * - The node's assertion mode makes `ensure(subject)` the engine's `ensure.soft(subject)`, made in the scope the invocation
 *   collects in (`withStep` opens an `ensure.all` scope for a soft node's step or hook): a failure is collected there, and the
 *   step or hook fails with all of them when it ends, from inside the redaction that wraps it. The imported `ensure` is not
 *   touched: a node's mode is the node's own `ensure`. A soft chain's `.value` is the subject as it stands, so the chain
 *   reads as the hard one does (it cannot say what a failed check would have narrowed it to).
 */

/** What a declared matcher is at run time: the `check` of `defineMatcher`. */
export interface MatcherImpl {
  readonly check: (actual: unknown, ...args: any[]) => unknown;
}

/** What building the world's assertions needs from the executor. */
export interface AssertionsHost {
  /** Hands over work a matcher started, so the step waits for it before it ends and fails with what it rejected with. */
  track(pending: Promise<unknown>): void;
  /**
   * Runs `fn` where the current invocation collects the failures of a soft node's chains, which is where a chain made
   * by `fn` takes its sink from; outside a soft invocation it runs `fn` as it is.
   */
  collect<R>(fn: () => R): R;
}

export interface WorldAssertions {
  readonly ensure: object;
  readonly is: object;
}

/** The names of a chain that move or read it. A matcher cannot take one of them. */
export const CHAIN_MEMBERS: readonly string[] = ["not", "value", "tap", "map", "each", "pluck", "prop", "rejects", "resolves", "then"];
/** The names of `ensure` beside the call. A facet cannot take one of them. */
export const ENSURE_MEMBERS: readonly string[] = ["soft", "all", "eventually", "not", "always", "world"];

const JEST_ASYMMETRIC = Symbol.for("jest.asymmetricMatcher");

/** A matcher's `check` as the verdict it gave. A matcher that returns something else did not pass. */
const verdictOf = (outcome: unknown): boolean =>
  typeof outcome === "object" && outcome !== null && (outcome as { pass?: unknown }).pass === true;

/**
 * The message a check gave for why it failed, for a negated chain or not, or `undefined` when it gave none.
 * A message that is neither text nor a function is a mistake in the matcher: AM2502.
 */
const messageOf = (name: string, outcome: unknown, negated: boolean): string | undefined => {
  const message = typeof outcome === "object" && outcome !== null ? (outcome as { message?: unknown }).message : undefined;
  if (message === undefined) {
    return undefined;
  }
  const text = typeof message === "function" ? (message as (negated: boolean) => unknown)(negated) : message;
  if (typeof text !== "string") {
    throw invalid(`The matcher "${name}" returned a message that is not text: \`message\` is a string, or a function of whether the check was negated that returns one.`);
  }
  return text;
};

const show = (value: unknown): string => inspect(value, { depth: 3, breakLength: Infinity, maxArrayLength: 10 });
const callOf = (name: string, args: readonly unknown[]): string => `${name}(${args.map(show).join(", ")})`;

/** The failure of a node's matcher, in the shape of the assertions package's own. */
const failureOf = (
  name: string,
  args: readonly unknown[],
  subject: unknown,
  negated: boolean,
  label: string | undefined,
  reason: string | undefined
): EnsureError =>
  new EnsureError({
    matcher: name,
    message: [`expect(received)${negated ? ".not" : ""}.${callOf(name, args)}`, reason ?? `Expected value ${negated ? "not " : ""}to pass ${callOf(name, args)}`].join("\n\n"),
    actual: subject,
    ...(label !== undefined ? { receivedLabel: label } : {}),
  });

type Chain = Record<string, any>;

/** A chain of the assertions package (hard, collecting or dead): it has the matchers and `tap`. A chain made by `ensure.soft` is a proxy, so `in` cannot be asked. */
const isChain = (candidate: unknown): candidate is Chain =>
  typeof candidate === "object" &&
  candidate !== null &&
  typeof (candidate as Chain)["toBe"] === "function" &&
  typeof (candidate as Chain)["tap"] === "function";

export const buildAssertions = (
  matchers: Readonly<Record<string, MatcherImpl>>,
  facets: Readonly<Record<string, object>>,
  mode: "hard" | "soft",
  host: AssertionsHost
): WorldAssertions => {
  const names = Object.keys(matchers);

  /**
   * Runs one of the node's matchers on a chain. The chain itself delivers the subject, whether it is negated and its
   * label (`tap`), and takes the failure (a thrown `EnsureError`): a hard chain throws it, and a chain inside `ensure.all`
   * or made by `ensure.soft` collects it. So a node's matcher is hard, soft, collected and negated exactly as a built-in one is.
   */
  const apply = (chain: Chain, name: string, args: readonly unknown[]): Chain => {
    const matcher = matchers[name] as MatcherImpl;
    return chain.tap((subject: unknown, context: { readonly isNot: boolean; readonly label?: string }) => {
      const negated = context.isNot;
      const fail = (outcome: unknown): EnsureError => failureOf(name, args, subject, negated, context.label, messageOf(name, outcome, negated));
      const outcome = matcher.check(subject, ...args);
      if (outcome instanceof Promise) {
        // Its verdict comes later: the failure is handed to the same chain then, and the step waits for it first.
        const settled = outcome.then((late) => {
          if (verdictOf(late) === negated) {
            const error = fail(late);
            chain.tap(() => {
              throw error;
            });
          }
        });
        // Observe a rejection now, so a step that awaits something else meanwhile raises no unhandled rejection; the step
        // still waits for `settled` itself and fails with what it rejected with.
        settled.catch(() => undefined);
        host.track(settled);
        return;
      }
      if (verdictOf(outcome) === negated) {
        throw fail(outcome);
      }
    });
  };

  /** The chain with the node's matchers on it, over a chain of the assertions package. */
  const extend = (chain: Chain, exposeValue: boolean): Chain => {
    const proxy: Chain = new Proxy(chain, {
      get(target, property) {
        if (property === "value" && exposeValue) {
          // A soft chain hides its value; the chain hands it to `tap` all the same.
          let current: unknown;
          target["tap"]((subject: unknown) => {
            current = subject;
          });
          return current;
        }
        if (typeof property === "string" && names.includes(property)) {
          return (...args: unknown[]) => extend(apply(target, property, args), exposeValue);
        }
        if (property === "not") {
          return extend(target["not"], exposeValue);
        }
        const member: unknown = Reflect.get(target, property, target);
        if (typeof member !== "function") {
          return member;
        }
        return (...args: unknown[]) => {
          const result = member.apply(target, args);
          if (result === target) {
            return proxy;
          }
          return isChain(result) ? extend(result, exposeValue) : result;
        };
      },
    });
    return proxy;
  };

  const chainOf = (make: (subject: unknown, options?: unknown) => Chain, exposeValue: boolean) => (subject: unknown, options?: unknown): Chain =>
    names.length === 0 && !exposeValue ? make(subject, options) : extend(make(subject, options), exposeValue);

  const isSoft = mode === "soft";
  // In a soft node a chain is made where the invocation collects; in a hard one `collect` runs it as it is, and a soft chain
  // takes its place from the enclosing `ensure.all` block or the step, as the imported `ensure.soft` does.
  const softChain = (subject: unknown, options?: unknown): Chain => host.collect(() => baseEnsure.soft(subject, options as never) as Chain);
  const softEventually = ((producer: never, options: never) => host.collect(() => baseEnsure.soft.eventually(producer, options))) as typeof baseEnsure.soft.eventually;
  const soft = Object.assign(chainOf(softChain, false), { eventually: softEventually });
  const ensure = Object.assign(
    isSoft ? chainOf(softChain, true) : chainOf(baseEnsure as never, false),
    { soft, all: baseEnsure.all, eventually: isSoft ? softEventually : baseEnsure.eventually },
    facets
  );

  /** `is.<matcher>(...args)` is a value for the expected side of `toEqual`: it stands for whatever passes the matcher. */
  const own: Record<string, (...args: unknown[]) => unknown> = {};
  for (const name of names) {
    const matcher = matchers[name] as MatcherImpl;
    own[name] = (...args: unknown[]) => {
      const call = `is.${callOf(name, args)}`;
      // What the last failed match said, so the diff that prints this value says why it did not match.
      let reason: string | undefined;
      const shown = (): string => (reason === undefined ? call : `${call} [${reason}]`);
      return {
        $$typeof: JEST_ASYMMETRIC,
        asymmetricMatch: (actual: unknown): boolean => {
          const outcome = matcher.check(actual, ...args);
          if (outcome instanceof Promise) {
            // The matcher started its work already: observe a rejection, so the diagnostic below is the only failure.
            outcome.catch(() => undefined);
            throw invalid(
              `is.${name}(...) is used inside toEqual, which is synchronous, but the matcher "${name}" is asynchronous. Use ensure(value).${name}(...) instead.`
            );
          }
          const passed = verdictOf(outcome);
          reason = passed ? undefined : messageOf(name, outcome, false);
          return passed;
        },
        toString: shown,
        toAsymmetricMatcher: shown,
        [inspect.custom]: shown,
      };
    };
  }

  return { ensure, is: Object.freeze({ ...baseIs, ...own }) };
};
