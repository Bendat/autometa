import { EnsureError, type EnsureErrorDetails } from "./assertion-error";
import {
  type FailureDetails,
  type MatcherContext,
  type MatcherState,
} from "./core/context";
import {
  assertArrayContaining,
  assertContainEqual,
  assertHasLength,
  assertIterableContaining,
  assertObjectContaining,
  assertToMatchObject,
  type LengthRange,
} from "./matchers/collections";
import {
  assertToBeEmpty,
  assertToBeSorted,
  assertToContainExactly,
  assertToContainInOrder,
  assertToHaveUniqueItems,
  assertToSatisfyAll,
  assertToSatisfyAny,
  type ItemKey,
} from "./matchers/collection-checks";
import {
  assertToBeAfter,
  assertToBeBefore,
  assertToBeBetween,
  assertToBeSameDay,
  assertToBeWithin,
  type DateLike,
  type DateTolerance,
} from "./matchers/dates";
import {
  assertToBeEmail,
  assertToBeJSON,
  assertToBeURL,
  assertToBeUUID,
  assertToEndWith,
  assertToEqualIgnoringCase,
  assertToEqualIgnoringWhitespace,
  assertToMatchLines,
  assertToStartWith,
  type LineExpectation,
} from "./matchers/text";
import { assertToBe, assertToEqual, assertToStrictEqual } from "./matchers/equality";
import { assertToBeInstanceOf } from "./matchers/instance";
import { assertToHaveProperty, type PropertyPath } from "./matchers/property";
import { assertToContain, assertToMatch, type ContainOptions } from "./matchers/string";
import { assertRejectsToThrow, assertToThrow, type ThrowMatcher } from "./matchers/throws";
import {
  assertToBeDefined,
  assertToBeNull,
  assertToBeUndefined,
} from "./matchers/nullish";
import {
  assertToBeCloseTo,
  assertToBeGreaterThan,
  assertToBeGreaterThanOrEqual,
  assertToBeLessThan,
  assertToBeLessThanOrEqual,
} from "./matchers/numeric";
import { assertTableMatches } from "./matchers/table";
import { assertToBeTypeOf } from "./matchers/type-of";
import type { DeepPartialExpected, Matcher } from "./is";
import { collectingChain } from "./soft/collecting-chain";
import { all, currentAllCollector, hardSink, softSink, type Collector, type FailureSink } from "./soft/scope";
import {
  createEventuallyChain,
  type EventuallyHost,
  type EventuallyOptions,
} from "./async/eventually";
import { createResolvesView } from "./async/resolves";
import { MatcherDefinitionError } from "./matcher-error";
import { trackAsync } from "./async/tracking";
import { assertToBeFalsy, assertToBeTruthy } from "./matchers/truthiness";

export interface EnsureOptions {
  readonly label?: string;
}

export interface EnsureEachOptions<T> {
  readonly label?: string | ((details: { readonly index: number; readonly value: T }) => string);
}

export interface EnsureTapContext<Negated extends boolean> {
  readonly isNot: Negated;
  readonly label?: string;
}

/** What a custom matcher is told besides the subject: whether the chain is negated, and its label. */
export interface CustomMatcherContext {
  readonly isNot: boolean;
  readonly label?: string;
}

/**
 * A matcher added with `extendEnsure`. It receives the subject, the context and the call's arguments, and fails by
 * throwing an `EnsureError` (what a built-in matcher does). It honours `context.isNot` itself: the chain does not invert
 * its verdict. It may return a promise, for a verdict that is not ready yet.
 */
export type CustomMatcher = (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  subject: any,
  context: CustomMatcherContext,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ...args: any[]
) => void | PromiseLike<unknown>;

/** What `extendEnsure` takes. */
export interface EnsureExtension {
  /** Matchers added to every chain. A matcher with the name of a built-in replaces it. */
  readonly matchers: Readonly<Record<string, CustomMatcher>>;
  /**
   * Where the verdict of an asynchronous matcher goes when it started outside every `ensure.all` block: the host
   * waits for it (a step waits before it ends). Without it, such a matcher outside a block is an error.
   */
  readonly track?: (verdict: Promise<unknown>) => void;
}

/** What a chain carries to the chains it makes (`not`, `map`, `each`, `pluck`, `prop`, `resolves`, `eventually`). */
interface ChainOrigin {
  readonly ext?: EnsureExtension;
  /** The `ensure.all` block the chain was made in: the verdict of an asynchronous matcher belongs to it. */
  readonly collector?: Collector;
  /**
   * Set on a chain a view (`resolves`, `eventually`) made to run the matcher it was called with: the view waits for the
   * verdicts of that call itself. Once it has, the owner is closed, and the chain (and the ones made from it) is ordinary.
   */
  readonly view?: ViewOwner;
  /**
   * Set on the chains a callback is given by a matcher that needs each element's verdict before it goes on to the next
   * (`toSatisfyAll`, `toSatisfyAny`): the name of that matcher. An asynchronous custom matcher cannot be used there.
   */
  readonly syncOnly?: string;
  /**
   * Where the failures of a soft chain go when it is not inside a block (the running step): an asynchronous verdict
   * is recorded there, in the place the call had, and the host waits for it.
   */
  readonly sink?: FailureSink;
}

/** The verdicts a view is waiting for, until it has taken them. */
interface ViewOwner {
  open: boolean;
  readonly verdicts: Promise<unknown>[];
}

type EnsureTypeOf =
  | "string"
  | "number"
  | "boolean"
  | "bigint"
  | "symbol"
  | "undefined"
  | "object"
  | "function";

type TypeOfResult<T extends EnsureTypeOf> = T extends "string"
  ? string
  : T extends "number"
    ? number
    : T extends "boolean"
      ? boolean
      : T extends "bigint"
        ? bigint
        : T extends "symbol"
          ? symbol
          : T extends "undefined"
            ? undefined
            : T extends "function"
              ? (...args: never[]) => unknown
              : T extends "object"
                ? object | null
                : never;

type NarrowByTypeOf<T, Expected extends EnsureTypeOf> = [
  Extract<T, TypeOfResult<Expected>>,
] extends [never]
  ? TypeOfResult<Expected>
  : Extract<T, TypeOfResult<Expected>>;

/** What a matcher proved the subject to be: the part of `T` that is `U`, or `U` itself for an `unknown` subject. */
type NarrowTo<T, U> = [Extract<T, U>] extends [never] ? U : Extract<T, U>;

/** The elements of an array subject (`unknown` for anything else). */
export type ElementOf<T> = NonNullable<T> extends readonly (infer E)[] ? E : unknown;

/**
 * What `toSatisfyAll` and `toSatisfyAny` run on each element: a matcher value that accepts the
 * element's type (`is.any(String)`), or a function that gets the element's chain and its index.
 * The function passes by not throwing: an assertion that fails is the element's failure, and
 * the failure's own message is shown. Returning `false` fails the element too. The chain is
 * always hard, whatever the outer chain is.
 */
export type SatisfyCheck<E> =
  | Matcher<unknown extends E ? never : E>
  | ((element: EnsureChainInternal<E, false>, index: number) => unknown);

/**
 * What `toSatisfyAny` runs on each element. Like `SatisfyCheck`, but any matcher value is
 * accepted whatever the element type: `ensure([1, "a"]).toSatisfyAny(is.any(String))` asks
 * whether some element is a string, so a matcher for one member of a union is the point.
 */
export type SatisfyAnyCheck<E> =
  | Matcher<never>
  | ((element: EnsureChainInternal<E, false>, index: number) => unknown);

/** Where `toBeSorted` and `toHaveUniqueItems` read an element's key: a property name or a function. */
export type ElementKey<E> = (E extends object ? keyof E : never) | ((element: E) => unknown);

