import { EnsureError, type CustomMatcherContext } from "@autometa/assertions";
import { parameterFlagProblem, warnIgnoredFlags } from "@autometa/cucumber-expressions";

import { invalid } from "./errors";
import { refuseUnknownKeys } from "./unknown-keys";
import type { AnyMatcherDef, FacetContext, FacetDef, FacetMatcherNeed, MatcherDef, Narrowing, ParameterType } from "./types";

/** What `defineParameterType` takes in the tree: Cucumber's own shape (D-27). */
export interface ParameterTypeDefinition<N extends string, T, R = Awaited<T>> {
  readonly name: N;
  readonly regexp: RegExp | readonly RegExp[];
  /**
   * Turns the captured text into a value; it may be asynchronous. It is given the regexp's capture groups (the whole
   * match when there are none) and nothing else, and `autometa verify` calls it.
   */
  readonly transformer: (this: unknown, ...groups: string[]) => T;
  /**
   * Turns the transformer's value into the step's argument, with the scenario's world; it may be asynchronous. It runs
   * when the step runs, after its `BeforeStep` hooks, and `autometa verify`, `list` and a dry run never call it. The world
   * is `any` unless you annotate it: a parameter type is declared before the node that registers it.
   */
  readonly resolve?: (this: unknown, value: Awaited<T>, world: any) => R;
}

/** The characters Cucumber Expressions reserve in a parameter name: `{name}` could not be written with them. */
const RESERVED_NAME_CHARACTERS = ["{", "}", "(", ")", "\\", "/"];

/** The keys of a parameter type's definition (D-104): Cucumber's `useForSnippets` and `preferForRegexpMatch` are not among them. */
const PARAMETER_TYPE_KEYS = ["name", "regexp", "transformer", "resolve"] as const;

export function isTreeParameterTypeDefinition(value: unknown): value is ParameterTypeDefinition<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    "regexp" in value &&
    "transformer" in value &&
    typeof (value as { name?: unknown }).name === "string"
  );
}

/**
 * A parameter type for a node: `{name}` in an expression of the node, or of any node below it, matches
 * `regexp` and the step receives what `transformer` returns. The name is unique across the tree.
 *
 * ```ts
 * export const statusCode = defineParameterType({
 *   name: "statusCode",
 *   regexp: /\d{3}/,
 *   transformer: (text) => Number(text),
 * });
 * ```
 *
 * A type that needs the scenario adds `resolve`, which is given the transformer's value and the world. Annotate the world
 * with that of a node above the one that registers the type:
 *
 * ```ts
 * export const order = defineParameterType({
 *   name: "order",
 *   regexp: /the \w+ order/,
 *   transformer: (nickname) => nickname,
 *   resolve: (nickname, world: WorldOf<typeof base>) => world.state.orders.get(nickname),
 * });
 * export const counter = base.module("counter", { parameterTypes: [order] });
 * ```
 */
export function defineParameterType<const N extends string, T, R = Awaited<T>>(
  definition: ParameterTypeDefinition<N, T, R>
): ParameterType<N, Awaited<R>> {
  if (typeof definition !== "object" || definition === null || Array.isArray(definition)) {
    throw invalid("defineParameterType needs a definition: { name, regexp, transformer }.");
  }
  const { name, regexp, transformer, resolve } = definition;
  refuseUnknownKeys(
    typeof name === "string" ? `defineParameterType("${name}")` : "defineParameterType",
    "key",
    definition as unknown as Readonly<Record<string, unknown>>,
    PARAMETER_TYPE_KEYS
  );
  if (typeof name !== "string" || name.trim() === "") {
    throw invalid("defineParameterType needs a non-empty name.");
  }
  const bad = RESERVED_NAME_CHARACTERS.find((character) => name.includes(character));
  if (bad !== undefined) {
    throw invalid(`defineParameterType("${name}"): a name cannot contain "${bad}".`);
  }
  const patterns = Array.isArray(regexp) ? [...(regexp as readonly unknown[])] : [regexp];
  if (patterns.length === 0 || !patterns.every((pattern) => pattern instanceof RegExp)) {
    throw invalid(`defineParameterType("${name}"): regexp must be a RegExp, or a list of them.`);
  }
  const flagProblem = parameterFlagProblem(name, patterns);
  if (flagProblem) {
    throw invalid(`defineParameterType("${name}"): ${flagProblem}`);
  }
  warnIgnoredFlags(name, patterns);
  if (typeof transformer !== "function") {
    throw invalid(`defineParameterType("${name}"): transformer must be a function.`);
  }
  if (resolve !== undefined && typeof resolve !== "function") {
    throw invalid(`defineParameterType("${name}"): resolve must be a function.`);
  }
  const value = Object.freeze({
    kind: "parameterType" as const,
    name,
    regexp: Object.freeze(patterns as RegExp[]),
    transformer,
    ...(resolve !== undefined ? { resolve } : {}),
  });
  return value as unknown as ParameterType<N, Awaited<R>>;
}

