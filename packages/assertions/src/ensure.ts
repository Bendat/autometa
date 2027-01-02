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
import { all, currentAllCollector, HARD_SINK, hardSink, softSink, type Collector, type FailureSink } from "./soft/scope";
import { isRecording } from "./record/recorder";
import { callSite, cutLater, recorded, recordedAsync, recordedEach, recordedGuard, unwatched, type MatcherCall } from "./record/assertion";
import {
  createEventuallyChain,
  type EventuallyHost,
  type EventuallyOptions,
} from "./async/eventually";
import { createResolvesView } from "./async/resolves";
import { MatcherDefinitionError } from "./matcher-error";
import { trackAsync } from "./async/tracking";
import { isPendingChain, markPending, settle, unlessTaken, type PendingVerdict, type Settled } from "./async/awaited";
import { assertToBeFalsy, assertToBeTruthy } from "./matchers/truthiness";

/** Options for `ensure(value, options)` and for the chains `map`, `pluck` and `prop` make. */
export interface EnsureOptions {
  /**
   * Names the subject. A failure then adds a `Received <label>:` line, and collection and table matchers name elements
   * `<label>[0]`. Default: none for `ensure`; `map`, `pluck` and `prop` keep the chain's label.
   */
  readonly label?: string;
}

/** Options for `ensure(array).each(fn, options)`. */
export interface EnsureEachOptions<T> {
  /**
   * The label of each element's chain. A string gets ` (index n)` appended; a function returns the whole label.
   * Default: the chain's own label with ` (index n)`, or no label when the chain has none.
   */
  readonly label?: string | ((details: { readonly index: number; readonly value: T }) => string);
}

/** What `tap` tells its callback about the chain. */
export interface EnsureTapContext<Negated extends boolean> {
  /** Whether the chain is negated with `.not`. */
  readonly isNot: Negated;
  /** The chain's label. Absent when it has none. */
  readonly label?: string;
}

/** What a custom matcher is told besides the subject: whether the chain is negated, and its label. */
export interface CustomMatcherContext {
  /** Whether the chain is negated with `.not`; the matcher has to invert its own verdict. */
  readonly isNot: boolean;
  /** The chain's label. Absent when it has none. */
  readonly label?: string;
  /**
   * Says more about the call for its assertion record, at once or while the verdict is still to come. For a package
   * whose matcher knows better than the call itself what its subject is called, or that hands the check to another
   * library.
   */
  readonly annotate?: (notes: AssertionNotes) => void;
}