export interface SortedOptionsOf<E> {
  /** Compare this key of each element instead of the element itself. */
  readonly by?: ElementKey<E>;
  /** `"asc"` (the default) or `"desc"`. Equal neighbours are fine either way. */
  readonly order?: "asc" | "desc";
}

export interface UniqueOptionsOf<E> {
  /** Compare this key of each element instead of the element itself. */
  readonly by?: ElementKey<E>;
}

type NarrowToArray<T> = [Extract<T, readonly unknown[]>] extends [never]
  ? readonly unknown[]
  : Extract<T, readonly unknown[]>;

/**
 * Widens literal primitives to their base primitive so that comparisons against
 * runtime values (a `string` step argument, a `number` status) type-check when
 * the received value is a literal union. Object types are left untouched so
 * `toBe` keeps rejecting mismatched object shapes.
 */
export type WidenPrimitive<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends boolean
      ? boolean
      : T extends bigint
        ? bigint
        : T;

/**
 * A feature table as the table matchers read it: the step's `DataTable` fits. Its cells are
 * text, so they are compared with the subject's strings, numbers and booleans as text.
 */
export interface TextTable {
  raw(): readonly (readonly string[])[];
  hashes(): readonly Record<string, string>[];
}

/**
 * What `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows` accept for a subject
 * whose rows are `Row`: the step's table (compared as text), or rows built in code, whose cells
 * are compared by value and may be matcher values (`is.stringMatching(...)`). A field the row
 * type does not have, or a matcher of the wrong type, does not compile.
 */
export type ExpectedTable<Row> =
  | TextTable
  | { hashes(): readonly DeepPartialExpected<Row>[] }
  | readonly DeepPartialExpected<Row>[];

/** The table matchers need an array of rows as the subject; anything else asks for one. */
export type TableArgument<T, Name extends string> = T extends readonly (infer Row)[]
  ? ExpectedTable<Row>
  : `${Name} needs an array of rows as the subject`;

type Falsy = false | 0 | 0n | "" | null | undefined;

type Toggle<Negated extends boolean> = Negated extends true ? false : true;

/**
 * Async counterpart of the throw matchers, reached via `ensure(...).rejects`.
 * Inherits `.not` from the chain it was taken from: `ensure(p).not.rejects.toThrow()`
 * asserts that the promise does NOT reject.
 */
export interface EnsureRejectsInternal<T, Negated extends boolean, Soft extends boolean = false> {
  toThrow(
    matcher?: Error | string | RegExp
  ): Promise<Next<T, Negated extends true ? T : unknown, Negated, Soft>>;
  toThrow<Ctor extends abstract new (...args: never[]) => unknown>(
    matcher: Ctor
  ): Promise<Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft>>;
}

/**
 * The matchers of a chain that `resolves` and `ensure.eventually` offer, each returning a
 * promise of the chain. Navigation (`map`, `prop`, `each`, ...) and `tap` stay on the
 * synchronous chain: await the value first, then walk it.
 */
type AsyncMatcherName = Exclude<
  keyof ChainMethods<unknown, false, false>,
  "not" | "tap" | "map" | "each" | "pluck" | "prop" | "rejects" | "resolves"
>;

type AsyncOf<F> = F extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never;

/**
 * Matchers with their own type parameters or overloads: written out, so that what they prove
 * still narrows (`infer` would erase the type parameters and keep only the last overload).
 */
interface GenericAsyncMatchers<T, Negated extends boolean, Soft extends boolean> {
  toBeTypeOf<Expected extends EnsureTypeOf>(
    expected: Expected
  ): Promise<Next<T, Negated extends true ? T : NarrowByTypeOf<T, Expected>, Negated, Soft>>;
  toEqual<Expected = unknown>(expected: Expected): Promise<ChainOf<T, Negated, Soft>>;
  toStrictEqual<Expected = unknown>(expected: Expected): Promise<ChainOf<T, Negated, Soft>>;
  toBeObjectContaining<Shape extends Record<PropertyKey, unknown>>(
    shape: Shape
  ): Promise<ChainOf<T, Negated, Soft>>;
  toMatchObject<Expected extends object>(expected: Expected): Promise<ChainOf<T, Negated, Soft>>;
  toBeInstanceOf(
    ctor: ArrayConstructor
  ): Promise<Next<T, Negated extends true ? T : NarrowToArray<T>, Negated, Soft>>;
  toBeInstanceOf<Ctor extends abstract new (...args: never[]) => unknown>(
    ctor: Ctor
  ): Promise<Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft>>;
  toThrow(
    matcher?: Error | string | RegExp
  ): Promise<Next<T, Negated extends true ? T : unknown, Negated, Soft>>;
  toThrow<Ctor extends abstract new (...args: never[]) => unknown>(
    matcher: Ctor
  ): Promise<Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft>>;
}

/** Every matcher of a chain over `T`, awaited: the matchers `resolves` and `eventually` share. */
export type AsyncMatchers<T, Negated extends boolean, Soft extends boolean> = Omit<
  { [K in AsyncMatcherName]: AsyncOf<ChainMethods<T, Negated, Soft>[K]> },
  keyof GenericAsyncMatchers<T, Negated, Soft>
> &
  GenericAsyncMatchers<T, Negated, Soft>;

type ResolvedValue<T> = T extends (...args: never[]) => infer R ? Awaited<R> : Awaited<T>;

/**
 * `ensure(promise).resolves`: awaits the promise, then checks its value with any matcher. A
 * promise that rejects fails the check, with or without `.not`.
 */
export type ResolvesChain<V, Negated extends boolean, Soft extends boolean = false> = AsyncMatchers<
  V,
  Negated,
  Soft
> & { readonly not: ResolvesChain<V, Toggle<Negated>, Soft> };

type ResolvesOf<T, Negated extends boolean, Soft extends boolean> = unknown extends T
  ? ResolvesChain<unknown, Negated, Soft>
  : [T] extends [PromiseLike<unknown> | ((...args: never[]) => unknown)]
    ? ResolvesChain<ResolvedValue<T>, Negated, Soft>
    : "resolves needs a promise, or a function returning one, as the subject";

/**
 * What `ensure.eventually(producer, options)` returns: every matcher, retried until it passes.
 * A failure is collected by `ensure.soft.eventually` and by an enclosing `ensure.all`. Like a
 * soft chain it has no `.value`.
 */
export type EventuallyChain<T, Negated extends boolean = false> = AsyncMatchers<
  T,
  Negated,
  true
> & { readonly not: EventuallyChain<T, Toggle<Negated>> };

export type EventuallyProducer<T> = () => T | PromiseLike<T>;

type ChainOf<T, Negated extends boolean, Soft extends boolean> = Soft extends true
  ? SoftChainInternal<T, Negated>
  : EnsureChainInternal<T, Negated>;

/**
 * The chain a matcher returns. A hard chain narrows to what the matcher proved; a soft chain
 * cannot (a failed soft check does not throw), so it keeps the subject type it started with.
 */
type Next<Original, Narrowed, Negated extends boolean, Soft extends boolean> = Soft extends true
  ? SoftChainInternal<Original, Negated>
  : EnsureChainInternal<Narrowed, Negated>;

