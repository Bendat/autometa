import {
  Any,
  Anything,
  ArrayContaining,
  CloseTo,
  ObjectContaining,
  StringContaining,
  StringMatching,
  type AnyTarget,
} from "./matchers/asymmetric";

declare const matcherTypes: unique symbol;

/**
 * A matcher value: stands in for a value inside an expected structure
 * (`toEqual`, `toMatchObject`, `toContainEqual`, ...) and decides for itself
 * whether the received value matches.
 *
 * `T` is the type of value the matcher is able to accept. It is contravariant:
 * a `Matcher<string>` can sit where the actual field is `"S" | "M" | "L"`, but a
 * `Matcher<number>` cannot sit on a `string` field. Create them with `is.*`.
 */
export interface Matcher<in T = unknown> {
  /** Type-only brand. Not present at run time. */
  readonly [matcherTypes]?: (actual: T) => void;
  readonly $$typeof: symbol;
  asymmetricMatch(other: unknown): boolean;
  toString(): string;
  toAsymmetricMatcher(): string;
}

/** What `is.any(Ctor)` accepts: the instance type of `Ctor`, with primitives unboxed. */
export type AnyInstance<C> = C extends StringConstructor
  ? string
  : C extends NumberConstructor
    ? number
    : C extends BooleanConstructor
      ? boolean
      : C extends BigIntConstructor
        ? bigint
        : C extends SymbolConstructor
          ? symbol
          : C extends FunctionConstructor
            ? (...args: never[]) => unknown
            : C extends ObjectConstructor
              ? object | null
              : C extends ArrayConstructor
                ? unknown[]
                : C extends abstract new (...args: never[]) => infer Instance
                  ? Instance
                  : never;

/** Fields an `is.objectContaining(sample)` requires of the received object. */
export type ObjectContainingShape<Sample extends object> = {
  readonly [K in keyof Sample]: unknown;
};

function typed<T>(matcher: unknown): Matcher<T> {
  return matcher as Matcher<T>;
}

/**
 * Matcher values with Jest's names and meanings. Put them anywhere an expected
 * value goes, at any depth:
 *
 * ```ts
 * ensure(order).toMatchObject({
 *   ticket: is.stringMatching(/^ord_/),
 *   total: is.closeTo(4.5, 2),
 *   items: is.arrayContaining([is.objectContaining({ drink: "Flat White" })]),
 * });
 * ```
 *
 * `is.not.*` are the inverses (Jest's `expect.not.*`).
 */
export const is = {
  /** Any value of the given type: `is.any(String)`, `is.any(Number)`, `is.any(MyClass)`. */
  any<C extends AnyTarget>(constructor: C): Matcher<AnyInstance<C>> {
    return typed(new Any(constructor));
  },

  /** Any value except `null` and `undefined`. */
  anything(): Matcher<NonNullable<unknown>> {
    return typed(new Anything());
  },

  /** An object that has at least these properties, each matching (recursively, by equality). */
  objectContaining<Sample extends object>(
    sample: Sample
  ): Matcher<ObjectContainingShape<Sample>> {
    return typed(new ObjectContaining(sample as Record<PropertyKey, unknown>));
  },

  /**
   * An array that contains every one of these items, in any order and with other items
   * allowed. Items compare by equality, so a partial item is written
   * `is.objectContaining({ ... })`.
   */
  arrayContaining(sample: readonly unknown[]): Matcher<readonly unknown[]> {
    return typed(new ArrayContaining(sample));
  },

  /** A string that contains this substring. */
  stringContaining(sample: string): Matcher<string> {
    return typed(new StringContaining(sample));
  },

  /** A string that matches this pattern (a string is turned into a `RegExp`). */
  stringMatching(sample: string | RegExp): Matcher<string> {
    return typed(new StringMatching(sample));
  },

  /** A number within `10 ** -precision / 2` of `sample` (`precision` defaults to 2 digits). */
  closeTo(sample: number, precision?: number): Matcher<number> {
    return typed(new CloseTo(sample, precision));
  },

  /**
   * Inverses of the matcher values above, like Jest's `expect.not.*`. They accept any
   * received value that the positive form rejects (`is.not.closeTo` still rejects
   * non-numbers, as in Jest).
   */
  not: {
    objectContaining(sample: object): Matcher {
      return typed(new ObjectContaining(sample as Record<PropertyKey, unknown>, true));
    },
    arrayContaining(sample: readonly unknown[]): Matcher {
      return typed(new ArrayContaining(sample, true));
    },
    stringContaining(sample: string): Matcher {
      return typed(new StringContaining(sample, true));
    },
    stringMatching(sample: string | RegExp): Matcher {
      return typed(new StringMatching(sample, true));
    },
    closeTo(sample: number, precision?: number): Matcher {
      return typed(new CloseTo(sample, precision, true));
    },
  },
} as const;

type Leaf =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | Date
  | RegExp
  | ((...args: never[]) => unknown);

/**
 * What `toEqual` (exact) accepts for a subject of type `T` when you ask for it to be checked:
 * each field is either its own type or a matcher value that can accept that field's type.
 * Name it as the type argument: `ensure(order).toEqual<DeepExpected<Order>>({ ... })`.
 *
 * Recurses through objects and arrays and stops at leaves (primitives, `Date`, `RegExp`,
 * functions). A matcher value is accepted only where its type covers the field, so
 * `is.any(String)` does not fit a `string | null` field.
 */
export type DeepExpected<T> =
  | Matcher<T>
  | (T extends Leaf
      ? T
      : T extends readonly (infer Item)[]
        ? readonly DeepExpected<Item>[]
        : { [K in keyof T]: DeepExpected<T[K]> });

/**
 * The partial counterpart, for `toMatchObject`: every field is optional.
 * `ensure(order).toMatchObject<DeepPartialExpected<Order>>({ ... })`.
 */
export type DeepPartialExpected<T> =
  | Matcher<T>
  | (T extends Leaf
      ? T
      : T extends readonly (infer Item)[]
        ? readonly DeepPartialExpected<Item>[]
        : { [K in keyof T]?: DeepPartialExpected<T[K]> });