/**
 * What a matcher's `check` answers: whether the value passes, and, so a failure can say why, a message. The message is
 * text, or a function of whether the check was negated (`ensure(x).not.<matcher>()`), because "x is not on the menu" is
 * the wrong thing to say when `x` was supposed not to be. It replaces the generic "Expected value to pass ..." line of
 * the failure, which keeps the received value and the matcher's name. It is never read when the check passes.
 */
export interface MatcherVerdict {
  readonly pass: boolean;
  readonly message?: string | ((negated: boolean) => string);
  /**
   * What the failure shows after `Received:`, instead of the whole subject. Return it when the subject is big or carries
   * what should not be printed: a matcher on an HTTP response returns the status, not the response with its request.
   * Only read when the check fails. Without the key the failure shows the subject; a key set to `undefined` (a missing
   * header, say) shows no `Received:` line, never the subject.
   */
  readonly actual?: unknown;
  /** What the failure shows after `Expected:`. Without it the failure has no `Expected:` line. */
  readonly expected?: unknown;
}

/** The run-time half of a matcher. */
export interface MatcherRuntime {
  readonly subject?: string;
  readonly check: (actual: unknown, ...args: any[]) => MatcherVerdict | PromiseLike<MatcherVerdict>;
}

/**
 * What a synchronous `check` returns: a verdict. This overload is tried first, so that a check typed `any` or `never` is
 * synchronous. The second member matches nothing more: it is there so that the compiler, trying this overload on an
 * asynchronous check, still types the parameter of an inline `message`.
 */
type SyncVerdict = MatcherVerdict | (MatcherVerdict & PromiseLike<MatcherVerdict>);

/**
 * A matcher for the `ensure` chain and for `is`: it appears where the subject fits `actual`'s type.
 *
 * ```ts
 * export const toBeISODate = defineMatcher({
 *   check: (actual: string) => ({ pass: !Number.isNaN(Date.parse(actual)) }),
 * });
 *
 * // A failure that says why:
 * export const toBeOnTheMenu = defineMatcher({
 *   check: (actual: string) => ({
 *     pass: MENU.includes(actual),
 *     message: (negated) => `${actual} is ${negated ? "" : "not "}on the menu (${MENU.join(", ")})`,
 *   }),
 * });
 * ```
 *
 * A matcher can say what it proves, so the chain's subject is narrowed after it passes (hard, positive chains only), and
 * what a failure shows instead of the whole subject:
 *
 * ```ts
 * interface OkNarrowing extends Narrowing { readonly to: Extract<this['subject'], { ok: true }> }
 * export const toBeOk = defineMatcher<Result, [], OkNarrowing>({
 *   check: (actual) => ({ pass: actual.ok, actual: actual.ok, expected: true }),
 * });
 * ```
 *
 * `check` may be asynchronous (return a promise). The chain can then be awaited, at that link or any later one: await
 * it, and the step waits for the verdict there and fails at that line. One that is not awaited is still waited for when the
 * step ends.
 *
 * ```ts
 * export const toBeInStock = defineMatcher({
 *   check: async (drink: string) => ({ pass: (await stockOf(drink)) > 0 }),
 * });
 * // await ensure("Latte").toBeInStock();
 * ```
 *
 * The definition exposes `check`, so one matcher's check can call another's:
 * `check: (order) => toBeInStock.check(order.drink)`.
 *
 * A matcher that says what it proves gives its verdict at once: `check` returns the verdict, not a promise of one (a
 * compile error otherwise). An asynchronous verdict arrives too late to narrow the chain's subject.
 *
 * `subject` is the noun for what the matcher checks: a failure and the assertion's record name it so, instead of `value`,
 * unless the chain names it with `ensure(x).as(...)` or `{ label }`.
 *
 * ```ts
 * export const toHaveOutcome = defineMatcher({
 *   subject: "the repair job",
 *   check: (actual: { readonly outcome: string }, expected: string) => ({ pass: actual.outcome === expected }),
 * });
 * ```
 */
export function defineMatcher<S, const A extends readonly unknown[] = [], N extends Narrowing = never>(definition: {
  subject?: string;
  check: (actual: S, ...args: A) => SyncVerdict;
}): MatcherDef<S, A, N, false>;
export function defineMatcher<S, const A extends readonly unknown[] = []>(definition: {
  subject?: string;
  check: (actual: S, ...args: A) => PromiseLike<MatcherVerdict>;
}): MatcherDef<S, A, never, true>;
export function defineMatcher<S, const A extends readonly unknown[] = []>(definition: {
  subject?: string;
  check: (actual: S, ...args: A) => MatcherVerdict | PromiseLike<MatcherVerdict>;
}): MatcherDef<S, A>;
export function defineMatcher(definition: { subject?: string; check: MatcherRuntime["check"] }): AnyMatcherDef {
  if (typeof definition?.check !== "function") {
    throw invalid("defineMatcher needs a check function: { check: (actual, ...args) => ({ pass }) }.");
  }
  refuseUnknownKeys("defineMatcher", "key", definition, ["check", "subject"], { message: "check returns the message, with its verdict" });
  const { subject, check } = definition;
  if (subject !== undefined && (typeof subject !== "string" || subject.trim() === "")) {
    throw invalid("defineMatcher's subject is the noun for what the matcher checks, a non-empty string such as \"the repair job\".");
  }
  return Object.freeze({ kind: "matcher" as const, check, ...(subject !== undefined ? { subject } : {}) }) as unknown as AnyMatcherDef;
}

