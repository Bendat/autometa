import {
  Absent,
  Any,
  Anything,
  ArrayContaining,
  ArrayOf,
  CloseTo,
  FormatMatcher,
  Ignored,
  Nullable,
  ObjectContaining,
  Optional,
  Present,
  SchemaMatcher,
  StringContaining,
  StringMatching,
  type AnyTarget,
  type ArrayOfOptions,
  type StandardSchemaLike,
} from "./matchers/asymmetric";
import { isValidEmail, isValidJSON, isValidURL, isValidUUID } from "./matchers/text";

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
  /** Marks the object as an asymmetric matcher, as Jest does. */
  readonly $$typeof: symbol;
  /** Whether `other` matches. */
  asymmetricMatch(other: unknown): boolean;
  /** The matcher's name, such as `StringContaining`. */
  toString(): string;
  /** How a failure message prints the matcher. */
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
  /**
   * Any value of the type: `is.any(String)`, `is.any(Number)`, `is.any(MyClass)`. `is.any(Object)` accepts `null`.
   * Throws when given `undefined`.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte", price: 4 }).toEqual({ drink: is.any(String), price: is.any(Number) });
   * ```
   */
  any<C extends AnyTarget>(constructor: C): Matcher<AnyInstance<C>> {
    return typed(new Any(constructor));
  },

  /**
   * Any value except `null` and `undefined`.
   *
   * @example
   * ```ts
   * ensure({ id: "ord_1" }).toEqual({ id: is.anything() });
   * ```
   */
  anything(): Matcher<NonNullable<unknown>> {
    return typed(new Anything());
  },

  /**
   * An object that has at least these properties (inherited ones count), each matching recursively by equality. An
   * empty sample matches anything.
   *
   * @example
   * ```ts
   * ensure({ cup: { size: "large", milk: "oat" } }).toEqual({ cup: is.objectContaining({ milk: "oat" }) });
   * ```
   */
  objectContaining<Sample extends object>(
    sample: Sample
  ): Matcher<ObjectContainingShape<Sample>> {
    return typed(new ObjectContaining(sample as Record<PropertyKey, unknown>));
  },

  /**
   * An array that contains every one of these items, in any order, with others allowed. Items compare by equality, so
   * a partial item is written `is.objectContaining({ ... })`. An empty sample matches anything.
   *
   * @example
   * ```ts
   * ensure({ extras: ["oat", "syrup"] }).toEqual({ extras: is.arrayContaining(["syrup"]) });
   * ```
   */
  arrayContaining(sample: readonly unknown[]): Matcher<readonly unknown[]> {
    return typed(new ArrayContaining(sample));
  },

  /**
   * A string that contains this substring.
   *
   * @example
   * ```ts
   * ensure(["Flat White"]).toContainEqual(is.stringContaining("White"));
   * ```
   */
  stringContaining(sample: string): Matcher<string> {
    return typed(new StringContaining(sample));
  },

  /**
   * A string that matches this pattern. A string pattern is turned into a `RegExp`, not escaped.
   *
   * @example
   * ```ts
   * ensure({ id: "ord_1" }).toEqual({ id: is.stringMatching(/^ord_/) });
   * ```
   */
  stringMatching(sample: string | RegExp): Matcher<string> {
    return typed(new StringMatching(sample));
  },

  /**
   * A number less than `10 ** -precision / 2` from `sample` (`precision` defaults to 2 digits).
   *
   * @example
   * ```ts
   * ensure({ total: 0.1 + 0.2 }).toEqual({ total: is.closeTo(0.3) });
   * ```
   */
  closeTo(sample: number, precision?: number): Matcher<number> {
    return typed(new CloseTo(sample, precision));
  },

  /**
   * Any value, or an absent property on an object.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte" }).toEqual({ drink: "Latte", note: is.ignored() });
   * ```
   */
  ignored(): Matcher<unknown> {
    return typed(new Ignored());
  },

  /**
   * Requires the property to exist, whatever its value (`null` and `undefined` included). Outside an object property it
   * rejects only `undefined`.
   *
   * @example
   * ```ts
   * ensure({ paidAt: null }).toEqual({ paidAt: is.present() });
   * ```
   */
  present(): Matcher<unknown> {
    return typed(new Present());
  },

  /**
   * Requires the property not to exist. Outside an object property it accepts only `undefined`.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte" }).toEqual({ drink: "Latte", refund: is.absent() });
   * ```
   */
  absent(): Matcher<unknown> {
    return typed(new Absent());
  },

  /**
   * An absent property, `undefined`, or a value matching `matcher` (a matcher value or a plain value). Without one, anything.
   *
   * @example
   * ```ts
   * ensure({ drink: "Latte" }).toEqual({ drink: "Latte", note: is.optional(is.any(String)) });
   * ```
   */
  optional<T = unknown>(matcher?: Matcher<T> | T): Matcher<T | undefined> {
    return typed(new Optional(matcher, arguments.length > 0));
  },

  /**
   * `null`, or a value matching `matcher` (a matcher value or a plain value).
   *
   * @example
   * ```ts
   * ensure({ note: null }).toEqual({ note: is.nullable(is.any(String)) });
   * ```
   */
  nullable<T>(matcher: Matcher<T> | T): Matcher<T | null> {
    return typed(new Nullable(matcher));
  },

  /**
   * An array whose items all match `matcher` (when given) and whose length satisfies `options.length` (exact, or
   * `{ min?, max? }`). An invalid length throws.
   *
   * @example
   * ```ts
   * ensure({ prices: [4, 5] }).toEqual({ prices: is.arrayOf(is.any(Number), { length: { min: 1 } }) });
   * ```
   */
  arrayOf<T = unknown>(
    matcher?: Matcher<T> | T,
    options?: ArrayOfOptions
  ): Matcher<readonly T[]> {
    return typed(new ArrayOf(matcher, options, false, arguments.length > 0 && matcher !== undefined));
  },

  /**
   * A value a synchronous Standard Schema v1 schema accepts without issues. An asynchronous schema throws when
   * matched.
   *
   * @example
   * ```ts
   * import { ensure, is, type StandardSchemaLike } from "@autometa/assertions";
   *
   * declare const sizeSchema: StandardSchemaLike<string>;
   * ensure({ size: "large" }).toEqual({ size: is.schema(sizeSchema) });
   * ```
   */
  schema<In = unknown, Out = In>(schema: StandardSchemaLike<In, Out>): Matcher<In> {
    return typed(new SchemaMatcher(schema as StandardSchemaLike));
  },

  /**
   * A string that is an RFC 9562 UUID (version 1 to 8, or nil or max).
   *
   * @example
   * ```ts
   * ensure({ id: "123e4567-e89b-42d3-a456-426614174000" }).toEqual({ id: is.toBeUUID() });
   * ```
   */
  toBeUUID(): Matcher<string> {
    return typed(new FormatMatcher("ToBeUUID", isValidUUID));
  },

  /**
   * A string that is an email address.
   *
   * @example
   * ```ts
   * ensure({ email: "ada@example.com" }).toEqual({ email: is.toBeEmail() });
   * ```
   */
  toBeEmail(): Matcher<string> {
    return typed(new FormatMatcher("ToBeEmail", isValidEmail));
  },

  /**
   * A string that is an absolute URL with a host, or a `file:` URL.
   *
   * @example
   * ```ts
   * ensure({ menu: "https://example.com/menu" }).toEqual({ menu: is.toBeURL() });
   * ```
   */
  toBeURL(): Matcher<string> {
    return typed(new FormatMatcher("ToBeURL", isValidURL));
  },

  /**
   * A string that parses as JSON.
   *
   * @example
   * ```ts
   * ensure({ body: "[1]" }).toEqual({ body: is.toBeJSON() });
   * ```
   */
  toBeJSON(): Matcher<string> {
    return typed(new FormatMatcher("ToBeJSON", isValidJSON));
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
    arrayOf(matcher?: unknown, options?: ArrayOfOptions): Matcher {
      return typed(new ArrayOf(matcher, options, true, arguments.length > 0 && matcher !== undefined));
    },
    schema(schema: StandardSchemaLike): Matcher {
      return typed(new SchemaMatcher(schema, true));
    },
    toBeUUID(): Matcher {
      return typed(new FormatMatcher("ToBeUUID", isValidUUID, true));
    },
    toBeEmail(): Matcher {
      return typed(new FormatMatcher("ToBeEmail", isValidEmail, true));
    },
    toBeURL(): Matcher {
      return typed(new FormatMatcher("ToBeURL", isValidURL, true));
    },
    toBeJSON(): Matcher {
      return typed(new FormatMatcher("ToBeJSON", isValidJSON, true));
    },
  },
} as const;

export type { ArrayOfOptions, StandardSchemaLike };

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
