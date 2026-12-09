import { invalid } from "./errors";
import type { MatcherDef, ParameterType } from "./types";

/** What `defineParameterType` takes in the tree: Cucumber's own shape (D-27). */
export interface ParameterTypeDefinition<N extends string, T> {
  readonly name: N;
  readonly regexp: RegExp | readonly RegExp[];
  readonly transformer: (this: unknown, ...groups: string[]) => T;
}

/** The characters Cucumber Expressions reserve in a parameter name: `{name}` could not be written with them. */
const RESERVED_NAME_CHARACTERS = ["{", "}", "(", ")", "\\", "/"];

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
 */
export function defineParameterType<const N extends string, T>(
  definition: ParameterTypeDefinition<N, T>
): ParameterType<N, Awaited<T>> {
  const { name, regexp, transformer } = definition;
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
  if (typeof transformer !== "function") {
    throw invalid(`defineParameterType("${name}"): transformer must be a function.`);
  }
  const value = Object.freeze({
    kind: "parameterType" as const,
    name,
    regexp: Object.freeze(patterns as RegExp[]),
    transformer,
  });
  return value as unknown as ParameterType<N, Awaited<T>>;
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
}

/** The run-time half of a matcher. */
export interface MatcherRuntime {
  readonly check: (actual: unknown, ...args: any[]) => MatcherVerdict | Promise<MatcherVerdict>;
}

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
 */
export function defineMatcher<S, const A extends readonly unknown[] = []>(definition: {
  check: (actual: S, ...args: A) => MatcherVerdict | Promise<MatcherVerdict>;
}): MatcherDef<S, A> {
  if (typeof definition?.check !== "function") {
    throw invalid("defineMatcher needs a check function: { check: (actual, ...args) => ({ pass }) }.");
  }
  return Object.freeze({ kind: "matcher" as const, check: definition.check }) as unknown as MatcherDef<S, A>;
}
