import { inspect } from "node:util";

import {
  type CustomMatcher,
  EnsureError,
  extendEnsure,
  insideAll,
  is as baseIs,
} from "@autometa/assertions";

import { invalid } from "./errors";

/**
 * The world's `ensure` and `is`. There is one assertion engine, `@autometa/assertions`: what is built here is that
 * engine with the node's additions on top, not a second implementation.
 *
 * - `ensure(subject)` is the assertions package's chain: `.not`, every built-in matcher, `resolves` and `rejects`.
 *   `ensure.soft`, `ensure.all` and `ensure.eventually` are the package's own.
 * - A matcher the node (or an ancestor) declared with `defineMatcher` is handed to the package (`extendEnsure`), so it is a
 *   method of every chain the package makes: `.not`, `each`, `map`, `pluck`, `prop`, `resolves`, `eventually`,
 *   `ensure.soft` and `ensure.all` ones too, exactly as a built-in is, and one with a built-in's name replaces it in all of
 *   them. It is also a value on `is` (`is.toBeEven()`) that `toEqual` and `toMatchObject` understand at any depth. It fails
 *   with the package's `EnsureError`, so a failure looks the same whoever defined the matcher.
 * - A facet the node declared is a member of `ensure`.
 * - The node's assertion mode makes `ensure(subject)` the engine's `ensure.soft(subject)`, made in the scope the invocation
 *   collects in (`withStep` opens an `ensure.all` scope for a soft node's step or hook): a failure is collected there, and the
 *   step or hook fails with all of them when it ends, from inside the redaction that wraps it. A block the step opened
 *   itself (`ensure.all(...)`) is the innermost scope while it runs, and reports its own failures. The imported `ensure` is
 *   not touched: a node's mode is the node's own `ensure`. A soft chain's `.value` is the subject as it stands, so the chain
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

/** Hands a promise the world made to the step, which waits for it and fails with what it rejected with. */
type Track = (pending: Promise<unknown>) => void;

/**
 * The chain with `.value` readable. A soft chain of the package hides it (a failed check does not narrow the subject), and a
 * soft node's chain reads as the hard one does, so the value is read through `tap`, which every chain offers.
 */
const withValue = (chain: Chain, track: Track): Chain => {
  const proxy: Chain = new Proxy(chain, {
    get(target, property) {
      if (property === "value") {
        let current: unknown;
        target["tap"]((subject: unknown) => {
          current = subject;
        });
        return current;
      }
      if (property === "not") {
        return withValue(target["not"], track);
      }
      // `resolves` and `rejects` are views whose matchers resolve to a chain: that chain is wrapped too, so `.value` on the
      // awaited result is the resolved subject, as it is in a hard node.
      if (property === "resolves" || property === "rejects") {
        return asyncView(Reflect.get(target, property, target), track);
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
        return isChain(result) ? withValue(result, track) : result;
      };
    },
  });
  return proxy;
};

/**
 * The `resolves` or `rejects` view of a chain, with each matcher's promise resolving to a chain that `withValue` wraps. The
 * view's failures are collected by the engine as they are; only the chain it resolves to changes. The promise is handed to
 * `track`, so the step waits for it, and a crash in it fails the step, as an un-awaited view's would not.
 */
const asyncView = (view: unknown, track: Track): unknown => {
  if (typeof view !== "object" || view === null) {
    return view;
  }
  return new Proxy(view, {
    get(target, property) {
      const member: unknown = Reflect.get(target, property, target);
      if (property === "not") {
        return asyncView(member, track);
      }
      if (typeof member !== "function") {
        return member;
      }
      return (...args: unknown[]) => {
        const result: unknown = (member as (...rest: unknown[]) => unknown).apply(target, args);
        if (!(result instanceof Promise)) {
          return isChain(result) ? withValue(result, track) : result;
        }
        const wrapped = result.then((settled) => (isChain(settled) ? withValue(settled, track) : settled));
        // Observed on a side branch from now on, so a rejection the step has not reached yet is not unhandled; the step
        // still sees it when it ends, through `track`.
        wrapped.catch(() => undefined);
        track(wrapped);
        return wrapped;
      };
    },
  });
};

export const buildAssertions = (
  matchers: Readonly<Record<string, MatcherImpl>>,
  facets: Readonly<Record<string, object>>,
  mode: "hard" | "soft",
  host: AssertionsHost
): WorldAssertions => {
  const names = Object.keys(matchers);

  /**
   * A node's matcher as the assertions package runs it: told the subject, whether the chain is negated and its label, and
   * failing by throwing. The package puts it on every chain it makes, so it is hard, soft, collected, negated, awaited and
   * repeated exactly as a built-in one is. An asynchronous check gives the package a promise, and the package waits for it
   * where the chain's failures are collected (an `ensure.all` block, which then returns a promise) or hands it to `track`
   * (the step waits for it before it ends).
   */
  const adapted: Record<string, CustomMatcher> = {};
  for (const name of names) {
    const matcher = matchers[name] as MatcherImpl;
    adapted[name] = (subject, context, ...args) => {
      const judge = (outcome: unknown): void => {
        if (verdictOf(outcome) === context.isNot) {
          throw failureOf(name, args, subject, context.isNot, context.label, messageOf(name, outcome, context.isNot));
        }
      };
      const outcome = matcher.check(subject, ...args);
      return outcome instanceof Promise ? outcome.then(judge) : judge(outcome);
    };
  }
  const engine = extendEnsure({ matchers: adapted, track: (verdict) => host.track(verdict) });

  const track: Track = (pending) => host.track(pending);
  const isSoft = mode === "soft";
  // The scope a chain of a soft node is made in: the block the step opened, when it is inside one (it is the innermost
  // scope and reports its own failures), else the one the invocation collects in. A hard node's chains take their sink
  // from the block or the step, as the imported `ensure.soft` does.
  const scoped = <R>(make: () => R): R => (insideAll() ? make() : host.collect(make));
  const softChain = (subject: unknown, options?: unknown): Chain => scoped(() => engine.soft(subject, options as never) as Chain);
  const softEventually = ((producer: never, options: never) => scoped(() => engine.soft.eventually(producer, options))) as typeof engine.soft.eventually;
  const soft = Object.assign(softChain, { eventually: softEventually });
  const hardChain = (subject: unknown, options?: unknown): Chain => engine(subject, options as never) as Chain;
  const ensure = Object.assign(
    isSoft ? (subject: unknown, options?: unknown): Chain => withValue(softChain(subject, options), track) : hardChain,
    { soft, all: engine.all, eventually: isSoft ? softEventually : engine.eventually },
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