/**
 * Where a matcher that needs its call's context keeps what runs it. The world runs that in place of `check`.
 * `Symbol.for`, so that a matcher made by one copy of this package runs in another (ESM and CommonJS).
 */
export const MATCHER_RUN = Symbol.for("@autometa/suite-tree/matcher-run");

/**
 * What {@link defineContextMatcher}'s `run` is told. `signal` is the running step's or hook's own: it aborts when that
 * ends, so work that repeats stops there. `deadline` is when its timeout will end it, on `performance.now()`'s clock, for
 * work that takes a time limit and no signal. There is neither outside a step or hook.
 *
 * @internal
 */
export type ContextMatcherContext = CustomMatcherContext & {
  readonly signal?: AbortSignal | undefined;
  readonly deadline?: number | undefined;
};

/**
 * An asynchronous matcher that is told what `check` is not: whether the chain is negated, its label and how to annotate
 * its record. For a package that hands the check to a library with its own negation and waiting, such as Playwright's
 * `expect`. `run` is the assertions package's own kind of matcher: it fails by throwing an `EnsureError` and honours
 * `isNot` itself. `check` still works for another matcher's `check` to call.
 *
 * @internal
 */
export function defineContextMatcher<S, const A extends readonly unknown[] = []>(
  run: (actual: S, context: ContextMatcherContext, ...args: A) => PromiseLike<void>
): MatcherDef<S, A, never, true> {
  const check = (actual: S, ...args: A): PromiseLike<MatcherVerdict> =>
    Promise.resolve(run(actual, { isNot: false }, ...args)).then(
      () => ({ pass: true }),
      (error: unknown) => {
        if (error instanceof EnsureError) {
          return { pass: false, message: error.message };
        }
        throw error;
      }
    );
  return Object.freeze({ kind: "matcher" as const, check, [MATCHER_RUN]: run }) as unknown as MatcherDef<S, A, never, true>;
}

/** The run-time half of a facet: what `defineFacet` keeps of the factory. */
export interface FacetRuntime {
  readonly factory: (context: FacetContext<any>) => object;
}

/** Whether `value` is what `defineFacet` returns: the one thing a node's `assertions.facets` takes. */
export function isFacet(value: unknown): value is FacetDef & FacetRuntime {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "facet" &&
    typeof (value as { factory?: unknown }).factory === "function"
  );
}

/**
 * A family of checks that reads like a namespace of `ensure`: `ensure.response.hasStatus(200)`. It is the only way to
 * declare one (`assertions: { facets: { response } }`). The factory runs once for each world and polarity, the first time
 * the facet is read, and is given:
 *
 * - `ensure`: the world's, already negated under `ensure.not.<facet>`, so a facet written on it needs no negation code of
 *   its own. It follows the node's mode (a soft node collects). `ensure.always` is never negated, for a precondition.
 *   Its chain proves nothing (`FacetChain`): no matcher narrows it, because under `not` a check passes when it does not
 *   hold. `ensure.always` is the plain chain, and narrows: use it for a value the facet reads back.
 * - `isNot`: whether the facet is read through `ensure.not`, for a check written by hand.
 * - `world`: the world `ensure` belongs to, typed by what the facet needs. Annotate the context with it.
 * - `log`, `attach`, `unique`, `run`, `cleanup`, `skip`, `scenario`, `feature` and `is`: that world's own, so a need says
 *   only what the suite adds.
 *
 * A second type argument of the context names the domain matchers the facet uses, and they are then on its chains:
 * `FacetContext<{}, { toBeOnTheMenu: typeof toBeOnTheMenu }>`.
 *
 * ```ts
 * export const response = defineFacet(({ ensure, world }: FacetContext<{ app: { client: Client } }>) => ({
 *   hasStatus: (code: number) => ensure(world.app.client.lastResponse.status).toBe(code),
 * }));
 * // declared as `assertions: { facets: { response } }`:
 * //   ensure.response.hasStatus(200)       passes when the status is 200
 * //   ensure.not.response.hasStatus(404)   passes when it is not 404
 * ```
 */
export function defineFacet<Need = {}, M extends object = object, Matchers = {}>(
  factory: (context: FacetContext<Need, Matchers>) => M
): FacetDef<M, Need & FacetMatcherNeed<Matchers>, Matchers> {
  if (typeof factory !== "function") {
    throw invalid("defineFacet needs a function: defineFacet((ctx) => ({ ...methods })), where ctx is { ensure, isNot, world }.");
  }
  return Object.freeze({ kind: "facet" as const, factory }) as unknown as FacetDef<M, Need & FacetMatcherNeed<Matchers>, Matchers>;
}