/** What a custom matcher can say about its call for the assertion record. What is left out stays as the call had it. */
export interface AssertionNotes {
  /** The matcher's name, where the check made is another's (`toContainText` for a contains check). */
  readonly name?: string;
  /** What the subject is called. */
  readonly label?: string;
  /** What the record says was expected is written from these instead of the call's arguments. */
  readonly args?: readonly unknown[];
  /** `polled`: the check was retried here, not in the library it is usually handed to. */
  readonly mode?: "polled";
  /** How many tries a polled check took. */
  readonly attempts?: number;
  /** The library that made the check. */
  readonly delegate?: "playwright";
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
   * The noun a matcher gives its subject, by matcher name, for a chain that says none (`as` or `label`): a failure and
   * the assertion's record name it so, instead of `value`.
   */
  readonly subjects?: Readonly<Record<string, string>>;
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
  /**
   * The verdicts of the asynchronous matchers that came before on this chain, in order. A chain with any can be awaited,
   * and so can every chain it makes.
   */
  readonly pending?: readonly PendingVerdict[];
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

/** Options for `toBeSorted`. */
export interface SortedOptionsOf<E> {
  /**
   * Compare this key of each element (a property name or a function).
   *
   * @defaultValue the element itself
   */
  readonly by?: ElementKey<E>;
  /**
   * `"asc"` or `"desc"`. Equal neighbours are fine either way.
   *
   * @defaultValue `"asc"`
   */
  readonly order?: "asc" | "desc";
}

/** Options for `toHaveUniqueItems`. */
export interface UniqueOptionsOf<E> {
  /**
   * Compare this key of each element (a property name or a function).
   *
   * @defaultValue the element itself
   */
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
  /** Every row of the table, header row first. */
  raw(): readonly (readonly string[])[];
  /** Each data row as an object keyed by the headers. */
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
  /**
   * Awaits the promise (or calls the function and awaits what it returns) and checks that it rejects. `matcher` is a
   * substring or RegExp of the error message, an error instance with the same message, or an error class.
   *
   * The chain it resolves to is over the rejection reason. A failure reads `Expected promise to reject, but it resolved`
   * or `The rejected error did not match the expectation`. Under `.not` (`not.rejects`) it passes when the promise
   * resolves, or rejects with an error that does not match. A subject that is neither a promise nor a function fails
   * either way.
   *
   * @example
   * ```ts
   * await ensure(Promise.reject(new Error("out of milk"))).rejects.toThrow("milk");
   * ```
   */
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
  "not" | "as" | "tap" | "map" | "each" | "pluck" | "prop" | "rejects" | "resolves"
>;

type AsyncOf<F> = F extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never;

/**
 * Matchers with their own type parameters or overloads: written out, so that what they prove
 * still narrows (`infer` would erase the type parameters and keep only the last overload).
 */
interface GenericAsyncMatchers<T, Negated extends boolean, Soft extends boolean> {
  /**
   * `toBeTypeOf` on the resolved or polled value.
   *
   * @example
   * ```ts
   * await ensure(Promise.resolve("ready")).resolves.toBeTypeOf("string");
   * ```
   */
  toBeTypeOf<Expected extends EnsureTypeOf>(
    expected: Expected
  ): Promise<Next<T, Negated extends true ? T : NarrowByTypeOf<T, Expected>, Negated, Soft>>;
  /**
   * `toEqual` on the resolved or polled value.
   *
   * @example
   * ```ts
   * await ensure(Promise.resolve({ drink: "Latte" })).resolves.toEqual({ drink: "Latte" });
   * ```
   */
  toEqual<Expected = unknown>(expected: Expected): Promise<ChainOf<T, Negated, Soft>>;
  /**
   * `toStrictEqual` on the resolved or polled value.
   *
   * @example
   * ```ts
   * await ensure(Promise.resolve({ drink: "Latte" })).resolves.toStrictEqual({ drink: "Latte" });
   * ```
   */
  toStrictEqual<Expected = unknown>(expected: Expected): Promise<ChainOf<T, Negated, Soft>>;
  /**
   * `toBeObjectContaining` on the resolved or polled value.
   *
   * @example
   * ```ts
   * await ensure(Promise.resolve({ drink: "Latte", size: "large" })).resolves.toBeObjectContaining({ size: "large" });
   * ```
   */
  toBeObjectContaining<Shape extends Record<PropertyKey, unknown>>(
    shape: Shape
  ): Promise<ChainOf<T, Negated, Soft>>;
  /**
   * `toMatchObject` on the resolved or polled value.
   *
   * @example
   * ```ts
   * let polls = 0;
   * await ensure
   *   .eventually(() => ({ status: ++polls > 1 ? "ready" : "brewing" }), { attempts: 3, interval: "10ms" })
   *   .toMatchObject({ status: "ready" });
   * ```
   */
  toMatchObject<Expected extends object>(expected: Expected): Promise<ChainOf<T, Negated, Soft>>;
  /**
   * `toBeInstanceOf` on the resolved or polled value.
   *
   * @example
   * ```ts
   * await ensure(Promise.resolve(new Date())).resolves.toBeInstanceOf(Date);
   * ```
   */
  toBeInstanceOf(
    ctor: ArrayConstructor
  ): Promise<Next<T, Negated extends true ? T : NarrowToArray<T>, Negated, Soft>>;
  toBeInstanceOf<Ctor extends abstract new (...args: never[]) => unknown>(
    ctor: Ctor
  ): Promise<Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft>>;
  /**
   * `toThrow` on a resolved or polled function. For a rejecting promise use `rejects.toThrow`.
   *
   * @example
   * ```ts
   * const pour = () => {
   *   throw new Error("cup is full");
   * };
   * await ensure(Promise.resolve(pour)).resolves.toThrow("full");
   * ```
   */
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
> & {
  /** Negates the matcher that follows. The promise must still resolve: a rejection fails with or without `.not`. */
  readonly not: ResolvesChain<V, Toggle<Negated>, Soft>;
};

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
> & {
  /** Negates the matcher that follows: the producer is retried until the matcher fails on its value. */
  readonly not: EventuallyChain<T, Toggle<Negated>>;
};

/** The function `ensure.eventually` calls once per attempt. Throwing, or a rejected promise, is a failed attempt. */
export type EventuallyProducer<T> = () => T | PromiseLike<T>;

type PlainChain<T, Negated extends boolean, Soft extends boolean, Pending extends boolean> = Soft extends true
  ? SoftChainInternal<T, Negated, Pending>
  : EnsureChainInternal<T, Negated, Pending>;

/**
 * The chain a link returns. `Pending` is a chain that an asynchronous matcher came before: it is the same chain, every
 * later link of which is pending too, and it can be awaited, which waits for the verdicts and gives the plain chain.
 */
type ChainOf<T, Negated extends boolean, Soft extends boolean, Pending extends boolean = false> = [Pending] extends [true]
  ? PlainChain<T, Negated, Soft, true> & PromiseLike<PlainChain<T, Negated, Soft, false>>
  : PlainChain<T, Negated, Soft, false>;

/**
 * The chain a matcher returns. A hard chain narrows to what the matcher proved; a soft chain
 * cannot (a failed soft check does not throw), so it keeps the subject type it started with.
 */
type Next<Original, Narrowed, Negated extends boolean, Soft extends boolean, Pending extends boolean = false> = Soft extends true
  ? ChainOf<Original, Negated, true, Pending>
  : ChainOf<Narrowed, Negated, false, Pending>;

interface ChainMethods<T, Negated extends boolean, Soft extends boolean, Pending extends boolean = false> {
  /**
   * Negates every matcher that follows on this chain (a second `.not` undoes it), including those after `map`, `prop`,
   * `pluck`, `each` and `resolves`. A negated matcher narrows nothing. The failure header stays
   * `ensure(received).<matcher>(expected)`; the sentence under it says "not".
   *
   * A matcher that needs a kind of subject (a number, string, date or array) may still fail on the wrong kind under
   * `.not`: each matcher says which.
   *
   * @example
   * ```ts
   * ensure("Latte").not.toBe("Mocha");
   * ```
   */
  readonly not: ChainOf<T, Toggle<Negated>, Soft, Pending>;
  /**
   * Names the subject, as the `label` option of `ensure(value, { label })` does, and returns the chain: a failure and the
   * assertion's record say the name instead of `value`. Put it before `resolves`; `ensure.eventually` takes `label`.
   *
   * @example
   * ```ts
   * ensure({ state: "done" }).as("the repair job").toMatchObject({ state: "done" });
   * ```
   */
  as(label: string): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Calls `fn` with the subject and whether the chain is negated, then returns the same chain. `fn` is not a matcher:
   * `.not` does not invert what it does. An assertion that fails inside it is collected by a soft chain like any other;
   * any other error is thrown. Not available after `resolves` or `eventually`.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte" }).tap((order, { isNot }) => console.log(order.drink, isNot));
   * ```
   */
  tap(
    fn: (value: T, context: EnsureTapContext<Negated>) => void
  ): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Moves the chain to `selector` applied to each element of an array. Keeps `.not` and the label (or takes
   * `options.label`). A subject that is not an array fails, with or without `.not`; on a soft or collected chain the rest
   * of the chain is then skipped. Not available after `resolves` or `eventually`.
   *
   * @example
   * ```ts
   * ensure([{ price: 4 }, { price: 5 }]).map((item) => item.price).toEqual([4, 5]);
   * ```
   */
  map<U, Arr extends readonly unknown[]>(
    this: ChainMethods<Arr, Negated, Soft, Pending>,
    selector: (value: Arr[number], index: number, array: Arr) => U,
    options?: EnsureOptions
  ): ChainOf<U[], Negated, Soft, Pending>;
  /**
   * Runs `fn` with a chain for each element, in order, and returns the array's chain. Each element chain keeps `.not`
   * and is labelled with its index. A hard chain stops at the first failing element; `ensure.soft` runs every check on
   * every element, and in `ensure.all` a failure ends that element's chain and the next element still runs. A subject
   * that is not an array fails either way. `fn` is not awaited. Not available after `resolves` or `eventually`.
   *
   * @example
   * ```ts
   * const menu = [{ drink: "Latte", price: 4 }];
   * ensure(menu).each((item) => item.prop("price").toBeGreaterThan(0), { label: "menu item" });
   * ```
   */
  each<Arr extends readonly unknown[]>(
    this: ChainMethods<Arr, Negated, Soft, Pending>,
    fn: (value: ChainOf<Arr[number], Negated, Soft>, index: number) => void,
    options?: EnsureEachOptions<Arr[number]>
  ): ChainOf<Arr, Negated, Soft, Pending>;
  /**
   * Moves the chain to `key` of every element. Fails, with or without `.not`, when the subject is not an array or an
   * element is not an object. Keeps `.not` and the label. Not available after `resolves` or `eventually`.
   *
   * @example
   * ```ts
   * ensure([{ drink: "Latte" }, { drink: "Mocha" }]).pluck("drink").toContainExactly(["Mocha", "Latte"]);
   * ```
   */
  pluck<Arr extends readonly object[], K extends keyof Arr[number]>(
    this: ChainMethods<Arr, Negated, Soft, Pending>,
    key: K,
    options?: EnsureOptions
  ): ChainOf<Array<Arr[number][K]>, Negated, Soft, Pending>;
  /**
   * Moves the chain to one property of the subject. Fails, with or without `.not`, when the subject is not an object
   * (a missing property just gives `undefined`). Keeps `.not` and the label. Not available after `resolves` or
   * `eventually`.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte", size: "large" }).prop("size").toBe("large");
   * ```
   */
  prop<Obj extends object, K extends keyof Obj>(
    this: ChainMethods<Obj, Negated, Soft, Pending>,
    key: K,
    options?: EnsureOptions
  ): ChainOf<Obj[K], Negated, Soft, Pending>;
  /**
   * Checks `typeof subject` (so `null` and arrays are `"object"`). A failure adds `Received type: ...`. A hard chain
   * narrows to that type. Accepts any subject, under `.not` too.
   *
   * @example
   * ```ts
   * const reply: unknown = "ready";
   * const text: string = ensure(reply).toBeTypeOf("string").value;
   * ```
   */
  toBeTypeOf<Expected extends EnsureTypeOf>(
    expected: Expected
  ): Next<T, Negated extends true ? T : NarrowByTypeOf<T, Expected>, Negated, Soft, Pending>;
  /**
   * Checks identity with `Object.is`, so two equal-looking objects differ (use `toEqual`). Fails with
   * `Expected values to be strictly equal`, under `.not` with `Expected values not to be strictly equal`.
   *
   * @example
   * ```ts
   * ensure("Latte").toBe("Latte");
   * ```
   */
  toBe(expected: WidenPrimitive<T>): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Checks deep equality. A property that is `undefined` equals a missing one, and class instances compare by their
   * own properties. The expected value may hold matcher values (`is.any(String)`, ...) at any depth; name a type,
   * `toEqual<DeepExpected<Order>>(...)`, to have it checked against the subject's. Fails with
   * `Expected values to be deeply equal` and a diff; `.not` passes when they differ.
   *
   * @example
   * ```ts
   * ensure({ id: "ord_1", drink: "Latte" }).toEqual({ id: is.stringMatching(/^ord_/), drink: "Latte" });
   * ```
   */
  toEqual<Expected = unknown>(expected: Expected): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Like `toEqual`, but, at any depth, an `undefined` property differs from a missing one, a hole in an array differs
   * from `undefined`, and two objects made by different constructors differ, so a class instance never equals a plain
   * object with the same fields (as in Jest's `toStrictEqual`). A matcher value (`is.objectContaining`, ...) decides
   * for itself.
   *
   * @example
   * ```ts
   * class Order {
   *   drink = "Latte";
   * }
   * ensure(new Order()).toStrictEqual(new Order());
   * ensure(new Order()).not.toStrictEqual({ drink: "Latte" });
   * ensure({ drink: "Latte" }).not.toStrictEqual({ drink: "Latte", note: undefined });
   * ```
   */
  toStrictEqual<Expected = unknown>(expected: Expected): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Checks the subject is neither `null` nor `undefined`; a hard chain narrows to that. Fails with
   * `Value is null or undefined`; `.not` passes only for `null` or `undefined`.
   *
   * @example
   * ```ts
   * const prices = new Map([["latte", 4]]);
   * const price: number = ensure(prices.get("latte")).toBeDefined().value;
   * ```
   */
  toBeDefined(): Next<T, Negated extends true ? T : NonNullable<T>, Negated, Soft, Pending>;
  /**
   * Checks the subject is `undefined` (`null` is not). `.not` passes for any other value, `null` included.
   *
   * @example
   * ```ts
   * ensure([].at(0)).toBeUndefined();
   * ```
   */
  toBeUndefined(): Next<T, Negated extends true ? T : undefined, Negated, Soft, Pending>;
  /**
   * Checks the subject is exactly `null`. `.not` passes for any other value, `undefined` included.
   *
   * @example
   * ```ts
   * ensure("cup".match(/saucer/)).toBeNull();
   * ```
   */
  toBeNull(): Next<T, Negated extends true ? T : null, Negated, Soft, Pending>;
  /**
   * Checks `Boolean(subject)` is true. Fails with `Expected value to be truthy`; `.not` is `toBeFalsy`.
   *
   * @example
   * ```ts
   * ensure("Latte").toBeTruthy();
   * ```
   */
  toBeTruthy(): Next<T, Negated extends true ? T : Exclude<T, Falsy>, Negated, Soft, Pending>;
  /**
   * Checks `Boolean(subject)` is false. Fails with `Expected value to be falsy`; `.not` is `toBeTruthy`.
   *
   * @example
   * ```ts
   * ensure(0).toBeFalsy();
   * ```
   */
  toBeFalsy(): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Checks the number is greater than `expected`. Fails with `Expected value to be greater than <expected>`.
   * A subject or argument that is not a finite number fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(5).toBeGreaterThan(4);
   * ```
   */
  toBeGreaterThan(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the number is greater than or equal to `expected`. Fails with `Expected value to be greater than or equal to <expected>`.
   * A subject or argument that is not a finite number fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(5).toBeGreaterThanOrEqual(5);
   * ```
   */
  toBeGreaterThanOrEqual(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the number is less than `expected`. Fails with `Expected value to be less than <expected>`.
   * A subject or argument that is not a finite number fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(3).toBeLessThan(4);
   * ```
   */
  toBeLessThan(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the number is less than or equal to `expected`. Fails with `Expected value to be less than or equal to <expected>`.
   * A subject or argument that is not a finite number fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(4).toBeLessThanOrEqual(4);
   * ```
   */
  toBeLessThanOrEqual(expected: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the number is at most `10 ** -precision / 2` from `expected`. The failure shows the difference and the
   * tolerance. A subject or `expected` that is not finite, or a `precision` that is not an integer from 0 to 20, fails
   * with or without `.not`.
   *
   * @param precision - Decimal places, 2 when omitted.
   *
   * @example
   * ```ts
   * ensure(0.1 + 0.2).toBeCloseTo(0.3);
   * ```
   */
  toBeCloseTo(expected: number, precision?: number): Next<
    T,
    Negated extends true ? T : Extract<T, number>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks `subject instanceof ctor`; a hard chain narrows to the instance type. Fails with
   * `Expected value to be an instance of <name>`. `.not` passes for any value that is not one, primitives included.
   * A `ctor` that is not a function fails either way.
   *
   * @example
   * ```ts
   * ensure(new Date()).toBeInstanceOf(Date);
   * ```
   */
  toBeInstanceOf(
    ctor: ArrayConstructor
  ): Next<T, Negated extends true ? T : NarrowToArray<T>, Negated, Soft, Pending>;
  toBeInstanceOf<Ctor extends abstract new (...args: never[]) => unknown>(
    ctor: Ctor
  ): Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft, Pending>;
  /**
   * Checks the subject object contains `shape`, recursively; extra properties are ignored and matcher values work.
   * Fails with `Object does not match the provided subset` and a diff. A subject that is not an object (`null`,
   * primitives and functions) fails, but passes under `.not`.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte", size: "large" }).toBeObjectContaining({ size: "large" });
   * ```
   */
  toBeObjectContaining<Shape extends Record<PropertyKey, unknown>>(
    shape: Shape
  ): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Recursive partial deep match, as Jest's `toMatchObject`: the same comparison as `toBeObjectContaining`, typed to
   * accept an array too (matched element by element, same length). Fails with `Object does not match the provided subset`.
   * A subject that is not an object fails, but passes under `.not`; an `expected` that is not one fails either way.
   *
   * @example
   * ```ts
   * ensure([{ drink: "Latte", price: 4 }]).toMatchObject([{ drink: "Latte" }]);
   * ```
   */
  toMatchObject<Expected extends object>(expected: Expected): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Checks a property exists at `path` (`"a.b[0].c"` or `["a", "b", 0, "c"]`). With a second argument (even
   * `undefined`) the value must also deep-equal it. Fails with `Expected property "<path>" to exist` or
   * `... does not have the expected value`. `.not` passes when the property is missing, or differs from the value given,
   * and always for a `null` or `undefined` subject.
   *
   * @example
   * ```ts
   * ensure({ order: { items: [{ drink: "Latte" }] } }).toHaveProperty("order.items[0].drink", "Latte");
   * ```
   */
  toHaveProperty(
    path: PropertyPath,
    ...expected: [value?: unknown]
  ): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Checks a string against a RegExp, or contains a string. A subject that is not a string fails, but passes under
   * `.not`.
   *
   * @example
   * ```ts
   * ensure("Flat White").toMatch(/white/i);
   * ```
   */
  toMatch(pattern: RegExp | string): Next<
    T,
    Negated extends true ? T : Extract<T, string>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks a string contains a substring, or an iterable contains `item` (as `Array.prototype.includes`; for deep
   * comparison use `toContainEqual`). `{ ignoreCase: true }` is for strings. Fails with
   * `Expected value to contain the item`. A subject that is neither fails, but passes under `.not`; a non-string `item`
   * for a string subject, or `ignoreCase` on a non-string, fails either way.
   *
   * @example
   * ```ts
   * ensure("Flat White").toContain("white", { ignoreCase: true });
   * ```
   */
  toContain(item: unknown, options?: ContainOptions): Next<
    T,
    Negated extends true ? T : Extract<T, string | Iterable<unknown>>,
    Negated,
    Soft, Pending
  >;
  /**
   * Calls the subject, a function, and checks that it throws synchronously. `matcher` is a substring or RegExp of
   * the error message, an error instance with the same message, or an error class. The chain continues over the thrown
   * value. A failure reads `Expected function to throw, but it returned normally` or
   * `The thrown error did not match the expectation`. `.not` passes when nothing is thrown, or the error does not match
   * `matcher`. A subject that is not a function fails either way. A returned promise counts as returning normally: use
   * `rejects.toThrow`.
   *
   * @example
   * ```ts
   * ensure(() => JSON.parse("{")).toThrow(SyntaxError);
   * ```
   */
  toThrow(
    matcher?: Error | string | RegExp
  ): Next<T, Negated extends true ? T : unknown, Negated, Soft, Pending>;
  toThrow<Ctor extends abstract new (...args: never[]) => unknown>(
    matcher: Ctor
  ): Next<T, Negated extends true ? T : InstanceType<Ctor>, Negated, Soft, Pending>;
  /**
   * Matchers for a promise that should reject: only `toThrow`. Await the result; inside a step, one that is not
   * awaited fails the step (`AM5001`). `.not` goes before it: `ensure(promise).not.rejects.toThrow()`.
   *
   * @example
   * ```ts
   * await ensure(Promise.reject(new Error("no beans"))).rejects.toThrow(Error);
   * ```
   */
  readonly rejects: EnsureRejectsInternal<T, Negated, Soft>;
  /**
   * Awaits a promise (or calls a function and awaits what it returns), then runs any matcher on the value:
   * `await ensure(promise).resolves.toEqual(value)`. A promise that rejects fails with
   * `Expected promise to resolve, but it rejected`, with or without `.not`. `ensure.soft` and `ensure.all` collect the
   * failure. Await the result: inside a step, one that is not awaited fails the step (`AM5001`).
   *
   * @example
   * ```ts
   * await ensure(Promise.resolve(4)).resolves.not.toBe(5);
   * ```
   */
  readonly resolves: ResolvesOf<T, Negated, Soft>;
  /**
   * Checks the array holds an equal of every item of `expected`, in any order; extra elements are fine. The failure
   * lists the missing ones. A subject that is not an array fails, but passes under `.not`; `.not` otherwise needs at least
   * one item to be missing.
   *
   * @example
   * ```ts
   * ensure(["Latte", "Mocha"]).toBeArrayContaining(["Mocha"]);
   * ```
   */
  toBeArrayContaining(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : Extract<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks one element of the array is deeply equal to `expected`. Fails with `Array is missing the expected element`.
   * A subject that is not an array fails, but passes under `.not`.
   *
   * @example
   * ```ts
   * ensure([{ drink: "Latte" }]).toContainEqual({ drink: "Latte" });
   * ```
   */
  toContainEqual(expected: unknown): Next<
    T,
    Negated extends true ? T : Extract<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * `toBeArrayContaining` for any iterable (a Set, a Map's entries, ...). A subject that is not iterable fails, but
   * passes under `.not`. The iterable is read once, so a generator is used up.
   *
   * @example
   * ```ts
   * ensure(new Set(["oat", "soy"])).toBeIterableContaining(["oat"]);
   * ```
   */
  toBeIterableContaining(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : Extract<T, Iterable<unknown>>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks `.length` is `n`, or within `{ min, max }` (both inclusive; give one or both). The failure gives the
   * length, and for a range how far out it is. A subject without a numeric `length` fails, but passes under `.not`; an
   * invalid range on a subject that has one fails either way.
   *
   * @example
   * ```ts
   * ensure(["Latte", "Mocha"]).toHaveLength({ min: 1, max: 3 });
   * ```
   */
  toHaveLength(expected: number | LengthRange): Next<
    T,
    Negated extends true ? T : Extract<T, { length: number }>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks every element passes `check`: a matcher value, or a function given the element's chain and index, which
   * passes by not throwing (returning `false` also fails). The callback's chain is always hard and not negated; it must be
   * synchronous (a returned promise throws a `TypeError`). The failure names each failing element by index. An empty array
   * passes, so `.not` needs at least one element to fail. A subject that is not an array fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure([4, 5]).toSatisfyAll((price) => price.toBeGreaterThan(0));
   * ```
   */
  toSatisfyAll(check: SatisfyCheck<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks at least one element passes `check` (as for `toSatisfyAll`). The failure says why each did not. An empty
   * array never passes. `.not` requires that no element passes, and names those that did. A subject that is not an array fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure([1, "oat"]).toSatisfyAny(is.any(String));
   * ```
   */
  toSatisfyAny(check: SatisfyAnyCheck<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the array holds exactly these items, in any order, with the same duplicates; items may be matcher values.
   * The failure lists what is missing and what is unexpected. A subject that is not an array fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(["Mocha", "Latte"]).toContainExactly(["Latte", "Mocha"]);
   * ```
   */
  toContainExactly(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks these items appear in this order; others may sit between them. The failure names the first item missing or
   * out of place. An empty `expected` always passes. A subject that is not an array fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(["grind", "tamp", "brew"]).toContainInOrder(["grind", "brew"]);
   * ```
   */
  toContainInOrder(expected: readonly unknown[]): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the array is sorted, ascending unless `order: "desc"`, by its elements or by `by`. Compares numbers,
   * bigints, strings (by UTF-16 code unit) and valid Dates; other or mixed kinds fail, with or without `.not`. The failure
   * shows the first pair out of order. A subject that is not an array fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure([{ price: 5 }, { price: 4 }]).toBeSorted({ by: "price", order: "desc" });
   * ```
   */
  toBeSorted(options?: SortedOptionsOf<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks no two items (or, with `by`, their keys) are deeply equal. The failure names each repeat. `.not` requires at
   * least one repeat. A subject that is not an array fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure([{ id: 1 }, { id: 2 }]).toHaveUniqueItems({ by: "id" });
   * ```
   */
  toHaveUniqueItems(options?: UniqueOptionsOf<ElementOf<T>>): Next<
    T,
    Negated extends true ? T : NarrowTo<T, readonly unknown[]>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks a string, array, Map, Set or other iterable has nothing in it, or an object has no own enumerable string or
   * symbol properties (so a `Date` counts as empty). The failure gives the count. `null`, `undefined`, numbers, booleans
   * and functions fail, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure([]).toBeEmpty();
   * ```
   */
  toBeEmpty(): Next<T, T, Negated, Soft, Pending>;
  /**
   * Checks the string starts with `prefix`; the failure shows how it does start.
   * A subject or argument that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("Latte").toStartWith("Lat");
   * ```
   */
  toStartWith(prefix: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the string ends with `suffix`; the failure shows how it does end.
   * A subject or argument that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("order.json").toEndWith(".json");
   * ```
   */
  toEndWith(suffix: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the two strings are equal once lower-cased.
   * A subject or argument that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("LATTE").toEqualIgnoringCase("latte");
   * ```
   */
  toEqualIgnoringCase(expected: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the strings are equal once every run of whitespace is one space and the ends are trimmed. The failure shows
   * both as compared. A subject or argument that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("  Flat\n  White ").toEqualIgnoringWhitespace("Flat White");
   * ```
   */
  toEqualIgnoringWhitespace(expected: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the string has exactly these lines, in order. A line is exact text, a RegExp or a matcher value. One
   * trailing line break is ignored. The failure lists the differing lines by number. A subject that is not a string, or an
   * invalid `expected`, fails with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("Latte 4.00\nTotal 4.00\n").toMatchLines(["Latte 4.00", /^Total/]);
   * ```
   */
  toMatchLines(expected: readonly LineExpectation[]): Next<
    T,
    Negated extends true ? T : NarrowTo<T, string>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the string parses as JSON; the failure carries the parser's message.
   * A subject that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure('{"drink":"Latte"}').toBeJSON();
   * ```
   */
  toBeJSON(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft, Pending>;
  /**
   * Checks the string is an RFC 9562 UUID (version 1 to 8, or nil or max; any letter case).
   * A subject that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("123e4567-e89b-42d3-a456-426614174000").toBeUUID();
   * ```
   */
  toBeUUID(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft, Pending>;
  /**
   * Checks the string is an email address (a local part and a dotted domain); the failure says what is wrong.
   * A subject that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("ada@example.com").toBeEmail();
   * ```
   */
  toBeEmail(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft, Pending>;
  /**
   * Checks the string is an absolute URL with a host, or a `file:` URL.
   * A subject that is not a string fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("https://example.com/menu").toBeURL();
   * ```
   */
  toBeURL(): Next<T, Negated extends true ? T : NarrowTo<T, string>, Negated, Soft, Pending>;
  /**
   * Checks the subject (a Date, ISO 8601 string or epoch milliseconds) is no further than `{ ms }`, `{ seconds }` or
   * `{ minutes }` from `expected` (inclusive). The failure says by how much it is out. A tolerance that is not exactly one
   * non-negative unit fails, as does any non-date, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("2026-01-31T10:04:00Z").toBeWithin("2026-01-31T10:00:00Z", { minutes: 5 });
   * ```
   */
  toBeWithin(expected: DateLike, tolerance: DateTolerance): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the date is strictly before `expected`; the failure says how far off it is.
   * A value on either side that is not a date fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("2026-01-30").toBeBefore("2026-01-31");
   * ```
   */
  toBeBefore(expected: DateLike): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the date is strictly after `expected`; the failure says how far off it is.
   * A value on either side that is not a date fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure(new Date()).toBeAfter("2020-01-01");
   * ```
   */
  toBeAfter(expected: DateLike): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks the date is from `start` to `end`, both inclusive. `start` after `end` fails either way. A value on either side that is not a date fails, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("2026-01-15").toBeBetween("2026-01-01", "2026-01-31");
   * ```
   */
  toBeBetween(start: DateLike, end: DateLike): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks both instants fall on the same calendar day in `timeZone` (an IANA name, UTC when omitted). The failure names
   * both days. An unknown time zone fails, as does any non-date, with or without `.not`.
   *
   * @example
   * ```ts
   * ensure("2026-01-31T23:30:00Z").toBeSameDay("2026-02-01T08:00:00Z", "Europe/Paris");
   * ```
   */
  toBeSameDay(expected: DateLike, timeZone?: string): Next<
    T,
    Negated extends true ? T : NarrowTo<T, DateLike>,
    Negated,
    Soft, Pending
  >;
  /**
   * Checks an array of rows has exactly the table's rows, in its order. Only the table's columns are compared, matched
   * to fields by name (`Reports To` reads `reportsTo`; `customer.name` reads a nested field). Pass the step's table (cells
   * compared as text) or rows built in code (compared by value, matcher values allowed). The failure prints a `-` / `+`
   * table. A subject that is not an array, or a column no row has, fails with or without `.not`.
   *
   * @example
   * ```ts
   * ensure([{ drink: "Latte", price: 4 }]).toMatchTable([{ drink: "Latte" }]);
   * ```
   */
  toMatchTable(expected: TableArgument<T, "toMatchTable">): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Like `toMatchTable`, but the rows may come in any order. `.not` passes when the rows differ as a set.
   *
   * @example
   * ```ts
   * ensure([{ drink: "Latte" }, { drink: "Mocha" }]).toMatchTableInAnyOrder([{ drink: "Mocha" }, { drink: "Latte" }]);
   * ```
   */
  toMatchTableInAnyOrder(
    expected: TableArgument<T, "toMatchTableInAnyOrder">
  ): ChainOf<T, Negated, Soft, Pending>;
  /**
   * Like `toMatchTable`, but the table's rows only have to appear among the subject's, in any order. `.not` passes when
   * at least one table row is missing.
   *
   * @example
   * ```ts
   * ensure([{ drink: "Latte" }, { drink: "Mocha" }]).toContainTableRows([{ drink: "Mocha" }]);
   * ```
   */
  toContainTableRows(
    expected: TableArgument<T, "toContainTableRows">
  ): ChainOf<T, Negated, Soft, Pending>;
}


/** The hard chain: a failed matcher throws, and `.value` is the subject, narrowed by what was proved. */
export interface EnsureChainInternal<T, Negated extends boolean, Pending extends boolean = false>
  extends ChainMethods<T, Negated, false, Pending> {
  /**
   * The subject, as narrowed by the checks before. On a hard chain collected by `ensure.all`, reading it after a failed
   * check throws that failure.
   */
  readonly value: T;
}

/**
 * The chain `ensure.soft(subject)` returns. Same matchers, but a failure is collected instead of
 * thrown, and there is no `.value`: after a failed check the subject is not what the chain
 * would have narrowed it to, so reading it back would hide the assertion behind a `TypeError`.
 */
export type SoftChainInternal<T, Negated extends boolean, Pending extends boolean = false> = ChainMethods<
  T,
  Negated,
  true,
  Pending
>;

/** The chain `ensure(value)` returns: a failed matcher throws, and `.value` is the subject. */
export type EnsureChain<T, Pending extends boolean = false> = EnsureChainInternal<T, false, Pending>;
/** The hard chain after `.not`. */
export type EnsureNegatedChain<T, Pending extends boolean = false> = EnsureChainInternal<T, true, Pending>;
/**
 * A hard chain that is negated or not, for code that is handed one and cannot tell which (a facet of the suite tree is
 * read through `ensure.<facet>` and `ensure.not.<facet>`). A check that passed proves nothing about the subject, so no
 * matcher narrows it and `.value` is the subject as it was given; `.not` is another chain of the same kind.
 */
export type EnsureEitherChain<T, Pending extends boolean = false> = EnsureChainInternal<T, boolean, Pending>;

/** The chain `ensure.soft(subject)` returns: failures are collected, and there is no `.value`. */
export type SoftChain<T, Pending extends boolean = false> = SoftChainInternal<T, false, Pending>;
/** The soft chain after `.not`. */
export type SoftNegatedChain<T, Pending extends boolean = false> = SoftChainInternal<T, true, Pending>;

/** Everything on `ensure` besides calling it. */
export interface EnsureStatics {
  /**
   * `ensure.soft(subject)`: the same matchers, but a failure is collected instead of thrown and every later check still
   * runs. The chain has no `.value`. `.not` works as usual.
   *
   * Failures go to the innermost active scope: an enclosing `ensure.all(...)` block, else the running step (which fails
   * when it ends, listing every failure in one `EnsureAggregateError`). With neither (plain unit-test code, or a hook) the
   * failure is thrown at once. A failed `map`, `pluck`, `prop` or `each` guard skips the rest of that chain. Errors that
   * are not assertion failures are always thrown.
   *
   * @example
   * ```ts
   * ensure.soft(4).toBeGreaterThan(0).toBeLessThan(10);
   * ensure.soft(() => JSON.parse("{")).toThrow();
   * ```
   */
  readonly soft: SoftStatics;
  /**
   * Calls `producer` again and again until the matcher that follows passes, or the budget is spent.
   *
   * - `timeout` and `interval` are milliseconds or strings such as `'500ms'` and `'30s'`; `attempts` caps the tries. At
   *   least one of `timeout` and `attempts` is required. `interval` is one second unless given.
   * - A producer that throws, and a matcher that fails, both count as a failed attempt. With `.not` it retries until the
   *   matcher stops matching.
   * - The failure is an `EventuallyError` with the attempt count, elapsed time, last value or error and the matcher's own
   *   message.
   * - Hard, unless it is inside `ensure.all(...)`, which collects the failure. For a soft check use
   *   `ensure.soft.eventually(...)`.
   * - Await it. Inside a step, one that is not awaited fails the step (`AM5001`).
   * - It has no `.value`, and no `tap`, `map`, `each`, `pluck` or `prop`.
   *
   * @example
   * ```ts
   * let brewed = 0;
   * await ensure.eventually(() => ++brewed, { timeout: "1s", interval: "10ms" }).toBe(3);
   * ```
   *
   * @remarks The timeout is checked between attempts: a producer that never settles is not interrupted.
   */
  eventually<T>(producer: EventuallyProducer<T>, options: EventuallyOptions): EventuallyChain<T>;
  /**
   * Runs `callback` and collects every failed assertion in it, hard and soft alike, then throws one
   * `EnsureAggregateError` listing them in order (`2 assertions failed`, then each numbered).
   *
   * - A plain `ensure(...)` in the block is still a hard chain: its first failed check ends that chain, and the block goes
   *   on at the next statement.
   * - Returns the callback's value when nothing failed (a promise for an async callback).
   * - An error that is not an assertion ends the block; it is rethrown, or listed last when failures were already collected.
   * - A nested block hands its failures to the outer one.
   *
   * @example
   * ```ts
   * ensure.all(() => {
   *   ensure("Latte").toBe("Latte");
   *   ensure(4).toBeGreaterThan(0);
   * });
   * ```
   */
  all<R>(callback: () => Promise<R>): Promise<R>;
  all<R>(callback: () => R): R;
}

/** `ensure.soft`: callable, with the soft form of `eventually` and `readable` beside it. */
export interface SoftStatics {
  <T>(subject: T, options?: EnsureOptions): SoftChain<T>;
  /**
   * Like `ensure.eventually`, but the final failure is collected into the step (or `ensure.all` block) instead of thrown.
   *
   * @example
   * ```ts
   * await ensure.soft.eventually(() => "ready", { attempts: 3 }).toBe("ready");
   * ```
   */
  eventually<T>(producer: EventuallyProducer<T>, options: EventuallyOptions): EventuallyChain<T>;
  /**
   * A hard chain whose failure is collected, as `ensure.soft` collects it, and ends the chain: what is chained after the
   * failed check does not run, and reading `.value` then throws the failure. After checks that passed, `.value` is the
   * subject. For a host whose own `ensure` collects.
   *
   * @example
   * ```ts
   * const size: string = ensure.soft.readable("large").toBe("large").value;
   * ```
   */
  readable<T>(subject: T, options?: EnsureOptions): EnsureChain<T>;
}

/** The type of `ensure`: call it with a subject, or use `soft`, `eventually` and `all`. */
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
 * The names a custom matcher cannot take, sorted: every chain member that is not a public matcher (`not`, `value`,
 * `each`, `resolves`, internal methods, ...), `then`, and what every object has. A public matcher such as `toBe` is not
 * listed, so it can be replaced.
 *
 * @example
 * ```ts
 * import { reservedMatcherNames } from "@autometa/assertions";
 *
 * const taken: readonly string[] = reservedMatcherNames();
 * ```
 */
export function reservedMatcherNames(): readonly string[] {
  const members = Object.getOwnPropertyNames(EnsureChainImpl.prototype).filter((name) => !PUBLIC_MATCHER.test(name));
  return [...new Set([...members, "state", "then", ...OBJECT_MEMBERS])].sort();
}

/**
 * Whether `extendEnsure` would refuse a custom matcher called `name` (see `reservedMatcherNames`).
 *
 * @example
 * ```ts
 * import { isReservedMatcherName } from "@autometa/assertions";
 *
 * const refused: boolean = isReservedMatcherName("not");
 * const allowed: boolean = !isReservedMatcherName("toBe");
 * ```
 */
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
    // A chain that can be awaited is what a matcher gave, not the callback's own asynchronous work.
    callbackIsAsync = isThenable(returned) && !isPendingChain(returned);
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
        isCustom: (name) => ext !== undefined && Object.prototype.hasOwnProperty.call(ext.matchers, name),
        subjectOf: (name) => ext?.subjects?.[name],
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

/**
 * Wraps a value in a chain of matchers: `ensure(total).toBeGreaterThan(0)`.
 *
 * A matcher that passes returns a chain, so checks can be strung together, and many narrow `.value`'s type. A matcher
 * that fails throws an `EnsureError` (with `matcher`, `actual`, `expected`, `label`) whose message reads:
 *
 * ```text
 * ensure(received).toBe(expected)
 * Expected values to be strictly equal
 *
 * Expected: "Mocha"
 * Received: "Latte"
 * ```
 *
 * Larger values also get a diff, and with a `label` a `Received <label>:` line is added.
 *
 * Modifiers, which work with every matcher:
 *
 * - `.not` inverts the matchers that follow. Some still reject a subject of the wrong kind; each says so.
 * - `.resolves` and `.rejects` await a promise first.
 * - `ensure.soft(value)` collects failures instead of throwing.
 * - `ensure.all(() => ...)` collects every failure in a block.
 * - `ensure.eventually(producer, options)` retries until the matcher passes.
 * - `.each`, `.map`, `.pluck` and `.prop` move the chain into arrays and objects.
 *
 * Inside `ensure.all`, a failed `ensure(...)` chain is collected and ends there rather than throwing at once.
 *
 * @example
 * ```ts
 * const order = { drink: "Latte", price: 4 };
 * ensure(order, { label: "order" }).toMatchObject({ drink: "Latte" });
 * ensure(order.price).toBeGreaterThan(0).toBeLessThan(10);
 * ```
 */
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
 * The call of an asynchronous matcher returns a chain that can be awaited, as can every chain made from it. Awaiting one
 * waits for the verdicts before it and gives the chain back; the first failure rejects there, and the promise the host was
 * handed then resolves, so it is reported once. Where
 * failures are collected (`ensure.all`, `ensure.soft`) the await does not throw: the failure is listed with the others,
 * and a hard chain ends at it.
 *
 * Types are not extended: a host that wants typed chains adds the matchers to the chain types itself.
 *
 * @example
 * ```ts
 * import { EnsureError, extendEnsure, type EnsureChain } from "@autometa/assertions";
 *
 * interface Cup {
 *   readonly temperature: number;
 * }
 *
 * const cafe = extendEnsure({
 *   matchers: {
 *     toBeHot(cup: Cup, { isNot }) {
 *       if (cup.temperature >= 60 === isNot) {
 *         throw new EnsureError({ matcher: "toBeHot", message: `Expected the cup ${isNot ? "not " : ""}to be hot` });
 *       }
 *     },
 *   },
 * });
 *
 * const chain = cafe({ temperature: 70 }) as EnsureChain<Cup> & { toBeHot(): void };
 * chain.toBeHot();
 * ```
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
    if (state.pending) {
      markPending(this);
      // `await` gives the plain chain once every verdict is in, and rejects with the first that failed.
      Object.defineProperty(this, "then", {
        value: (done?: ((chain: unknown) => unknown) | null, failed?: ((error: unknown) => unknown) | null) =>
          this.settlePending()
            .then(({ failure }) => {
              if (failure) {
                throw failure.error;
              }
              return this.settled();
            })
            .then(done, failed),
        enumerable: false,
        configurable: true,
      });
    }
  }

  /** Takes and waits for the verdicts this chain is pending on. */
  public settlePending(): Promise<Settled> {
    return settle(this.state.pending ?? []);
  }

  /** This chain with nothing pending: what an await gives, which is not thenable. */
  public settled(): EnsureChainImpl<T, Negated> {
    const { pending, ...state } = this.state;
    if (pending === undefined) {
      return this;
    }
    return new EnsureChainImpl<T, Negated>(state as MatcherState<T> & { negated: Negated });
  }

  /** What a chain hands to the chains it makes. */
  private get origin(): ChainOrigin {
    return {
      ...(this.state.ext ? { ext: this.state.ext } : {}),
      ...(this.state.collector ? { collector: this.state.collector } : {}),
      ...(this.state.view ? { view: this.state.view } : {}),
      ...(this.state.syncOnly ? { syncOnly: this.state.syncOnly } : {}),
      ...(this.state.sink ? { sink: this.state.sink } : {}),
      ...(this.state.pending ? { pending: this.state.pending } : {}),
    };
  }

  /** What a chain hands to one that starts afresh: an element's, or the one over a resolved value. */
  private get freshOrigin(): ChainOrigin {
    const { pending: _pending, ...origin } = this.origin;
    return origin;
  }

  /** A hard chain over `value` that waits for asynchronous verdicts itself, for `resolves`. */
  private viewChain(value: unknown, negated: boolean): EnsureChainImpl<unknown, boolean> {
    return new EnsureChainImpl<unknown, boolean>({
      value,
      negated,
      ...(this.state.label !== undefined ? { label: this.state.label } : {}),
      ...this.freshOrigin,
      view: { open: true, verdicts: [] },
    });
  }

  private runCustom(name: string, matcher: CustomMatcher, args: readonly unknown[]): this {
    const label = this.labelFor(name);
    const entry = (this as unknown as Record<string, () => unknown>)[name] as () => unknown;
    const call = this.call(name, args, true);
    // The record is written from `call` once the verdict is in, so what the matcher says of itself until then is in it.
    const annotate = (notes: AssertionNotes): void => void Object.assign(call, notes);
    const outcome = recorded(call, entry, () =>
      matcher(
        this.state.value,
        { isNot: this.state.negated, annotate, ...(label !== undefined ? { label } : {}) },
        ...args
      )
    );
    if (!isThenable(outcome)) {
      return this;
    }
    const place = cutLater(entry);
    const verdict = Promise.resolve(outcome).then(undefined, (error: unknown) => {
      place(error);
      throw error;
    });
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
      return this;
    }
    if (this.state.collector?.isOpen) {
      // The block waits for it. The promise it hands back is for a host that cannot wait itself; its crash is the block's.
      const recordedIn = this.state.collector.track(verdict);
      recordedIn.catch(() => undefined);
      return this.after({ outcome: recordedIn.then(() => verdict), recorded: true, take: () => undefined });
    }
    if (this.state.ext?.track) {
      // A soft chain keeps its sink: the failure is recorded there when it arrives, and the host waits until it has.
      const recordedIn = this.state.sink?.track?.(verdict);
      let taken = false;
      this.state.ext.track(unlessTaken(recordedIn ?? verdict, () => taken));
      return this.after({
        outcome: recordedIn ? recordedIn.then(() => verdict) : verdict,
        recorded: recordedIn !== undefined,
        take: () => {
          taken = true;
        },
      });
    } else {
      throw new TypeError(
        `The matcher "${name}" is asynchronous, so its verdict arrives after the call. Use it inside ensure.all(async () => ...) ` +
          "(which waits for it), or give extendEnsure a `track` function."
      );
    }
  }

  /** This chain with one more verdict to wait for. */
  private after(verdict: PendingVerdict): this {
    // Observed now: nobody may ever ask this chain, and the host has its own.
    verdict.outcome.catch(() => undefined);
    return new EnsureChainImpl<T, Negated>({
      ...this.state,
      pending: [...(this.state.pending ?? []), verdict],
    }) as unknown as this;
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

  public as(label: string): EnsureChainImpl<T, Negated> {
    return new EnsureChainImpl<T, Negated>({
      value: this.state.value,
      negated: this.state.negated,
      ...this.origin,
      label,
    } as MatcherState<T> & { negated: Negated });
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
        ...chain.freshOrigin,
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

  /**
   * The subject of `resolves` and `rejects`. Verdicts still out are waited for first, so a promise is listened to as soon
   * as either is reached: a rejection that arrives in the meantime is kept for them, not left unhandled.
   */
  private heardSubject(): unknown {
    const { value, pending } = this.state;
    if (pending === undefined || !isThenable(value)) {
      return value;
    }
    const heard = Promise.resolve(value);
    heard.catch(() => undefined);
    return heard;
  }

  /** `resolves` and `rejects` come after the chain's asynchronous matchers: theirs is checked first. */
  private async beforeAsync(): Promise<void> {
    if (this.state.pending) {
      const { failure } = await this.settlePending();
      if (failure && !failure.recorded) {
        throw failure.error;
      }
    }
  }

  public get rejects(): EnsureRejectsInternal<T, Negated> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const chain = this;
    const subject = chain.heardSubject();
    return {
      // A named function, so it can say which function the user called, without `this`.
      toThrow: function toThrow(matcher?: ThrowMatcher): Promise<unknown> {
        const call: MatcherCall = { ...chain.call("toThrow", matcher === undefined ? [] : [matcher]), via: "rejects" };
        const source = callSite(toThrow);
        return trackAsync(
          "rejects.toThrow",
          () =>
            recordedAsync(call, source, async () => {
              await chain.beforeAsync();
              const reason = await assertRejectsToThrow({ ...chain.createContext(), value: subject as T }, matcher);
              // Not pending any more: the promise gives this chain, and must not wait for, or fail with, its verdicts again.
              const settled = chain.settled();
              return chain.state.negated ? settled : settled.rewrap(reason);
            }),
          toThrow
        );
      },
    } as EnsureRejectsInternal<T, Negated>;
  }

  public get resolves(): ResolvesOf<T, Negated, false> {
    return createResolvesView({
      subject: this.heardSubject(),
      negated: this.state.negated,
      chainOf: (value, negated) => this.viewChain(value, negated),
      isMatcher: (name) => isMatcherName(name, this.state.ext),
      settled: (chain) => (chain instanceof EnsureChainImpl ? chain.takeVerdicts() : undefined),
      fail: (matcher, details) => this.fail(matcher, details),
      before: () => this.beforeAsync(),
      callOf: (name, args, negated) => ({ ...this.call(name, args, this.isCustom(name)), negated, via: "resolves" }),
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
    assertToSatisfyAll(this.createContext(), check as never, elementChainsOf(this.state.label, this.freshOrigin, "toSatisfyAll"));
    return narrowed(this);
  }

  public toSatisfyAny(
    check: SatisfyAnyCheck<ElementOf<T>>
  ): EnsureChainInternal<Negated extends true ? T : NarrowTo<T, readonly unknown[]>, Negated> {
    assertToSatisfyAny(this.createContext(), check as never, elementChainsOf(this.state.label, this.freshOrigin, "toSatisfyAny"));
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

  /** Where this chain's failures go, as a record names it. */
  private get mode(): "hard" | "soft" {
    if (this.state.sink) {
      return this.state.sink === HARD_SINK ? "hard" : "soft";
    }
    return this.state.collector?.isOpen ? "soft" : "hard";
  }

  /** The chain's label, or the noun the matcher `name` gives its subject. */
  private labelFor(name: string): string | undefined {
    return this.state.label ?? this.state.ext?.subjects?.[name];
  }

  private isCustom(name: string): boolean {
    return this.state.ext !== undefined && Object.prototype.hasOwnProperty.call(this.state.ext.matchers, name);
  }

  /** A call of the matcher `name` on this chain, for its record. */
  public call(name: string, args: readonly unknown[], custom = false): MatcherCall {
    return {
      name,
      args,
      custom,
      negated: this.state.negated,
      label: this.labelFor(name),
      mode: this.mode,
      subject: () => this.state.value,
    };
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

type ChainMethod = (this: EnsureChainImpl<unknown, boolean>, ...args: unknown[]) => unknown;

/**
 * Every built-in matcher records how it ended, and so do the guards of `map`, `pluck` and `prop`, and `each` as one row.
 * Done here, over the class, so that no matcher can be added without its record. A custom matcher records in `runCustom`.
 */
for (const name of Object.getOwnPropertyNames(EnsureChainImpl.prototype)) {
  const method = Object.getOwnPropertyDescriptor(EnsureChainImpl.prototype, name)?.value as ChainMethod | undefined;
  let replacement: ChainMethod;
  if (method !== undefined && PUBLIC_MATCHER.test(name)) {
    replacement = function matcher(...args) {
      // With nothing to record, the call is not described.
      if (!isRecording()) {
        return unwatched(matcher, () => method.apply(this, args));
      }
      return recorded(this.call(name, args), matcher, () => method.apply(this, args));
    };
  } else if (method !== undefined && (name === "map" || name === "pluck" || name === "prop")) {
    replacement = function guard(...args) {
      if (!isRecording()) {
        return unwatched(guard, () => method.apply(this, args));
      }
      return recordedGuard(this.call(name, []), guard, () => method.apply(this, args));
    };
  } else if (method !== undefined && name === "each") {
    replacement = function each(fn, options) {
      const subject = this.value;
      return recordedEach(this.call(name, []), each, Array.isArray(subject) ? subject.length : 0, (element) =>
        method.call(this, (value: unknown, index: number) => element(index, () => (fn as (v: unknown, i: number) => void)(value, index)), options)
      );
    };
  } else {
    continue;
  }
  Object.defineProperty(EnsureChainImpl.prototype, name, { value: replacement, writable: true, configurable: true, enumerable: false });
}