interface ChainMethods<T, Negated extends boolean, Soft extends boolean> {
  readonly not: ChainOf<T, Toggle<Negated>, Soft>;
  tap(
    fn: (value: T, context: EnsureTapContext<Negated>) => void
  ): ChainOf<T, Negated, Soft>;
  map<U, Arr extends readonly unknown[]>(
    this: ChainMethods<Arr, Negated, Soft>,
    selector: (value: Arr[number], index: number, array: Arr) => U,
    options?: EnsureOptions
  ): ChainOf<U[], Negated, Soft>;
  each<Arr extends readonly unknown[]>(
    this: ChainMethods<Arr, Negated, Soft>,
    fn: (value: ChainOf<Arr[number], Negated, Soft>, index: number) => void,
    options?: EnsureEachOptions<Arr[number]>
  ): ChainOf<Arr, Negated, Soft>;
  pluck<Arr extends readonly object[], K extends keyof Arr[number]>(
    this: ChainMethods<Arr, Negated, Soft>,
    key: K,
    options?: EnsureOptions
  ): ChainOf<Array<Arr[number][K]>, Negated, Soft>;
  prop<Obj extends object, K extends keyof Obj>(
    this: ChainMethods<Obj, Negated, Soft>,
    key: K,
    options?: EnsureOptions
  ): ChainOf<Obj[K], Negated, Soft>;
  toBeTypeOf<Expected extends EnsureTypeOf>(
    expected: Expected
  ): Next<T, Negated extends true ? T : NarrowByTypeOf<T, Expected>, Negated, Soft>;
  toBe(expected: WidenPrimitive<T>): ChainOf<T, Negated, Soft>;
  /**
   * Deep equality. The expected value may hold matcher values (`is.any(String)`,
   * `is.objectContaining(...)`, ...) at any depth. To have it checked against the subject's
   * type, name the type: `toEqual<DeepExpected<Order>>({ ... })`.
   */
  toEqual<Expected = unknown>(expected: Expected): ChainOf<T, Negated, Soft>;
  toStrictEqual<Expected = unknown>(expected: Expected): ChainOf<T, Negated, Soft>;
  toBeDefined(): Next<T, Negated extends true ? T : NonNullable<T>, Negated, Soft>;
  toBeUndefined(): Next<T, Negated extends true ? T : undefined, Negated, Soft>;
  toBeNull(): Next<T, Negated extends true ? T : null, Negated, Soft>;
  toBeTruthy(): Next<T, Negated extends true ? T : Exclude<T, Falsy>, Negated, Soft>;
  toBeFalsy(): ChainOf<T, Negated, Soft>;
  toBeGreaterThan(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft
  >;
  toBeGreaterThanOrEqual(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft
  >;
  toBeLessThan(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft
  >;
  toBeLessThanOrEqual(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft
  >;
  toBeCloseTo(expected: number, precision?: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft
  >;
  toBeInstanceOf(
    ctor: ArrayConstructor
  ): Next<T, Negated extends true ? T : NarrowToArray<T>, Negated, Soft>;
  toBeInstanceOf<Ctor extends abstract new (...args: never[]) => unknown>(
    ctor: Ctor
  ): Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft>;
  toBeObjectContaining<Shape extends Record<PropertyKey, unknown>>(
    shape: Shape
  ): ChainOf<T, Negated, Soft>;
  /**
   * Recursive partial deep match (jest `toMatchObject`). Same comparison as
   * `toBeObjectContaining`, but also accepts an array as the expected value and
   * reports failures as `toMatchObject`.
   */
  toMatchObject<Expected extends object>(expected: Expected): ChainOf<T, Negated, Soft>;
  /**
   * Asserts a property exists at `path` (`"a.b[0].c"` or `["a", "b", 0, "c"]`).
   * When a second argument is given (even `undefined`) the value must deep-equal it.
   */
  toHaveProperty(
    path: PropertyPath,
    ...expected: [value?: unknown]
  ): ChainOf<T, Negated, Soft>;
  /** String: regular expression test, or substring containment for a string pattern. */
  toMatch(pattern: RegExp | string): Next<
    T,
    Negated extends true ? T : Extract<T, string>,
    Negated,
    Soft
  >;
  /**
   * String: substring containment, or with `{ ignoreCase: true }` without regard to case (strings
   * only). Other iterables: strict element containment.
   */
  toContain(item: unknown, options?: ContainOptions): Next<
    T,
    Negated extends true ? T : Extract<T, string | Iterable<unknown>>,
    Negated,
    Soft
  >;
  /**
   * Calls the received function and asserts that it throws synchronously.
   * The chain continues with the thrown error. See also `rejects.toThrow`.
   */
  toThrow(
    matcher?: Error | string | RegExp
  ): Next<T, Negated extends true ? T : unknown, Negated, Soft>;
  toThrow<Ctor extends abstract new (...args: never[]) => unknown>(
    matcher: Ctor
  ): Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft>;
  /** Async throw assertions for promises (or functions returning promises). Await the result. */
  readonly rejects: EnsureRejectsInternal<T, Negated, Soft>;
  /**
   * Awaits a promise (or a function returning one), then checks what it resolved to with any
   * matcher: `await ensure(promise).resolves.toEqual(value)`. A promise that rejects fails the
   * check. Await the result: inside a step, one that is not awaited fails the step (`AM5001`).
   */
  readonly resolves: ResolvesOf<T, Negated, Soft>;
  toBeArrayContaining(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : Extract<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  toContainEqual(expected: unknown): Next<
    T,
    Negated extends true ? T : Extract<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  toBeIterableContaining(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : Extract<T, Iterable<unknown>>,
    Negated,
    Soft
  >;
  /** The length is `n`, or within `{ min, max }` (both inclusive; give one or both). */
  toHaveLength(expected: number | LengthRange): Next<
    T,
    Negated extends true ? T : Extract<T, { length: number }>,
    Negated,
    Soft
  >;
  /**
   * Every element satisfies `check`: a matcher value, or a function that gets each element's
   * chain. The failure names each element that did not, by index, with the assertion's own
   * message. An empty array satisfies it.
   */
  toSatisfyAll(check: SatisfyCheck<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  /** At least one element satisfies `check`. The failure says why each element did not. */
  toSatisfyAny(check: SatisfyAnyCheck<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  /**
   * The array holds exactly these items, in any order, with the same duplicates. Items may be
   * matcher values. The failure lists what is missing and what is unexpected.
   */
  toContainExactly(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  /**
   * These items appear in this order; other items may sit between them. The failure names the
   * first expected item that is missing or out of place.
   */
  toContainInOrder(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  /**
   * The array is sorted, ascending unless `order: "desc"`, by the elements or by `by` (a
   * property name or a function). Numbers, bigints, strings and Dates compare. The failure
   * shows the first pair out of order.
   */
  toBeSorted(options?: SortedOptionsOf<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  /**
   * No two items are equal, or, with `by`, no two items have an equal key. The failure names
   * each item that repeats an earlier one.
   */
  toHaveUniqueItems(options?: UniqueOptionsOf<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft
  >;
  /** A string, array, Map, Set, other iterable or object with nothing in it. */
  toBeEmpty(): Next<T, T, Negated, Soft>;
  /** String: starts with `prefix`. */
  toStartWith(prefix: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft
  >;
  /** String: ends with `suffix`. */
  toEndWith(suffix: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft
  >;
  /** String: equal to `expected` once both are lower-cased. */
  toEqualIgnoringCase(expected: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft
  >;
  /** String: equal to `expected` once every run of whitespace is one space and the ends are trimmed. */
  toEqualIgnoringWhitespace(expected: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft
  >;
  /**
   * String: exactly these lines, in order. A line is the exact text, a RegExp or a matcher value
   * (`is.stringContaining("ok")`). One trailing line break is ignored.
   */
  toMatchLines(expected: readonly LineExpectation[]): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft
  >;
  /** String: parses as JSON. */
  toBeJSON(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft>;
  /** String: an RFC 9562 UUID (version 1 to 8, any letter case). */
  toBeUUID(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft>;
  /** String: an email address (`local@domain.tld`). */
  toBeEmail(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft>;
  /** String: an absolute URL with a host (or a `file:` URL). */
  toBeURL(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft>;
  /**
   * A Date, ISO 8601 string or epoch milliseconds within `{ ms | seconds | minutes }` of
   * `expected` (inclusive). The failure says by how much it is out: "2m 13s later than allowed".
   */
  toBeWithin(expected: DateLike, tolerance: DateTolerance): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft
  >;
  /** A date strictly before `expected`. Dates are `Date`s, ISO 8601 strings or epoch milliseconds. */
  toBeBefore(expected: DateLike): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft
  >;
  /** A date strictly after `expected`. */
  toBeAfter(expected: DateLike): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft
  >;
  /** A date at or after `start` and at or before `end`. */
  toBeBetween(start: DateLike, end: DateLike): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft
  >;
  /**
   * A date on the same calendar day as `expected` in `timeZone` (an IANA name; UTC by default,
   * so the result does not depend on the machine).
   */
  toBeSameDay(expected: DateLike, timeZone?: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft
  >;
  /**
   * The subject (an array of objects) has exactly the table's rows, in the table's order.
   * Only the table's columns are compared, matched to fields by name (`Reports To` reads
   * `reportsTo`; `customer.name` reads a nested field). Pass the step's table, or rows built in
   * code that may hold matcher values. A failure prints the rows as a `-` / `+` table.
   */
  toMatchTable(expected: TableArgument<T, "toMatchTable">): ChainOf<T, Negated, Soft>;
  /** Like `toMatchTable`, but the rows may come in any order. */
  toMatchTableInAnyOrder(
    expected: TableArgument<T, "toMatchTableInAnyOrder">
  ): ChainOf<T, Negated, Soft>;
  /** Every table row appears among the subject's rows, in any order; extra subject rows are fine. */
  toContainTableRows(
    expected: TableArgument<T, "toContainTableRows">
  ): ChainOf<T, Negated, Soft>;
}


/** The hard chain: a failed matcher throws, and `.value` is the subject, narrowed by what was proved. */
export interface EnsureChainInternal<T, Negated extends boolean> extends ChainMethods<T, Negated, false> {
  readonly value: T;
}

/**
 * The chain `ensure.soft(subject)` returns. Same matchers, but a failure is collected instead of
 * thrown, and there is no `.value`: after a failed check the subject is not what the chain
 * would have narrowed it to, so reading it back would hide the assertion behind a `TypeError`.
 */
export type SoftChainInternal<T, Negated extends boolean> = ChainMethods<T, Negated, true>;

export type EnsureChain<T> = EnsureChainInternal<T, false>;
export type EnsureNegatedChain<T> = EnsureChainInternal<T, true>;
/**
 * A hard chain that is negated or not, for code that is handed one and cannot tell which (a facet of the suite tree is
 * read through `ensure.<facet>` and `ensure.not.<facet>`). A check that passed proves nothing about the subject, so no
 * matcher narrows it and `.value` is the subject as it was given; `.not` is another chain of the same kind.
 */
export type EnsureEitherChain<T> = EnsureChainInternal<T, boolean>;

/** The chain `ensure.soft(subject)` returns: failures are collected, and there is no `.value`. */
export type SoftChain<T> = SoftChainInternal<T, false>;
export type SoftNegatedChain<T> = SoftChainInternal<T, true>;

/** Everything on `ensure` besides calling it. */
export interface EnsureStatics {
  /**
   * A single check whose failure is collected instead of thrown, so the next line still runs.
   * Like Playwright's `expect.soft`. A function subject works:
   * `ensure.soft(() => JSON.parse(body)).toThrow()`.
   *
   * Failures go to the innermost active scope: an enclosing `ensure.all(...)` block, else the
   * running step (the step fails when it ends, listing every failure). With neither (plain
   * unit-test code) there is nowhere to collect to, so the failure is thrown at once, like
   * a hard assertion: nothing is ever dropped silently.
   *
   * Soft chains have no `.value`.
   */
  readonly soft: SoftStatics;
  /**
   * Retries `producer` until the matcher passes, or the budget is spent:
   *
   * ```ts
   * await ensure.eventually(() => jobs.find(id), { timeout: '30s', interval: '500ms' })
   *   .toMatchObject({ status: 'completed' });
   * ```
   *
   * - `timeout` and `interval` are milliseconds or strings such as `'500ms'` and `'30s'`;
   *   `attempts` caps the tries. At least one of `timeout` and `attempts` is required.
   * - A producer that throws counts as a failed attempt.
   * - The final failure shows the last value or error, the attempt count and the elapsed time.
   * - Hard, unless it is inside `ensure.all(...)`, which collects the failure. For a soft
   *   check use `ensure.soft.eventually(...)`.
   * - Await it. Inside a step, one that is not awaited fails the step (`AM5001`).
   * - It has no `.value`.
   */
  eventually<T>(producer: EventuallyProducer<T>, options: EventuallyOptions): EventuallyChain<T>;
  /**
   * Block form: every failed assertion inside `callback`, hard `ensure(...)` and soft alike, is
   * collected, and at the end of the block one `EnsureAggregateError` lists them all in order.
   * A plain `ensure(...)` in the block is still a hard chain: its first failed check ends that chain, and the block
   * goes on at the next statement.
   * Returns the callback's value when nothing failed (a promise, for an async callback).
   */
  all<R>(callback: () => Promise<R>): Promise<R>;
  all<R>(callback: () => R): R;
}

/** `ensure.soft`: callable, with the soft form of `eventually` beside it. */
export interface SoftStatics {
  <T>(subject: T, options?: EnsureOptions): SoftChain<T>;
  /** Like `ensure.eventually`, but a failure is collected into the step (or `ensure.all` block). */
  eventually<T>(producer: EventuallyProducer<T>, options: EventuallyOptions): EventuallyChain<T>;
  /**
   * A hard chain whose failure is collected: a failed check is collected exactly as `ensure.soft` collects it, and ends
   * the chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure.
   * `.value` after checks that passed is the subject. For a host whose own `ensure` collects.
   */
  readable<T>(subject: T, options?: EnsureOptions): EnsureChain<T>;
}

export type Ensure = (<T>(value: T, options?: EnsureOptions) => EnsureChain<T>) & EnsureStatics;

const isChain = (candidate: unknown): boolean => candidate instanceof EnsureChainImpl;

function isThenable(candidate: unknown): candidate is PromiseLike<unknown> {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof (candidate as { then?: unknown }).then === "function"
  );
}

/** A built-in matcher is a method of the chain named `to` and a capital: `toBe`, `toMatchTable`. Nothing else on the chain is. */
const PUBLIC_MATCHER = /^to[A-Z]/;

/** The members every object has, which a chain cannot give another meaning. */
const OBJECT_MEMBERS = Object.getOwnPropertyNames(Object.prototype);

/**
 * The names a custom matcher cannot take, read from the chain itself so the list cannot drift from it: every member of the
 * chain that is not a public matcher (`not`, `value`, `tap`, `each`, `resolves`, the engine's own methods, ...), the chain's
 * one instance field, `state`, what every object has, and `then`, which would make a chain a promise. A public matcher
 * is not here: a custom matcher may replace one.
 */
export function reservedMatcherNames(): readonly string[] {
  const members = Object.getOwnPropertyNames(EnsureChainImpl.prototype).filter((name) => !PUBLIC_MATCHER.test(name));
  return [...new Set([...members, "state", "then", ...OBJECT_MEMBERS])].sort();
}

/** Whether a custom matcher cannot be named `name`. See `reservedMatcherNames`. */
export function isReservedMatcherName(name: string): boolean {
  return reservedMatcherNames().includes(name);
}

/** A name a chain offers as a matcher: a public one of the class, or one the extension added. */
function isMatcherName(name: string, ext?: EnsureExtension): boolean {
  if (ext !== undefined && Object.prototype.hasOwnProperty.call(ext.matchers, name)) {
    return true;
  }
  return PUBLIC_MATCHER.test(name) && typeof Object.getOwnPropertyDescriptor(EnsureChainImpl.prototype, name)?.value === "function";
}

/**
 * `ensure.all`. A block whose callback is synchronous returns a promise only when an asynchronous custom matcher started in
 * it, and that promise is tracked like `resolves` is: a step in which it was not awaited fails (`AM5001`).
 */
function block<R>(callback: () => Promise<R>): Promise<R>;
function block<R>(callback: () => R): R;
function block<R>(callback: () => R | Promise<R>): R | Promise<R> {
  let callbackIsAsync = false;
  const result = all(() => {
    const returned = callback();
    callbackIsAsync = isThenable(returned);
    return returned;
  });
  if (!callbackIsAsync && isThenable(result)) {
    return trackAsync("ensure.all", () => Promise.resolve(result), block);
  }
  return result;
}

/**
 * The `ensure` of one extension (or of none). Every chain it makes, and every chain those make, carries the extension's
 * matchers, so they are there under `.not`, `each`, `resolves` and `eventually` as the built-ins are.
 */
function createEnsure(ext: EnsureExtension | undefined): Ensure {
  const originOf = (collector: Collector | undefined, owned = false): ChainOrigin => ({
    ...(ext ? { ext } : {}),
    ...(collector ? { collector } : {}),
    ...(owned ? { view: { open: true, verdicts: [] } } : {}),
  });

  const createHardChain = <T>(value: T, options: EnsureOptions, sink?: FailureSink): EnsureChainImpl<T, false> =>
    new EnsureChainImpl<T, false>({
      value,
      negated: false,
      ...(options.label !== undefined ? { label: options.label } : {}),
      ...originOf(currentAllCollector()),
      ...(sink ? { sink } : {}),
    });

  // `owned`: a chain `eventually` runs one attempt's matcher on, which waits for the verdicts of that call.
  const hardChainOf = (value: unknown, negated: boolean, label: string | undefined, owned = false, sink?: FailureSink) =>
    new EnsureChainImpl<unknown, boolean>({
      value,
      negated,
      ...(label !== undefined ? { label } : {}),
      ...originOf(currentAllCollector(), owned),
      ...(sink ? { sink } : {}),
    });

  const ensureCall = <T>(value: T, options: EnsureOptions = {}): EnsureChain<T> => {
    const chain = createHardChain(value, options);
    const sink = hardSink();
    if (!sink) {
      return chain;
    }
    // Inside ensure.all(...): hard assertions are collected too.
    return collectingChain(chain, { sink, exposeValue: true, isChain }) as EnsureChain<T>;
  };

  const softCall = <T>(subject: T, options: EnsureOptions = {}, exposeValue = false): SoftChain<T> => {
    const sink = softSink();
    return collectingChain(createHardChain(subject, options, sink), {
      sink,
      exposeValue,
      isChain,
    }) as SoftChain<T>;
  };
  // A hard chain whose failure is collected: a failed check ends the chain, `.value` of that chain throws the failure, and
  // `.value` after checks that passed is the subject. For a host whose own `ensure` collects.
  const readable = <T>(subject: T, options: EnsureOptions = {}): EnsureChain<T> =>
    softCall(subject, options, true) as unknown as EnsureChain<T>;

  const eventuallyWith = (sink: () => FailureSink | undefined) =>
    function eventually<T>(producer: EventuallyProducer<T>, options: EventuallyOptions): EventuallyChain<T> {
      const host: EventuallyHost = {
        chainOf: hardChainOf,
        isChain,
        isMatcher: (name) => isMatcherName(name, ext),
        settled: (chain) => (chain instanceof EnsureChainImpl ? chain.takeVerdicts() : undefined),
        sink: sink(),
      };
      return createEventuallyChain(producer, options, host) as EventuallyChain<T>;
    };

  const softStatics: SoftStatics = Object.assign((subject: unknown, options?: EnsureOptions) => softCall(subject, options), {
    eventually: eventuallyWith(softSink),
    readable,
  }) as unknown as SoftStatics;

  return Object.assign(ensureCall, {
    soft: softStatics,
    eventually: eventuallyWith(hardSink),
    all: block,
  });
}

export const ensure: Ensure = createEnsure(undefined);

/**
 * An `ensure` whose chains have more matchers: the hook for a host with matchers of its own (a project's, a suite tree
 * node's). The matchers are on every chain the returned `ensure` makes, `.not`, `ensure.soft`, `ensure.all`,
 * `each`, `map`, `pluck`, `prop`, `resolves` and `eventually` included, and a matcher with the name of a built-in replaces
 * it everywhere, so a project's own `toEqual` is the one `resolves.toEqual` runs.
 *
 * A matcher is a function of the subject, the context (`isNot`, `label`) and the call's arguments. It fails by throwing an
 * `EnsureError`, and honours `isNot` itself. It may be asynchronous (return a promise): the verdict then belongs to the
 * `ensure.all` block the chain was made in, which waits for it before it reports (and so returns a promise), or, outside a
 * block, to the host's `track`. Under `resolves` and `eventually` the verdict is awaited like the matcher's own call.
 *
 * Types are not extended: a host that wants typed chains adds the matchers to the chain types itself.
 */
export function extendEnsure(extension: EnsureExtension): Ensure {
  const reserved = new Set(reservedMatcherNames());
  for (const [name, matcher] of Object.entries(extension.matchers)) {
    if (reserved.has(name)) {
      throw new MatcherDefinitionError(
        name,
        "the name belongs to the chain (it is a member the engine uses itself). Pick another name; the public matchers (`toBe`, ...) may be replaced."
      );
    }
    if (typeof matcher !== "function") {
      throw new MatcherDefinitionError(name, "a matcher is a function of the subject, the context and the call's arguments.");
    }
  }
  return createEnsure(extension);
}

/** A chain typed as what the matcher that just passed proved its subject to be. */
function narrowed<U, Negated extends boolean>(chain: unknown): EnsureChainInternal<U, Negated> {
  return chain as EnsureChainInternal<U, Negated>;
}

/** Makes the hard chain a `toSatisfyAll` callback gets: the element, labelled with its place. */
function elementChainsOf(label: string | undefined, origin: ChainOrigin, matcher: string) {
  return (element: unknown, index: number): object =>
    new EnsureChainImpl<unknown, false>({
      value: element,
      negated: false,
      label: `${label ?? "received"}[${index}]`,
      ...origin,
      syncOnly: matcher,
    });
}

class EnsureChainImpl<T, Negated extends boolean>
  implements EnsureChainInternal<T, Negated> {
  private readonly state: MatcherState<T> & { negated: Negated } & ChainOrigin;
  constructor(state: MatcherState<T> & { negated: Negated } & ChainOrigin) {
    this.state = state;
    if (state.ext) {
      for (const [name, matcher] of Object.entries(state.ext.matchers)) {
        // An own property, so a matcher with a built-in's name is the one this chain runs.
        Object.defineProperty(this, name, {
          value: (...args: unknown[]) => this.runCustom(name, matcher, args),
          enumerable: false,
          configurable: true,
          writable: true,
        });
      }
    }
  }

  /** What a chain hands to the chains it makes. */
  private get origin(): ChainOrigin {
    return {
      ...(this.state.ext ? { ext: this.state.ext } : {}),
      ...(this.state.collector ? { collector: this.state.collector } : {}),
      ...(this.state.view ? { view: this.state.view } : {}),
      ...(this.state.syncOnly ? { syncOnly: this.state.syncOnly } : {}),
      ...(this.state.sink ? { sink: this.state.sink } : {}),
    };
  }

  /** A hard chain over `value` that waits for asynchronous verdicts itself, for `resolves`. */
  private viewChain(value: unknown, negated: boolean): EnsureChainImpl<unknown, boolean> {
    return new EnsureChainImpl<unknown, boolean>({
      value,
      negated,
      ...(this.state.label !== undefined ? { label: this.state.label } : {}),
      ...this.origin,
      view: { open: true, verdicts: [] },
    });
  }

  private runCustom(name: string, matcher: CustomMatcher, args: readonly unknown[]): this {
    const outcome = matcher(
      this.state.value,
      { isNot: this.state.negated, ...(this.state.label !== undefined ? { label: this.state.label } : {}) },
      ...args
    );
    if (!isThenable(outcome)) {
      return this;
    }
    const verdict = Promise.resolve(outcome);
    // Observed now, so a failure that nobody has reached yet is not an unhandled rejection; whoever waits still sees it.
    verdict.catch(() => undefined);
    if (this.state.syncOnly !== undefined) {
      throw new TypeError(
        `${this.state.syncOnly}: the matcher "${name}" is asynchronous, so its verdict is not known when each element is checked. ` +
          "Use a synchronous matcher in the callback."
      );
    }
    if (this.state.view?.open) {
      this.state.view.verdicts.push(verdict);
    } else if (this.state.collector?.isOpen) {
      // The block waits for it. The promise it hands back is for a host that cannot wait itself; its crash is the block's.
      this.state.collector.track(verdict).catch(() => undefined);
    } else if (this.state.ext?.track) {
      // A soft chain keeps its sink: the failure is recorded there when it arrives, and the host waits until it has.
      this.state.ext.track(this.state.sink?.track ? this.state.sink.track(verdict) : verdict);
    } else {
      throw new TypeError(
        `The matcher "${name}" is asynchronous, so its verdict arrives after the call. Use it inside ensure.all(async () => ...) ` +
          "(which waits for it), or give extendEnsure a `track` function."
      );
    }
    return this;
  }

  /**
   * For the view that owns this chain: the verdicts of the asynchronous matcher it called, to wait for, or `undefined`
   * when there are none. Taking them ends the view's ownership: a matcher called on this chain, or one made from it,
   * afterwards is ordinary, and its verdict goes where the chain's failures go.
   */
  public takeVerdicts(): Promise<unknown> | undefined {
    const view = this.state.view;
    if (view === undefined) {
      return undefined;
    }
    view.open = false;
    return view.verdicts.length === 0 ? undefined : Promise.all(view.verdicts.splice(0));
  }

  public get value(): T {
    return this.state.value;
  }

  public get not(): EnsureChainInternal<T, Toggle<Negated>> {
    const toggled = (!this.state.negated) as Toggle<Negated>;
    const nextState = {
      value: this.state.value,
      negated: toggled,
      ...(this.state.label !== undefined ? { label: this.state.label } : {}),
      ...this.origin,
    };
    return new EnsureChainImpl<T, Toggle<Negated>>(
      nextState as MatcherState<T> & { negated: Toggle<Negated> }
    );
  }

  public tap(
    fn: (value: T, context: EnsureTapContext<Negated>) => void
  ): EnsureChainInternal<T, Negated> {
    fn(this.state.value, {
      isNot: this.state.negated,
      ...(this.state.label !== undefined ? { label: this.state.label } : {}),
    });
    return this;
  }

  public map<U, Arr extends readonly unknown[]>(
    this: EnsureChainInternal<Arr, Negated>,
    selector: (value: Arr[number], index: number, array: Arr) => U,
    options: EnsureOptions = {}
  ): EnsureChainInternal<U[], Negated> {
    const chain = this as unknown as EnsureChainImpl<Arr, Negated>;
    const current = chain.state.value as unknown;
    if (!Array.isArray(current)) {
      chain.fail("map", {
        message: "Expected value to be an array in order to use ensure(...).map(...)",
        actual: chain.state.value,
        expected: "array",
      });
    }

    const values = current as unknown as Arr;
    const mapped = values.map((value, index, array) =>
      selector(value as Arr[number], index, array as Arr)
    );
    const nextState = {
      value: mapped,
      negated: chain.state.negated,
      ...(options.label !== undefined
        ? { label: options.label }
        : chain.state.label !== undefined
          ? { label: chain.state.label }
          : {}),
      ...chain.origin,
    };
    return new EnsureChainImpl<U[], Negated>(
      nextState as MatcherState<U[]> & { negated: Negated }
    );
  }

  public each<Arr extends readonly unknown[]>(
    this: EnsureChainInternal<Arr, Negated>,
    fn: (value: EnsureChainInternal<Arr[number], Negated>, index: number) => void,
    options: EnsureEachOptions<Arr[number]> = {}
  ): EnsureChainInternal<Arr, Negated> {
    const chain = this as unknown as EnsureChainImpl<Arr, Negated>;
    const current = chain.state.value as unknown;
    if (!Array.isArray(current)) {
      chain.fail("each", {
        message: "Expected value to be an array in order to use ensure(...).each(...)",
        actual: chain.state.value,
        expected: "array",
      });
    }

    const values = current as unknown as Arr;
    for (let index = 0; index < values.length; index += 1) {
      const element = values[index] as Arr[number];
      const elementLabel = chain.buildEachLabel(element, index, options);
      const elementState = {
        value: element,
        negated: chain.state.negated,
        ...(elementLabel !== undefined ? { label: elementLabel } : {}),
        ...chain.origin,
      };
      fn(
        new EnsureChainImpl<Arr[number], Negated>(
          elementState as MatcherState<Arr[number]> & { negated: Negated }
        ),
        index
      );
    }

    return this;
  }

  public pluck<Arr extends readonly object[], K extends keyof Arr[number]>(
    this: EnsureChainInternal<Arr, Negated>,
    key: K,
    options: EnsureOptions = {}
  ): EnsureChainInternal<Array<Arr[number][K]>, Negated> {
    const chain = this as unknown as EnsureChainImpl<Arr, Negated>;
    const current = chain.state.value as unknown;
    if (!Array.isArray(current)) {
      chain.fail("pluck", {
        message: "Expected value to be an array in order to use ensure(...).pluck(...)",
        actual: chain.state.value,
        expected: "array",
      });
    }

    const values = current as unknown as Arr;
    const mapped = values.map((element, index) => {
      if ((typeof element !== "object" && typeof element !== "function") || element === null) {
        chain.fail("pluck", {
          message: `Expected element at index ${index} to be an object in order to pluck "${String(
            key
          )}"`,
          actual: element,
          expected: "object",
        });
      }
      return (element as Arr[number])[key] as Arr[number][K];
    });

    const nextState = {
      value: mapped,
      negated: chain.state.negated,
      ...(options.label !== undefined
        ? { label: options.label }
        : chain.state.label !== undefined
          ? { label: chain.state.label }
          : {}),
      ...chain.origin,
    };
    return new EnsureChainImpl<Array<Arr[number][K]>, Negated>(
      nextState as MatcherState<Array<Arr[number][K]>> & { negated: Negated }
    );
  }

  public prop<Obj extends object, K extends keyof Obj>(
    this: EnsureChainInternal<Obj, Negated>,
    key: K,
    options: EnsureOptions = {}
  ): EnsureChainInternal<Obj[K], Negated> {
    const chain = this as unknown as EnsureChainImpl<Obj, Negated>;
    const current = chain.state.value as unknown;
    if ((typeof current !== "object" && typeof current !== "function") || current === null) {
      chain.fail("prop", {
        message: "Expected value to be an object in order to use ensure(...).prop(...)",
        actual: chain.state.value,
        expected: "object",
      });
    }

    const nextState = {
      value: (current as Obj)[key],
      negated: chain.state.negated,
      ...(options.label !== undefined
        ? { label: options.label }
        : chain.state.label !== undefined
          ? { label: chain.state.label }
          : {}),
      ...chain.origin,
    };
    return new EnsureChainImpl<Obj[K], Negated>(
      nextState as MatcherState<Obj[K]> & { negated: Negated }
    );
  }

  public toBe(expected: WidenPrimitive<T>): EnsureChainInternal<T, Negated> {
    assertToBe<unknown>(this.createContext() as MatcherContext<unknown>, expected);
    return this;
  }

  public toEqual<Expected = unknown>(expected: Expected): EnsureChainInternal<T, Negated> {
    assertToEqual(this.createContext(), expected);
    return this;
  }

  public toStrictEqual<Expected = unknown>(
    expected: Expected
  ): EnsureChainInternal<T, Negated> {
    assertToStrictEqual(this.createContext(), expected);
    return this;
  }

  public toBeDefined(): EnsureChainInternal<Negated extends true ? T : NonNullable<T>, Negated> {
    const defined = assertToBeDefined(this.createContext());
    const next = this.state.negated ? this : this.rewrap(defined);
    return next as EnsureChainInternal<Negated extends true ? T : NonNullable<T>, Negated>;
  }

  public toBeUndefined(): EnsureChainInternal<Negated extends true ? T : undefined, Negated> {
    const result = assertToBeUndefined(this.createContext());
    const next = this.state.negated ? this : this.rewrap(result);
    return next as EnsureChainInternal<Negated extends true ? T : undefined, Negated>;
  }

  public toBeNull(): EnsureChainInternal<Negated extends true ? T : null, Negated> {
    const result = assertToBeNull(this.createContext());
    const next = this.state.negated ? this : this.rewrap(result);
    return next as EnsureChainInternal<Negated extends true ? T : null, Negated>;
  }

  public toBeTruthy(): EnsureChainInternal<Negated extends true ? T : Exclude<T, Falsy>, Negated> {
    assertToBeTruthy(this.createContext());
    return this as unknown as EnsureChainInternal<
      Negated extends true ? T : Exclude<T, Falsy>,
      Negated
    >;
  }

  public toBeFalsy(): EnsureChainInternal<T, Negated> {
    assertToBeFalsy(this.createContext());
    return this;
  }

  public toBeTypeOf<Expected extends EnsureTypeOf>(
    expected: Expected
  ): EnsureChainInternal<Negated extends true ? T : NarrowByTypeOf<T, Expected>, Negated> {
    assertToBeTypeOf(this.createContext(), expected);
    const next = this.state.negated
      ? this
      : this.rewrap(this.state.value as unknown as NarrowByTypeOf<T, Expected>);
    return next as EnsureChainInternal<
      Negated extends true ? T : NarrowByTypeOf<T, Expected>,
      Negated
    >;
  }

  public toBeGreaterThan(
    expected: number
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, number>, Negated> {
    const actual = assertToBeGreaterThan(this.createContext(), expected);
    const next = this.state.negated ? this : this.rewrap(actual as Extract<T, number>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, number>,
      Negated
    >;
  }

  public toBeGreaterThanOrEqual(
    expected: number
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, number>, Negated> {
    const actual = assertToBeGreaterThanOrEqual(this.createContext(), expected);
    const next = this.state.negated ? this : this.rewrap(actual as Extract<T, number>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, number>,
      Negated
    >;
  }

  public toBeLessThan(
    expected: number
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, number>, Negated> {
    const actual = assertToBeLessThan(this.createContext(), expected);
    const next = this.state.negated ? this : this.rewrap(actual as Extract<T, number>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, number>,
      Negated
    >;
  }

  public toBeLessThanOrEqual(
    expected: number
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, number>, Negated> {
    const actual = assertToBeLessThanOrEqual(this.createContext(), expected);
    const next = this.state.negated ? this : this.rewrap(actual as Extract<T, number>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, number>,
      Negated
    >;
  }

  public toBeCloseTo(
    expected: number,
    precision?: number
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, number>, Negated> {
    const actual = assertToBeCloseTo(this.createContext(), expected, precision);
    const next = this.state.negated ? this : this.rewrap(actual as Extract<T, number>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, number>,
      Negated
    >;
  }

  public toBeInstanceOf(
    ctor: ArrayConstructor
  ): EnsureChainInternal<Negated extends true ? T : NarrowToArray<T>, Negated>;
  public toBeInstanceOf<Ctor extends abstract new (...args: never[]) => unknown>(
    ctor: Ctor
  ): EnsureChainInternal<Negated extends true ? T : InstanceType<Ctor>, Negated>;
  public toBeInstanceOf<Ctor extends abstract new (...args: never[]) => unknown>(
    ctor: Ctor
  ): EnsureChainInternal<
    Negated extends true
      ? T
      : Ctor extends ArrayConstructor
        ? NarrowToArray<T>
        : InstanceType<Ctor>,
    Negated
  > {
    const instance = assertToBeInstanceOf(this.createContext(), ctor);
    const next = this.state.negated ? this : this.rewrap(instance);
    return next as EnsureChainInternal<
      Negated extends true
        ? T
        : Ctor extends ArrayConstructor
          ? NarrowToArray<T>
          : InstanceType<Ctor>,
      Negated
    >;
  }

  public toBeObjectContaining<Shape extends Record<PropertyKey, unknown>>(
    shape: Shape
  ): EnsureChainInternal<T, Negated> {
    assertObjectContaining(this.createContext(), shape);
    return this;
  }

  public toMatchObject<Expected extends object>(
    expected: Expected
  ): EnsureChainInternal<T, Negated> {
    assertToMatchObject(this.createContext(), expected);
    return this;
  }

  public toHaveProperty(
    path: PropertyPath,
    ...expected: [value?: unknown]
  ): EnsureChainInternal<T, Negated> {
    assertToHaveProperty(this.createContext(), path, expected.length > 0, expected[0]);
    return this;
  }

  public toMatch(
    pattern: RegExp | string
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, string>, Negated> {
    assertToMatch(this.createContext(), pattern);
    return this as unknown as EnsureChainInternal<
      Negated extends true ? T : Extract<T, string>,
      Negated
    >;
  }

  public toContain(
    item: unknown,
    options?: ContainOptions
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, string | Iterable<unknown>>, Negated> {
    assertToContain(this.createContext(), item, options);
    return this as unknown as EnsureChainInternal<
      Negated extends true ? T : Extract<T, string | Iterable<unknown>>,
      Negated
    >;
  }

  public toThrow(
    matcher?: Error | string | RegExp
  ): EnsureChainInternal<Negated extends true ? T : unknown, Negated>;
  public toThrow<Ctor extends abstract new (...args: never[]) => unknown>(
    matcher: Ctor
  ): EnsureChainInternal<Negated extends true ? T : InstanceType<Ctor>, Negated>;
  public toThrow(matcher?: ThrowMatcher): unknown {
    const thrown = assertToThrow(this.createContext(), matcher);
    return this.state.negated ? this : this.rewrap(thrown);
  }

  public get rejects(): EnsureRejectsInternal<T, Negated> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const chain = this;
    return {
      // A named function, so it can say which function the user called, without `this`.
      toThrow: function toThrow(matcher?: ThrowMatcher): Promise<unknown> {
        return trackAsync(
          "rejects.toThrow",
          async () => {
            const reason = await assertRejectsToThrow(chain.createContext(), matcher);
            return chain.state.negated ? chain : chain.rewrap(reason);
          },
          toThrow
        );
      },
    } as EnsureRejectsInternal<T, Negated>;
  }

  public get resolves(): ResolvesOf<T, Negated, false> {
    return createResolvesView({
      subject: this.state.value,
      negated: this.state.negated,
      chainOf: (value, negated) => this.viewChain(value, negated),
      isMatcher: (name) => isMatcherName(name, this.state.ext),
      settled: (chain) => (chain instanceof EnsureChainImpl ? chain.takeVerdicts() : undefined),
      fail: (matcher, details) => this.fail(matcher, details),
    }) as ResolvesOf<T, Negated, false>;
  }

  public toBeArrayContaining(
    expected: readonly unknown[]
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, readonly unknown[]>, Negated> {
    const array = assertArrayContaining(this.createContext(), expected);
    const next = this.state.negated
      ? this
      : this.rewrap(array as Extract<T, readonly unknown[]>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, readonly unknown[]>,
      Negated
    >;
  }

  public toContainEqual(
    expected: unknown
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, readonly unknown[]>, Negated> {
    const array = assertContainEqual(this.createContext(), expected);
    const next = this.state.negated
      ? this
      : this.rewrap(array as Extract<T, readonly unknown[]>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, readonly unknown[]>,
      Negated
    >;
  }

  public toBeIterableContaining(
    expected: readonly unknown[]
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, Iterable<unknown>>, Negated> {
    const iterable = assertIterableContaining(this.createContext(), expected);
    const next = this.state.negated
      ? this
      : this.rewrap(iterable as Extract<T, Iterable<unknown>>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, Iterable<unknown>>,
      Negated
    >;
  }

  public toHaveLength(
    expected: number | LengthRange
  ): EnsureChainInternal<Negated extends true ? T : Extract<T, { length: number }>, Negated> {
    assertHasLength(this.createContext(), expected);
    const next = this.state.negated
      ? this
      : this.rewrap(this.state.value as Extract<T, { length: number }>);
    return next as EnsureChainInternal<
      Negated extends true ? T : Extract<T, { length: number }> ,
      Negated
    >;
  }

  public toMatchTable(
    expected: TableArgument<T, "toMatchTable">
  ): EnsureChainInternal<T, Negated> {
    assertTableMatches(this.createContext(), "toMatchTable", expected);
    return this;
  }

  public toMatchTableInAnyOrder(
    expected: TableArgument<T, "toMatchTableInAnyOrder">
  ): EnsureChainInternal<T, Negated> {
    assertTableMatches(this.createContext(), "toMatchTableInAnyOrder", expected);
    return this;
  }

  public toContainTableRows(
    expected: TableArgument<T, "toContainTableRows">
  ): EnsureChainInternal<T, Negated> {
    assertTableMatches(this.createContext(), "toContainTableRows", expected);
    return this;
  }

  public toSatisfyAll(
    check: SatisfyCheck<ElementOf<T>>
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToSatisfyAll(this.createContext(), check as never, elementChainsOf(this.state.label, this.origin, "toSatisfyAll"));
    return narrowed(this);
  }

  public toSatisfyAny(
    check: SatisfyAnyCheck<ElementOf<T>>
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToSatisfyAny(this.createContext(), check as never, elementChainsOf(this.state.label, this.origin, "toSatisfyAny"));
    return narrowed(this);
  }

  public toContainExactly(
    expected: readonly unknown[]
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToContainExactly(this.createContext(), expected);
    return narrowed(this);
  }

  public toContainInOrder(
    expected: readonly unknown[]
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToContainInOrder(this.createContext(), expected);
    return narrowed(this);
  }

  public toBeSorted(
    options?: SortedOptionsOf<ElementOf<T>>
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToBeSorted(this.createContext(), options as { by?: ItemKey; order?: "asc" | "desc" });
    return narrowed(this);
  }

  public toHaveUniqueItems(
    options?: UniqueOptionsOf<ElementOf<T>>
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToHaveUniqueItems(this.createContext(), options as { by?: ItemKey });
    return narrowed(this);
  }

  public toBeEmpty(): EnsureChainInternal<T, Negated> {
    assertToBeEmpty(this.createContext());
    return this;
  }

  public toStartWith(
    prefix: string
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToStartWith(this.createContext(), prefix);
    return narrowed(this);
  }

  public toEndWith(
    suffix: string
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToEndWith(this.createContext(), suffix);
    return narrowed(this);
  }

  public toEqualIgnoringCase(
    expected: string
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToEqualIgnoringCase(this.createContext(), expected);
    return narrowed(this);
  }

  public toEqualIgnoringWhitespace(
    expected: string
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToEqualIgnoringWhitespace(this.createContext(), expected);
    return narrowed(this);
  }

  public toMatchLines(
    expected: readonly LineExpectation[]
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToMatchLines(this.createContext(), expected);
    return narrowed(this);
  }

  public toBeJSON(): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToBeJSON(this.createContext());
    return narrowed(this);
  }

  public toBeUUID(): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToBeUUID(this.createContext());
    return narrowed(this);
  }

  public toBeEmail(): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToBeEmail(this.createContext());
    return narrowed(this);
  }

  public toBeURL(): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, string>, Negated> {
    assertToBeURL(this.createContext());
    return narrowed(this);
  }

  public toBeWithin(
    expected: DateLike,
    tolerance: DateTolerance
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, DateLike>, Negated> {
    assertToBeWithin(this.createContext(), expected, tolerance);
    return narrowed(this);
  }

  public toBeBefore(
    expected: DateLike
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, DateLike>, Negated> {
    assertToBeBefore(this.createContext(), expected);
    return narrowed(this);
  }

  public toBeAfter(
    expected: DateLike
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, DateLike>, Negated> {
    assertToBeAfter(this.createContext(), expected);
    return narrowed(this);
  }

  public toBeBetween(
    start: DateLike,
    end: DateLike
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, DateLike>, Negated> {
    assertToBeBetween(this.createContext(), start, end);
    return narrowed(this);
  }

  public toBeSameDay(
    expected: DateLike,
    timeZone?: string
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, DateLike>, Negated> {
    assertToBeSameDay(this.createContext(), expected, timeZone);
    return narrowed(this);
  }

  private createContext(): MatcherContext<T> {
    return {
      value: this.state.value,
      negated: this.state.negated,
      fail: (matcher, details) => this.fail(matcher, details),
      ...(this.state.label !== undefined ? { label: this.state.label } : {}),
    } as MatcherContext<T>;
  }

  private rewrap<U>(value: U): EnsureChainImpl<U, Negated> {
    const nextState = {
      value,
      negated: this.state.negated,
      ...(this.state.label !== undefined ? { label: this.state.label } : {}),
      ...this.origin,
    };
    return new EnsureChainImpl<U, Negated>(
      nextState as MatcherState<U> & { negated: Negated }
    );
  }

  private buildEachLabel<E>(
    value: E,
    index: number,
    options: EnsureEachOptions<E>
  ): string | undefined {
    if (typeof options.label === "function") {
      return options.label({ index, value });
    }
    const baseLabel = options.label ?? this.state.label;
    if (!baseLabel) {
      return undefined;
    }
    return `${baseLabel} (index ${index})`;
  }

  private fail(matcher: string, details: FailureDetails): never {
    const errorDetails: EnsureErrorDetails = {
      matcher,
      message: details.message,
      ...(details.actual !== undefined ? { actual: details.actual } : {}),
      ...(details.expected !== undefined ? { expected: details.expected } : {}),
      ...(this.state.label !== undefined ? { receivedLabel: this.state.label } : {}),
    };
    throw new EnsureError(errorDetails);
  }
}
