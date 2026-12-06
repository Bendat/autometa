import { equals, getObjectKeys, isA } from "../core/expect-utils";

import { EQUALITY_TESTERS } from "../core/constants";

/**
 * Matcher values ("asymmetric matchers"): objects that stand in for a value in an
 * expected structure and decide for themselves whether the received value matches.
 *
 * They follow Jest's protocol (`asymmetricMatch`, the `jest.asymmetricMatcher`
 * marker and the `toString` / `toAsymmetricMatcher` names), so:
 * - `equals` from `@jest/expect-utils`, which every equality matcher in this
 *   package uses, evaluates them at any depth without special casing;
 * - `pretty-format`, which `jest-diff` and `jest-matcher-utils` use to print
 *   failures, prints them readably (`ObjectContaining {"id": 1}`, `Any<String>`).
 */
export const ASYMMETRIC_MATCHER_TYPE = Symbol.for("jest.asymmetricMatcher");

const NODE_INSPECT = Symbol.for("nodejs.util.inspect.custom");

export abstract class AsymmetricMatcher<Sample> {
  public readonly $$typeof = ASYMMETRIC_MATCHER_TYPE;

  protected constructor(
    public readonly sample: Sample,
    public readonly inverse: boolean = false
  ) {}

  public abstract asymmetricMatch(other: unknown): boolean;
  public abstract toString(): string;
  public abstract getExpectedType(): string;

  /** What failure messages print. Same format Jest's matchers use. */
  public toAsymmetricMatcher(): string {
    return this.toString();
  }

  /** Makes `util.inspect` (used in aggregated soft-failure listings) readable too. */
  public [NODE_INSPECT](): string {
    return this.toAsymmetricMatcher();
  }

  protected result(matched: boolean): boolean {
    return this.inverse ? !matched : matched;
  }
}

export function isMatcherValue(candidate: unknown): candidate is AsymmetricMatcher<unknown> {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    (candidate as { $$typeof?: unknown }).$$typeof === ASYMMETRIC_MATCHER_TYPE &&
    typeof (candidate as { asymmetricMatch?: unknown }).asymmetricMatch === "function"
  );
}

function hasProperty(target: unknown, property: string | symbol): boolean {
  if (target === null || target === undefined) {
    return false;
  }
  if (Object.prototype.hasOwnProperty.call(target, property)) {
    return true;
  }
  return hasProperty(Object.getPrototypeOf(target), property);
}

/** Constructors `is.any(...)` knows how to test without `instanceof`. */
export type AnyConstructor = abstract new (...args: never[]) => unknown;
export type AnyTarget =
  | AnyConstructor
  | StringConstructor
  | NumberConstructor
  | BooleanConstructor
  | BigIntConstructor
  | SymbolConstructor
  | FunctionConstructor
  | ObjectConstructor;

export class Any extends AsymmetricMatcher<AnyTarget> {
  public constructor(sample: AnyTarget) {
    if (sample === undefined) {
      throw new TypeError(
        "is.any() expects a constructor, for example is.any(String); received undefined."
      );
    }
    super(sample);
  }

  public asymmetricMatch(other: unknown): boolean {
    const sample = this.sample as unknown;
    if (sample === String) {
      return typeof other === "string" || other instanceof String;
    }
    if (sample === Number) {
      return typeof other === "number" || other instanceof Number;
    }
    if (sample === Function) {
      return typeof other === "function" || other instanceof Function;
    }
    if (sample === Boolean) {
      return typeof other === "boolean" || other instanceof Boolean;
    }
    if (sample === BigInt) {
      return typeof other === "bigint" || other instanceof BigInt;
    }
    if (sample === Symbol) {
      return typeof other === "symbol" || other instanceof Symbol;
    }
    if (sample === Object) {
      return typeof other === "object";
    }
    return other instanceof (this.sample as AnyConstructor);
  }

  public toString(): string {
    return "Any";
  }

  public getExpectedType(): string {
    const sample = this.sample as unknown;
    if (sample === String) return "string";
    if (sample === Number) return "number";
    if (sample === Function) return "function";
    if (sample === Object) return "object";
    if (sample === Boolean) return "boolean";
    if (sample === Array) return "array";
    return "any";
  }

  public override toAsymmetricMatcher(): string {
    return `Any<${(this.sample as { name?: string }).name || "anonymous"}>`;
  }
}

export class Anything extends AsymmetricMatcher<undefined> {
  public constructor() {
    super(undefined);
  }

  public asymmetricMatch(other: unknown): boolean {
    return other !== null && other !== undefined;
  }

