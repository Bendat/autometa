import { iterableEquality, subsetEquality, typeEquality, type Tester } from "./expect-utils";
import { createPropertyMatcherTester } from "./property-matcher";

export const MATCHER_CALL = "ensure(received)";

export const propertyMatcherEquality = createPropertyMatcherTester({
  subset: false,
  strict: false,
});

export const propertyMatcherStrictEquality = createPropertyMatcherTester({
  subset: false,
  strict: true,
});

export const propertyMatcherSubsetEquality = createPropertyMatcherTester({
  subset: true,
  strict: false,
});

export const EQUALITY_TESTERS: Tester[] = [iterableEquality, propertyMatcherEquality];

export const STRICT_EQUALITY_TESTERS: Tester[] = [
  iterableEquality,
  propertyMatcherStrictEquality,
  typeEquality,
];

export const SUBSET_TESTERS: Tester[] = [
  iterableEquality,
  propertyMatcherSubsetEquality,
  subsetEquality,
];
