import { equals, getObjectKeys, isA } from "../core/expect-utils";

import { EQUALITY_TESTERS } from "../core/constants";
import {
  isPropertyAwareMatcher,
  PROPERTY_MATCHER_TYPE,
  type PropertyAwareMatcher,
} from "../core/property-matcher";
import type { LengthRange } from "./collections";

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
export { isPropertyAwareMatcher, PROPERTY_MATCHER_TYPE, type PropertyAwareMatcher };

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
      const expected = this.sample[key];
      const exists = hasProperty(other, key);
      if (isPropertyAwareMatcher(expected)) {
        const value = exists ? (other as Record<PropertyKey, unknown>)[key] : undefined;
        if (!expected.matchProperty(exists, value)) {
          matched = false;
          break;
        }
        continue;
      }
      if (
        !exists ||
        !equals(expected, (other as Record<PropertyKey, unknown>)[key], EQUALITY_TESTERS)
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

function describeInner(value: unknown): string {
  if (isMatcherValue(value)) {
    return value.toAsymmetricMatcher();
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Matches any value, or an absent key when used on an object property. */
export class Ignored extends AsymmetricMatcher<undefined> implements PropertyAwareMatcher {
  public readonly [PROPERTY_MATCHER_TYPE] = true as const;

  public constructor() {
    super(undefined);
  }

  public matchProperty(): boolean {
    return true;
  }

  public asymmetricMatch(): boolean {
    return true;
  }

  public toString(): string {
    return "Ignored";
  }

  public getExpectedType(): string {
    return "any";
  }
}

/** Requires an object key to exist (with any value, `null` and `undefined` included). */
export class Present extends AsymmetricMatcher<undefined> implements PropertyAwareMatcher {
  public readonly [PROPERTY_MATCHER_TYPE] = true as const;

  public constructor() {
    super(undefined);
  }

  public matchProperty(exists: boolean): boolean {
    return exists;
  }

  public asymmetricMatch(other: unknown): boolean {
    return other !== undefined;
  }

  public toString(): string {
    return "Present";
  }

  public getExpectedType(): string {
    return "any";
  }
}

/** Requires an object key not to exist (or `undefined` when evaluated outside an object). */
export class Absent extends AsymmetricMatcher<undefined> implements PropertyAwareMatcher {
  public readonly [PROPERTY_MATCHER_TYPE] = true as const;

  public constructor() {
    super(undefined);
  }

  public matchProperty(exists: boolean): boolean {
    return !exists;
  }

  public asymmetricMatch(other: unknown): boolean {
    return other === undefined;
  }

  public toString(): string {
    return "Absent";
  }

  public getExpectedType(): string {
    return "undefined";
  }
}

/** Accepts a missing key, `undefined`, or a value matching `inner` (when given). */
export class Optional extends AsymmetricMatcher<unknown> implements PropertyAwareMatcher {
  public readonly [PROPERTY_MATCHER_TYPE] = true as const;
  private readonly hasInner: boolean;

  public constructor(inner?: unknown, hasInner = inner !== undefined) {
    super(inner);
    this.hasInner = hasInner;
  }

  public matchProperty(exists: boolean, value: unknown): boolean {
    if (!exists || value === undefined) {
      return true;
    }
    if (!this.hasInner) {
      return true;
    }
    return equals(value, this.sample, EQUALITY_TESTERS);
  }

  public asymmetricMatch(other: unknown): boolean {
    if (other === undefined) {
      return true;
    }
    if (!this.hasInner) {
      return true;
    }
    return equals(other, this.sample, EQUALITY_TESTERS);
  }

  public toString(): string {
    return "Optional";
  }

  public getExpectedType(): string {
    return "any";
  }

  public override toAsymmetricMatcher(): string {
    return this.hasInner ? `Optional<${describeInner(this.sample)}>` : "Optional";
  }
}

/** Accepts `null`, or a value matching `inner`. */
export class Nullable extends AsymmetricMatcher<unknown> {
  public constructor(inner: unknown) {
    super(inner);
  }

  public asymmetricMatch(other: unknown): boolean {
    return other === null || equals(other, this.sample, EQUALITY_TESTERS);
  }

  public toString(): string {
    return "Nullable";
  }

  public getExpectedType(): string {
    return "any";
  }

  public override toAsymmetricMatcher(): string {
    return `Nullable<${describeInner(this.sample)}>`;
  }
}

/** Options for `is.arrayOf`. */
export interface ArrayOfOptions {
  /** The exact length, or `{ min?, max? }` (inclusive). Default: any length. */
  readonly length?: number | LengthRange;
}

const isCount = (candidate: unknown): candidate is number =>
  typeof candidate === "number" && Number.isInteger(candidate) && candidate >= 0;

function validateLengthOption(length: number | LengthRange | undefined): void {
  if (length === undefined) {
    return;
  }
  if (typeof length === "number") {
    if (!isCount(length)) {
      throw new RangeError("is.arrayOf() expects length to be a non-negative integer.");
    }
    return;
  }
  if (typeof length !== "object" || length === null) {
    throw new TypeError("is.arrayOf() expects length to be a number or { min?, max? }.");
  }
  const { min, max } = length;
  if (min === undefined && max === undefined) {
    throw new RangeError("is.arrayOf() length range must specify min, max, or both.");
  }
  if ((min !== undefined && !isCount(min)) || (max !== undefined && !isCount(max))) {
    throw new RangeError("is.arrayOf() length range bounds must be non-negative integers.");
  }
  if (min !== undefined && max !== undefined && min > max) {
    throw new RangeError("is.arrayOf() length range min cannot exceed max.");
  }
}

/** Matches an array whose length (optional) and elements (optional) match. */
export class ArrayOf extends AsymmetricMatcher<unknown> {
  private readonly hasMatcher: boolean;
  private readonly lengthSpec: number | LengthRange | undefined;

  public constructor(
    itemMatcher?: unknown,
    options?: ArrayOfOptions,
    inverse = false,
    hasMatcher = false
  ) {
    validateLengthOption(options?.length);
    super(itemMatcher, inverse);
    this.hasMatcher = hasMatcher;
    this.lengthSpec = options?.length;
  }

  public asymmetricMatch(other: unknown): boolean {
    if (!Array.isArray(other)) {
      return this.result(false);
    }
    if (this.lengthSpec !== undefined) {
      if (typeof this.lengthSpec === "number") {
        if (other.length !== this.lengthSpec) {
          return this.result(false);
        }
      } else {
        const { min, max } = this.lengthSpec;
        if ((min !== undefined && other.length < min) || (max !== undefined && other.length > max)) {
          return this.result(false);
        }
      }
    }
    if (this.hasMatcher) {
      for (let index = 0; index < other.length; index += 1) {
        if (!equals(other[index], this.sample, EQUALITY_TESTERS)) {
          return this.result(false);
        }
      }
    }
    return this.result(true);
  }

  public toString(): string {
    return this.inverse ? "NotArrayOf" : "ArrayOf";
  }

  public getExpectedType(): string {
    return "array";
  }

  public override toAsymmetricMatcher(): string {
    const parts: string[] = [];
    if (this.hasMatcher) {
      parts.push(describeInner(this.sample));
    }
    if (this.lengthSpec !== undefined) {
      if (typeof this.lengthSpec === "number") {
        parts.push(`length=${this.lengthSpec}`);
      } else {
        const bounds = [
          this.lengthSpec.min !== undefined ? `min=${this.lengthSpec.min}` : undefined,
          this.lengthSpec.max !== undefined ? `max=${this.lengthSpec.max}` : undefined,
        ]
          .filter(Boolean)
          .join(", ");
        parts.push(bounds);
      }
    }
    return parts.length > 0 ? `${this.toString()}<${parts.join(", ")}>` : this.toString();
  }
}

export interface StandardSchemaIssueLike {
  readonly message: string;
}

export type StandardSchemaResultLike<Out = unknown> =
  | { readonly value: Out; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssueLike[] };

/** Minimal structural type for any Standard Schema v1 validator (zero runtime dependencies). */
export interface StandardSchemaLike<In = unknown, Out = In> {
  /** The Standard Schema v1 entry: its version, vendor and `validate` function. */
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    validate(
      value: unknown
    ): StandardSchemaResultLike<Out> | Promise<StandardSchemaResultLike<Out>>;
  };
}

/** Validates a value against a synchronous Standard Schema v1 schema. */
export class SchemaMatcher extends AsymmetricMatcher<StandardSchemaLike> {
  public constructor(schema: StandardSchemaLike, inverse = false) {
    if (
      typeof schema !== "object" ||
      schema === null ||
      typeof schema["~standard"] !== "object" ||
      schema["~standard"] === null ||
      typeof schema["~standard"].validate !== "function"
    ) {
      throw new TypeError(
        "is.schema() expects a Standard Schema v1 object with a ~standard.validate function."
      );
    }
    super(schema, inverse);
  }

  public asymmetricMatch(other: unknown): boolean {
    const outcome = this.sample["~standard"].validate(other);
    if (
      typeof outcome === "object" &&
      outcome !== null &&
      typeof (outcome as PromiseLike<unknown>).then === "function"
    ) {
      (outcome as PromiseLike<unknown>).then(undefined, () => undefined);
      throw new Error(
        "is.schema() only supports synchronous schemas inside toEqual/toMatchObject; use ensure(value).resolves.toMatchSchema(schema) for async schemas."
      );
    }
    const issues = (outcome as StandardSchemaResultLike).issues;
    const matched = issues === undefined || issues.length === 0;
    return this.result(matched);
  }

  public toString(): string {
    return this.inverse ? "NotSchema" : "Schema";
  }

  public getExpectedType(): string {
    return "any";
  }
}

/** Matches strings satisfying a format predicate (`toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON`). */
export class FormatMatcher extends AsymmetricMatcher<string> {
  private readonly predicate: (value: string) => boolean;

  public constructor(name: string, predicate: (value: string) => boolean, inverse = false) {
    super(name, inverse);
    this.predicate = predicate;
  }

  public asymmetricMatch(other: unknown): boolean {
    return this.result(typeof other === "string" && this.predicate(other));
  }

  public toString(): string {
    return this.inverse ? `Not${this.sample}` : this.sample;
  }

  public getExpectedType(): string {
    return "string";
  }
}