  public toString(): string {
    return "Anything";
  }

  public getExpectedType(): string {
    return "anything";
  }
}

export class ArrayContaining extends AsymmetricMatcher<readonly unknown[]> {
  public constructor(sample: readonly unknown[], inverse = false) {
    if (!Array.isArray(sample)) {
      throw new TypeError(
        `You must provide an array to is.arrayContaining(), not '${typeof sample}'.`
      );
    }
    super(sample, inverse);
  }

  public asymmetricMatch(other: unknown): boolean {
    const matched =
      this.sample.length === 0 ||
      (Array.isArray(other) &&
        this.sample.every((item) =>
          other.some((candidate: unknown) => equals(item, candidate, EQUALITY_TESTERS))
        ));
    return this.result(matched);
  }

  public toString(): string {
    return this.inverse ? "ArrayNotContaining" : "ArrayContaining";
  }

  public getExpectedType(): string {
    return "array";
  }
}

export class ObjectContaining extends AsymmetricMatcher<Record<PropertyKey, unknown>> {
  public constructor(sample: Record<PropertyKey, unknown>, inverse = false) {
    if (typeof sample !== "object" || sample === null) {
      throw new TypeError(
        `You must provide an object to is.objectContaining(), not '${
          sample === null ? "null" : typeof sample
        }'.`
      );
    }
    super(sample, inverse);
  }

  public asymmetricMatch(other: unknown): boolean {
    let matched = true;
    for (const key of getObjectKeys(this.sample)) {
      if (
        !hasProperty(other, key) ||
        !equals(this.sample[key], (other as Record<PropertyKey, unknown>)[key], EQUALITY_TESTERS)
      ) {
        matched = false;
        break;
      }
    }
    return this.result(matched);
  }

  public toString(): string {
    return this.inverse ? "ObjectNotContaining" : "ObjectContaining";
  }

  public getExpectedType(): string {
    return "object";
  }
}

export class StringContaining extends AsymmetricMatcher<string> {
  public constructor(sample: string, inverse = false) {
    if (!isA<string>("String", sample)) {
      throw new TypeError("is.stringContaining() expects a string.");
    }
    super(sample, inverse);
  }

  public asymmetricMatch(other: unknown): boolean {
    return this.result(isA<string>("String", other) && other.includes(this.sample));
  }

  public toString(): string {
    return this.inverse ? "StringNotContaining" : "StringContaining";
  }

  public getExpectedType(): string {
    return "string";
  }
}

export class StringMatching extends AsymmetricMatcher<RegExp> {
  public constructor(sample: string | RegExp, inverse = false) {
    if (!isA<string>("String", sample) && !isA<RegExp>("RegExp", sample)) {
      throw new TypeError("is.stringMatching() expects a string or a RegExp.");
    }
    super(new RegExp(sample), inverse);
  }

  public asymmetricMatch(other: unknown): boolean {
    if (!isA<string>("String", other)) {
      return this.result(false);
    }
    // A global or sticky expression is stateful; test from the start every time.
    this.sample.lastIndex = 0;
    const matched = this.sample.test(other);
    this.sample.lastIndex = 0;
    return this.result(matched);
  }

  public toString(): string {
    return this.inverse ? "StringNotMatching" : "StringMatching";
  }

  public getExpectedType(): string {
    return "string";
  }
}

export class CloseTo extends AsymmetricMatcher<number> {
  public readonly precision: number;

  public constructor(sample: number, precision = 2, inverse = false) {
    if (!isA<number>("Number", sample)) {
      throw new TypeError("is.closeTo() expects a number.");
    }
    super(sample, inverse);
    this.precision = precision;
  }

  public asymmetricMatch(other: unknown): boolean {
    if (!isA<number>("Number", other)) {
      // Like Jest, a non-number never matches, even when inverted.
      return false;
    }
    let matched: boolean;
    if (other === Infinity && this.sample === Infinity) {
      matched = true;
    } else if (other === -Infinity && this.sample === -Infinity) {
      matched = true;
    } else {
      matched = Math.abs(this.sample - other) < Math.pow(10, -this.precision) / 2;
    }
    return this.result(matched);
  }

  public toString(): string {
    return this.inverse ? "NumberNotCloseTo" : "NumberCloseTo";
  }

  public getExpectedType(): string {
    return "number";
  }

  public override toAsymmetricMatcher(): string {
    const digits = this.precision === 1 ? "1 digit" : `${this.precision} digits`;
    return `${this.toString()} ${this.sample} (${digits})`;
  }
}
