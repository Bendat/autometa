import { getObjectKeys, type Tester } from "./expect-utils";

const ASYMMETRIC_MATCHER_TYPE = Symbol.for("jest.asymmetricMatcher");

/**
 * Marker for matcher values whose outcome depends on whether a property key exists on the
 * received object (`is.ignored()`, `is.present()`, `is.absent()`, `is.optional()`).
 */
export const PROPERTY_MATCHER_TYPE = Symbol.for("@autometa/assertions/property-matcher");

export interface PropertyAwareMatcher {
  readonly [PROPERTY_MATCHER_TYPE]: true;
  matchProperty(exists: boolean, value: unknown): boolean;
}

export function isPropertyAwareMatcher(candidate: unknown): candidate is PropertyAwareMatcher {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    (candidate as { [PROPERTY_MATCHER_TYPE]?: unknown })[PROPERTY_MATCHER_TYPE] === true &&
    typeof (candidate as { matchProperty?: unknown }).matchProperty === "function"
  );
}

function isAsymmetricValue(candidate: unknown): boolean {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    (candidate as { $$typeof?: unknown }).$$typeof === ASYMMETRIC_MATCHER_TYPE &&
    typeof (candidate as { asymmetricMatch?: unknown }).asymmetricMatch === "function"
  );
}

function isPlainRecord(value: unknown): value is Record<PropertyKey, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonBuiltInObject(value: unknown): value is Record<PropertyKey, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  if (
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof Error ||
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer
  ) {
    return false;
  }
  return true;
}

function hasOwnPropertyMatcher(obj: Record<PropertyKey, unknown>): boolean {
  for (const key of getObjectKeys(obj)) {
    if (isPropertyAwareMatcher(obj[key])) {
      return true;
    }
  }
  return false;
}

const hasOwn = (obj: Record<PropertyKey, unknown>, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

type TesterThis = {
  equals: (
    a: unknown,
    b: unknown,
    customTesters?: Tester[],
    strictCheck?: boolean
  ) => boolean;
};

/**
 * Custom Jest equality tester enabling key-presence matchers (`is.ignored()`, `is.present()`,
 * `is.absent()`, `is.optional()`) inside plain expected objects, even when the key is absent
 * from the actual object.
 */
export function createPropertyMatcherTester(options: {
  readonly subset: boolean;
  readonly strict: boolean;
}): Tester {
  const activePairs = new WeakMap<object, WeakSet<object>>();

  const hasActivePair = (a: object, b: object): boolean =>
    activePairs.get(a)?.has(b) === true;

  const addActivePair = (a: object, b: object): void => {
    let set = activePairs.get(a);
    if (!set) {
      set = new WeakSet<object>();
      activePairs.set(a, set);
    }
    set.add(b);
  };

  const removeActivePair = (a: object, b: object): void => {
    activePairs.get(a)?.delete(b);
  };

  return function propertyMatcherTester(
    this: TesterThis,
    a: unknown,
    b: unknown,
    customTesters: Tester[]
  ): boolean | undefined {
    if (isAsymmetricValue(a) || isAsymmetricValue(b)) {
      return undefined;
    }
    if (!isNonBuiltInObject(a) || !isNonBuiltInObject(b)) {
      return undefined;
    }

    const aHas = isPlainRecord(a) && hasOwnPropertyMatcher(a);
    const bHas = isPlainRecord(b) && hasOwnPropertyMatcher(b);
    if (options.subset ? !bHas : !aHas && !bHas) {
      return undefined;
    }

    const expected = options.subset || bHas ? b : a;
    const actual = expected === b ? a : b;

    if (hasActivePair(actual, expected)) {
      return true;
    }

    if (options.strict && Object.getPrototypeOf(actual) !== Object.getPrototypeOf(expected)) {
      return false;
    }

    const expectedKeys = getObjectKeys(expected);
    const expectedKeySet = new Set<PropertyKey>(expectedKeys);

    addActivePair(actual, expected);
    try {
      for (const key of expectedKeys) {
        const exists = hasOwn(actual, key);
        const expVal = expected[key];
        if (isPropertyAwareMatcher(expVal)) {
          if (!expVal.matchProperty(exists, exists ? actual[key] : undefined)) {
            return false;
          }
          continue;
        }
        if (!exists) {
          if (options.strict || expVal !== undefined) {
            return false;
          }
          continue;
        }
        if (!this.equals(actual[key], expVal, customTesters, options.strict)) {
          return false;
        }
      }

      if (!options.subset) {
        for (const key of getObjectKeys(actual)) {
          if (expectedKeySet.has(key)) {
            continue;
          }
          if (options.strict || actual[key] !== undefined) {
            return false;
          }
        }
      }

      return true;
    } finally {
      removeActivePair(actual, expected);
    }
  };
}
