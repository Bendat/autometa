import { inspect } from "node:util";

import {
  type CustomMatcher,
  EnsureError,
  extendEnsure,
  insideAll,
  is as baseIs,
} from "@autometa/assertions";

import { MATCHER_RUN, type ContextMatcherContext, type FacetRuntime } from "./define";
import { facetMemberAbsent, invalid } from "./errors";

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
 * - A facet the node declared (`defineFacet`) is a member of `ensure`, and again of `ensure.not`. Its factory runs the first
 *   time a polarity is read, once for this world, and is given that polarity's `ensure` (negated under `not`, in the node's
 *   mode), `isNot`, the world `ensure` belongs to and that world's built-ins. A chain made by that `ensure` is typed as one of either polarity
 *   (`FacetChain`), so a facet method that returns it is typed truly under `ensure.not.<facet>` too.
 * - The node's assertion mode makes `ensure(subject)` the engine's `ensure.soft(subject)`, made in the scope the invocation
 *   collects in (`withStep` opens an `ensure.all` scope for a soft node's step or hook): a failure is collected there, and the
 *   step or hook fails with all of them when it ends, from inside the redaction that wraps it. A block the step opened
 *   itself (`ensure.all(...)`) is the innermost scope while it runs, and reports its own failures. The imported `ensure` is
 *   not touched: a node's mode is the node's own `ensure`. A soft node's `ensure` is the engine's `ensure.soft.readable`:
 *   a hard chain whose failure is collected: a failed check ends its chain and the step goes on at the next statement, and
 *   `.value` of a chain whose check failed throws that failure. The world wraps none of the engine's chains or promises.
 */

/** What a declared matcher is at run time: the `check` of `defineMatcher`. */
export interface MatcherImpl {
  readonly subject?: string;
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
  /** The signal of the step or hook that is running, which aborts when it ends; none outside one. */
  signal(): AbortSignal | undefined;
  /** When that step's or hook's timeout ends it, on `performance.now()`'s clock; none where it has no timeout. */
  deadline(): number | undefined;
  /** The world this `ensure` belongs to: what a facet's `world` is. Read when a facet is built, never before the world is. */
  world(): object;
  /** The scope of that world (`scenario`, `feature`, `worker` or `run`), which a facet's error names. */
  readonly scope: string;
}

export interface WorldAssertions {
  readonly ensure: object;
  readonly is: object;
}

/** The names `ensure` has itself, beside the call. No facet may take one of them, not even a package fixture's. */
export const ENSURE_OWN_MEMBERS: readonly string[] = ["soft", "all", "eventually", "not", "always", "world"];

/** The facet names reserved for what a package fixture brings. A facet a node declares cannot take one; a package fixture's `assertions.facets` can (`http`, which `httpClient` brings, D-101). */
export const PACKAGE_FACET_NAMES: readonly string[] = ["http"];

/** Every name a facet declared on a node cannot take: `ensure`'s own members, and the names reserved for a package fixture's facets. */
export const ENSURE_MEMBERS: readonly string[] = [...ENSURE_OWN_MEMBERS, ...PACKAGE_FACET_NAMES];

/** The members of the world a facet's context hands it itself, beside `ensure`. */
const FACET_BUILT_INS = ["is", "log", "attach", "skip", "unique", "run", "cleanup", "scenario", "feature"] as const;

/** The members of the context's objects that a world may lack, each of which says so where it is used. */
const ABSENT_MEMBERS = {
  scenario: ["name", "tags", "startedAt", "example"],
  feature: ["name", "tags", "uri"],
  unique: ["int", "id"],
} as const;

/**
 * What a facet's context has for a built-in its world does not: a stand-in that fails when it is used, not when the
 * factory takes it from the context. The others are on every world.
 */
const absentFrom = (facet: string, builtIn: (typeof FACET_BUILT_INS)[number], scope: string): unknown => {
  const fail = (member: Parameters<typeof facetMemberAbsent>[1]) => (): never => {
    throw facetMemberAbsent(facet, member, scope);
  };
  if (builtIn === "attach" || builtIn === "skip") {
    return fail(builtIn);
  }
  if (builtIn !== "scenario" && builtIn !== "feature" && builtIn !== "unique") {
    return undefined;
  }
  // `unique`'s members are functions, so taking one is harmless and calling it fails; reading one of the others fails.
  const member: PropertyDescriptor = builtIn === "unique" ? { value: fail(builtIn) } : { get: fail(builtIn) };
  return Object.freeze(Object.defineProperties({}, Object.fromEntries(ABSENT_MEMBERS[builtIn].map((key) => [key, { enumerable: true, ...member }]))));
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function";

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

/** What a check asked the failure to show in place of the subject (`actual`) and as what was expected (`expected`). */
const shownOf = (outcome: unknown): { readonly actual?: unknown; readonly expected?: unknown } =>
  typeof outcome === "object" && outcome !== null ? (outcome as { actual?: unknown; expected?: unknown }) : {};

const show = (value: unknown): string => inspect(value, { depth: 3, breakLength: Infinity, maxArrayLength: 10 });
const callOf = (name: string, args: readonly unknown[]): string => `${name}(${args.map(show).join(", ")})`;

/**
 * The subject of a failure's first line: written as a built-in writes its call, around the name the chain or the matcher
 * gave. `expect(received)` where there is none, or where the name would make the line read as a built-in's own
 * (`ensure(received)`), which `@autometa/http` takes to hold no argument of a matcher.
 */
const subjectOf = (label: string | undefined): string => {
  const call = `ensure(${label?.replace(/\s+/g, " ").trim() ?? ""})`;
  return call === "ensure()" || call.startsWith("ensure(received)") ? "expect(received)" : call;
};

/** The failure of a node's matcher, in the shape of the assertions package's own. */
const failureOf = (
  name: string,
  args: readonly unknown[],
  subject: unknown,
  negated: boolean,
  label: string | undefined,
  reason: string | undefined,
  shown: { readonly actual?: unknown; readonly expected?: unknown } = {}
): EnsureError =>
  new EnsureError({
    matcher: name,
    message: [`${subjectOf(label)}${negated ? ".not" : ""}.${callOf(name, args)}`, reason ?? `Expected value ${negated ? "not " : ""}to pass ${callOf(name, args)}`].join("\n"),
    actual: "actual" in shown ? shown.actual : subject,
    ...("expected" in shown ? { expected: shown.expected } : {}),
    ...(label !== undefined ? { receivedLabel: label } : {}),
  });

type Chain = Record<string, any>;

export const buildAssertions = (
  matchers: Readonly<Record<string, MatcherImpl>>,
  facets: Readonly<Record<string, FacetRuntime>>,
  mode: "hard" | "soft",
  host: AssertionsHost
): WorldAssertions => {
  const names = Object.keys(matchers);

  /**
   * A node's matcher as the assertions package runs it: told the subject, whether the chain is negated and its label, and
   * failing by throwing. The package puts it on every chain it makes, so it is hard, soft, collected, negated, awaited and
   * repeated exactly as a built-in one is. An asynchronous check gives the package a promise, and the package waits for it
   * where the chain's failures are collected (an `ensure.all` block, which then returns a promise) or hands it to `track`
   * (the step waits for it before it ends). The chain the call returns can be awaited, which waits for the verdict there.
   */
  const adapted: Record<string, CustomMatcher> = {};
  for (const name of names) {
    const matcher = matchers[name] as MatcherImpl;
    const own = (matcher as { readonly [MATCHER_RUN]?: CustomMatcher })[MATCHER_RUN];
    if (own) {
      // Read when the matcher is called, which is inside the step that made the call.
      adapted[name] = (subject, context, ...args) => own(subject, { ...context, signal: host.signal(), deadline: host.deadline() } as ContextMatcherContext, ...args);
      continue;
    }
    adapted[name] = (subject, context, ...args) => {
      const judge = (outcome: unknown): void => {
        if (verdictOf(outcome) === context.isNot) {
          throw failureOf(name, args, subject, context.isNot, context.label, messageOf(name, outcome, context.isNot), shownOf(outcome));
        }
      };
      const outcome = matcher.check(subject, ...args);
      // Any thenable, as the type says: its verdict is not known yet.
      return isThenable(outcome) ? Promise.resolve(outcome).then(judge) : judge(outcome);
    };
  }
  const subjects = Object.fromEntries(
    names.flatMap((name) => {
      const { subject } = matchers[name] as MatcherImpl;
      return subject === undefined ? [] : [[name, subject]];
    })
  );
  const engine = extendEnsure({ matchers: adapted, subjects, track: (verdict) => host.track(verdict) });

  const isSoft = mode === "soft";
  // The scope a chain of a soft node is made in: the block the step opened, when it is inside one (it is the innermost
  // scope and reports its own failures), else the one the invocation collects in. A hard node's chains take their sink
  // from the block or the step, as the imported `ensure.soft` does.
  const scoped = <R>(make: () => R): R => (insideAll() ? make() : host.collect(make));
  const softChain = (subject: unknown, options?: unknown): Chain => scoped(() => engine.soft(subject, options as never) as Chain);
  const softEventually = ((producer: never, options: never) => scoped(() => engine.soft.eventually(producer, options))) as typeof engine.soft.eventually;
  const soft = Object.assign(softChain, { eventually: softEventually });
  const hardChain = (subject: unknown, options?: unknown): Chain => engine(subject, options as never) as Chain;
  // A soft node's `ensure` is the engine's soft chain that reads as a hard one does (`.value` is the subject), so the engine
  // carries that through `.not`, the matchers, `resolves` and `rejects` itself, and its promises are the engine's own.
  const readableChain = (subject: unknown, options?: unknown): Chain => scoped(() => engine.soft.readable(subject, options as never) as Chain);
  const ensure = Object.assign(isSoft ? readableChain : hardChain, {
    soft,
    all: engine.all,
    eventually: isSoft ? softEventually : engine.eventually,
  });

  // A facet's `ensure`: this world's own (so it follows the node's mode and collects in the step's scope), negated under
  // `ensure.not`. `always` is the same chain with no negation, for a precondition that must hold either way.
  const positive = Object.assign((subject: unknown, options?: unknown): Chain => ensure(subject, options as never) as Chain, {
    always: (subject: unknown, options?: unknown): Chain => ensure(subject, options as never) as Chain,
  });
  const negated = Object.assign((subject: unknown, options?: unknown): Chain => (ensure(subject, options as never) as Chain)["not"], {
    always: positive.always,
  });
  const notEnsure: Record<string, unknown> = {};
  /** A facet is built when it is first read, for the polarity read: the world it needs may not exist yet when `ensure` does. */
  const lazily = (target: object, isNot: boolean): void => {
    for (const [name, facet] of Object.entries(facets)) {
      let built: object | undefined;
      Object.defineProperty(target, name, {
        enumerable: true,
        configurable: false,
        get: (): object => {
          if (built === undefined) {
            const world = host.world() as Record<string, unknown>;
            const context = { isNot, ensure: isNot ? negated : positive, world };
            for (const builtIn of FACET_BUILT_INS) {
              // Read when the factory takes it, as a step reads it from its world.
              Object.defineProperty(context, builtIn, { enumerable: true, get: () => (builtIn in world ? world[builtIn] : absentFrom(name, builtIn, host.scope)) });
            }
            const made = facet.factory(Object.freeze(context) as never);
            if ((typeof made !== "object" && typeof made !== "function") || made === null) {
              throw invalid(`The facet "${name}" returned ${show(made)}: its factory returns an object of checks, defineFacet((ctx) => ({ ...methods })).`);
            }
            built = made;
          }
          return built;
        },
      });
    }
  };
  lazily(ensure, false);
  lazily(notEnsure, true);
  Object.defineProperty(ensure, "not", { value: Object.freeze(notEnsure), enumerable: true, configurable: false });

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
          if (isThenable(outcome)) {
            // The matcher started its work already: observe a rejection, so the diagnostic below is the only failure.
            Promise.resolve(outcome).catch(() => undefined);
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
