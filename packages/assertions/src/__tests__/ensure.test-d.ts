import type { EnsureChain, EnsureNegatedChain } from "../ensure";

type Assert<T extends true> = T;

// Base chain value exposure
type BaseValue = EnsureChain<string>["value"];
type NegatedBaseValue = EnsureNegatedChain<boolean>["value"];
export type _baseValue = Assert<[BaseValue] extends [string] ? true : false>;
export type _negatedBaseValue = Assert<[NegatedBaseValue] extends [boolean] ? true : false>;

// toBeDefined narrows when not negated
type DefinedChain = ReturnType<EnsureChain<string | undefined>["toBeDefined"]>;
type DefinedValue = DefinedChain["value"];
export type _definedNarrows = Assert<[DefinedValue] extends [string] ? true : false>;
export type _definedEqualsString = Assert<[string] extends [DefinedValue] ? true : false>;

// Negated toBeDefined retains union
type NegatedDefinedChain = ReturnType<
  EnsureNegatedChain<string | undefined>["toBeDefined"]
>;
type NegatedDefinedValue = NegatedDefinedChain["value"];
export type _negatedDefinedRetains = Assert<
  [NegatedDefinedValue] extends [string | undefined] ? true : false
>;
export type _negatedDefinedAllowsUndefined = Assert<
  [string | undefined] extends [NegatedDefinedValue] ? true : false
>;

// Instance checks
type InstanceNarrows = EnsureChain<Error | TypeError> extends {
  toBeInstanceOf(ctor: typeof TypeError): { value: TypeError };
}
  ? true
  : false;
export type _instanceNarrows = Assert<InstanceNarrows>;

type NegatedInstanceRetains = EnsureNegatedChain<Error | TypeError> extends {
  toBeInstanceOf(ctor: typeof TypeError): { value: Error | TypeError };
}
  ? true
  : false;
export type _negatedInstanceRetains = Assert<NegatedInstanceRetains>;

// Array containment narrows to readonly array when positive
type ArrayContainingNarrows = EnsureChain<readonly number[] | Set<number>> extends {
  toBeArrayContaining(expected: readonly number[]): { value: readonly number[] };
}
  ? true
  : false;
export type _arrayContainingNarrows = Assert<ArrayContainingNarrows>;

type NegatedArrayContainingRetains = EnsureNegatedChain<readonly number[] | Set<number>> extends {
  toBeArrayContaining(expected: readonly number[]): {
    value: readonly number[] | Set<number>;
  };
}
  ? true
  : false;
export type _negatedArrayContainingRetains = Assert<NegatedArrayContainingRetains>;

// Iterable containment narrows iterable branch
type IterableContainingNarrows = EnsureChain<Iterable<number> | number> extends {
  toBeIterableContaining(expected: readonly unknown[]): { value: Iterable<number> };
}
  ? true
  : false;
export type _iterableContainingNarrows = Assert<IterableContainingNarrows>;

type NegatedIterableContainingRetains = EnsureNegatedChain<Iterable<number> | number> extends {
  toBeIterableContaining(expected: readonly unknown[]): { value: Iterable<number> | number };
}
  ? true
  : false;
export type _negatedIterableContainingRetains = Assert<NegatedIterableContainingRetains>;

// Length matcher narrows to length-bearing branch for positive case
type LengthNarrows = EnsureChain<string | number> extends {
  toHaveLength(expected: number): { value: string };
}
  ? true
  : false;
export type _lengthNarrows = Assert<LengthNarrows>;

type NegatedLengthRetains = EnsureNegatedChain<string | number> extends {
  toHaveLength(expected: number): { value: string | number };
}
  ? true
  : false;
export type _negatedLengthRetains = Assert<NegatedLengthRetains>;

// toBe accepts the widened primitive of a literal union, but not other types
type StatusLiteral = "running" | "completed";
type ToBeAcceptsString = EnsureChain<StatusLiteral> extends {
  toBe(expected: string): unknown;
}
  ? true
  : false;
export type _toBeAcceptsWidenedString = Assert<ToBeAcceptsString>;

type ToBeAcceptsNumber = EnsureChain<200 | 201 | 404> extends {
  toBe(expected: number): unknown;
}
  ? true
  : false;
export type _toBeAcceptsWidenedNumber = Assert<ToBeAcceptsNumber>;

type ToBeRejectsWrongPrimitive = EnsureChain<StatusLiteral> extends {
  toBe(expected: number): unknown;
}
  ? false
  : true;
export type _toBeRejectsWrongPrimitive = Assert<ToBeRejectsWrongPrimitive>;

type ToBeKeepsObjectChecking = EnsureChain<{ id: number }> extends {
  toBe(expected: { id: string }): unknown;
}
  ? false
  : true;
export type _toBeKeepsObjectChecking = Assert<ToBeKeepsObjectChecking>;

// toBeTruthy narrows away falsy members when positive
type TruthyValue = ReturnType<EnsureChain<string | null | undefined>["toBeTruthy"]>["value"];
export type _truthyNarrows = Assert<[TruthyValue] extends [string] ? true : false>;

type NegatedTruthyValue = ReturnType<
  EnsureNegatedChain<string | null | undefined>["toBeTruthy"]
>["value"];
export type _negatedTruthyRetains = Assert<
  [string | null | undefined] extends [NegatedTruthyValue] ? true : false
>;

// toMatch narrows to string
type MatchValue = ReturnType<EnsureChain<string | number>["toMatch"]>["value"];
export type _matchNarrows = Assert<[MatchValue] extends [string] ? true : false>;
