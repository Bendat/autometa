import { equals } from "../core/expect-utils";

import { EnsureError } from "../assertion-error";
import { EQUALITY_TESTERS, MATCHER_CALL } from "../core/constants";
import { type MatcherContext, shouldFail } from "../core/context";
import { capped, indent, plural, showExpected, showReceived } from "../core/describe";
import { buildFailureBody, buildFailureMessage } from "../core/messages";
import { type AssertionCheckVerdict, attempt, refuse, settle } from "../core/verdict";
import { withoutCollection } from "../soft/scope";
import { EnsureAggregateError } from "../soft/failures";
import { isMatcherValue } from "./asymmetric";

/**
 * The collection matchers that explain themselves: `toSatisfyAll`, `toSatisfyAny`,
 * `toContainExactly`, `toContainInOrder`, `toBeSorted`, `toHaveUniqueItems` and `toBeEmpty`.
 *
 * Each names the element (by index) and says why it failed, so a failure never needs the
 * array printed in full to be understood. A subject that is not an array fails, with or
 * without `.not`: `not.toBeSorted()` on `undefined` is a bug in the test, not a pass.
 */

export type CollectionMatcherName =
  | "toSatisfyAll"
  | "toSatisfyAny"
  | "toContainExactly"
  | "toContainInOrder"
  | "toBeSorted"
  | "toHaveUniqueItems"
  | "toBeEmpty";

function arrayValue(matcher: CollectionMatcherName, value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) {
    refuse(matcher, {
      message: buildFailureMessage(matcher, "Expected value to be an array", { actual: value }),
      actual: value,
      expected: "array",
    });
  }
  return denseCopy(value as readonly unknown[]);
}

function requireArray<T>(ctx: MatcherContext<T>, matcher: CollectionMatcherName): readonly unknown[] {
  return attempt(ctx, () => arrayValue(matcher, ctx.value));
}

/**
 * The elements of an array with every index visited: a hole in a sparse array is an `undefined`
 * element, which is what `array[i]` reads. `forEach`, `map` and `flatMap` skip holes, so each
 * matcher here works on this copy instead.
 */
function denseCopy(array: readonly unknown[]): readonly unknown[] {
  return Array.from(array);
}

function arrayArgument(matcher: CollectionMatcherName, expected: unknown): readonly unknown[] {
  if (!Array.isArray(expected)) {
    refuse(matcher, {
      message: buildFailureMessage(matcher, "Expected the argument to be an array of items", {
        actual: expected,
      }),
      actual: expected,
    });
  }
  return denseCopy(expected as readonly unknown[]);
}

const subjectName = <T>(ctx: MatcherContext<T>): string => ctx.label ?? "received";

// ---------------------------------------------------------------------------------------------
// toSatisfyAll / toSatisfyAny
// ---------------------------------------------------------------------------------------------

/** What `toSatisfyAll` and `toSatisfyAny` run on each element. */
export type SatisfyCheck = ((element: object, index: number) => unknown) | { asymmetricMatch(other: unknown): boolean };

/** Builds the hard chain handed to a callback, labelled with the element's place. */
export type ElementChain = (element: unknown, index: number) => object;

type Verdict = { readonly pass: true } | { readonly pass: false; readonly reason: string };

const PASSED: Verdict = { pass: true };

function isThenable(candidate: unknown): boolean {
  return (
    (typeof candidate === "object" || typeof candidate === "function") &&
    candidate !== null &&
    typeof (candidate as { then?: unknown }).then === "function"
  );
}

/**
 * An assertion's own message, without the header and footer every message carries: what the
 * matcher said, then its Expected and Received lines. Listed under the element it failed on.
 */
function explain(error: EnsureError | EnsureAggregateError): string {
  if (error instanceof EnsureAggregateError) {
    return error.message;
  }
  // The first line is the matcher call, which the reason replaces with the matcher's name; the sections after it
  // are the base message, then the values and any diff.
  const body = error.message.startsWith(MATCHER_CALL)
    ? error.message.slice(error.message.indexOf("\n") + 1)
    : error.message;
  const sections = body
    .split("\n\n")
    .filter((section) => !/^(Received \S|Matcher:)/.test(section));
  const [first, ...rest] = sections;
  return [`${error.matcher}: ${first ?? ""}`, ...rest].join("\n");
}

function verdictFor(
  matcher: CollectionMatcherName,
  check: SatisfyCheck,
  element: unknown,
  index: number,
  chainOf: ElementChain
): Verdict {
  if (isMatcherValue(check)) {
    return check.asymmetricMatch(element)
      ? PASSED
      : { pass: false, reason: `does not match ${check.toAsymmetricMatcher()}` };
  }

  let outcome: unknown;
  try {
    // The callback gets a hard chain, and a hard `ensure(...)` inside it must throw too: in an
    // `ensure.all` block it would be collected, and a collected failure reads as a pass.
    outcome = withoutCollection(() =>
      (check as (element: object, index: number) => unknown)(chainOf(element, index), index)
    );
  } catch (error) {
    if (error instanceof EnsureError || error instanceof EnsureAggregateError) {
      return { pass: false, reason: explain(error) };
    }
    throw error;
  }
  if (isThenable(outcome)) {
    // The promise is abandoned: its rejection, if any, would otherwise be reported as unhandled
    // and could fail an unrelated test or end the process. The TypeError below is the report.
    (outcome as PromiseLike<unknown>).then(undefined, () => undefined);
    throw new TypeError(
      `${matcher}: the callback returned a promise. It must be synchronous, so that each element's verdict is known before the next one is checked.`
    );
  }
  return outcome === false ? { pass: false, reason: "the callback returned false" } : PASSED;
}

function requireCheck<T>(ctx: MatcherContext<T>, matcher: CollectionMatcherName, check: unknown): void {
  if (typeof check !== "function" && !isMatcherValue(check)) {
    ctx.fail(matcher, {
      message: buildFailureMessage(
        matcher,
        "Expected the argument to be a matcher value (is.*) or a function that takes the element's chain",
        { actual: check }
      ),
      actual: check,
    });
  }
}

function describeCheck(check: SatisfyCheck): string {
  return isMatcherValue(check) ? check.toAsymmetricMatcher() : "the callback";
}

function failedElements(
  name: string,
  elements: readonly { readonly index: number; readonly element: unknown; readonly reason: string }[]
): string {
  const { shown, more } = capped(elements);
  const lines = shown.map(
    ({ index, element, reason }) => `${name}[${index}]: ${showReceived(element)}\n${indent(reason)}`
  );
  return [...lines, more].filter((line) => line.length > 0).join("\n\n");
}

/** `toSatisfyAll(check)`: every element passes `check`. An empty array satisfies it. */
export function assertToSatisfyAll<T>(
  ctx: MatcherContext<T>,
  check: SatisfyCheck,
  chainOf: ElementChain
): void {
  requireCheck(ctx, "toSatisfyAll", check);
  const elements = requireArray(ctx, "toSatisfyAll");
  const failed: { index: number; element: unknown; reason: string }[] = [];
  elements.forEach((element, index) => {
    const verdict = verdictFor("toSatisfyAll", check, element, index, chainOf);
    if (!verdict.pass) {
      failed.push({ index, element, reason: verdict.reason });
    }
  });

  const pass = failed.length === 0;
  if (!shouldFail(pass, ctx.negated)) {
    return;
  }
  const name = subjectName(ctx);
  const message = ctx.negated
    ? `Expected at least one element not to satisfy ${describeCheck(check)}, but all ${plural(elements.length, "element")} did.`
    : `${failed.length} of ${plural(elements.length, "element")} did not satisfy ${describeCheck(check)}.`;
  ctx.fail("toSatisfyAll", {
    message: buildFailureMessage("toSatisfyAll", message, {
      extra: ctx.negated ? [] : [failedElements(name, failed)],
    }),
    actual: ctx.value,
  });
}

/** `toSatisfyAny(check)`: at least one element passes `check`. An empty array never does. */
export function assertToSatisfyAny<T>(
  ctx: MatcherContext<T>,
  check: SatisfyCheck,
  chainOf: ElementChain
): void {
  requireCheck(ctx, "toSatisfyAny", check);
  const elements = requireArray(ctx, "toSatisfyAny");
  const failed: { index: number; element: unknown; reason: string }[] = [];
  const passed: number[] = [];
  elements.forEach((element, index) => {
    const verdict = verdictFor("toSatisfyAny", check, element, index, chainOf);
    if (verdict.pass) {
      passed.push(index);
    } else {
      failed.push({ index, element, reason: verdict.reason });
    }
  });

  const pass = passed.length > 0;
  if (!shouldFail(pass, ctx.negated)) {
    return;
  }
  const name = subjectName(ctx);
  if (ctx.negated) {
    const { shown, more } = capped(passed);
    const lines = shown.map((index) => `${name}[${index}]: ${showReceived(elements[index])}`);
    ctx.fail("toSatisfyAny", {
      message: buildFailureMessage(
        "toSatisfyAny",
        `Expected no element to satisfy ${describeCheck(check)}, but ${plural(passed.length, "element")} did.`,
        { extra: [[...lines, more].filter((line) => line.length > 0).join("\n")] }
      ),
      actual: ctx.value,
    });
  }
  ctx.fail("toSatisfyAny", {
    message: buildFailureMessage(
      "toSatisfyAny",
      elements.length === 0
        ? `Expected an element to satisfy ${describeCheck(check)}, but the array is empty.`
        : `None of the ${plural(elements.length, "element")} satisfied ${describeCheck(check)}.`,
      { extra: [failedElements(name, failed)] }
    ),
    actual: ctx.value,
  });
}

// ---------------------------------------------------------------------------------------------
// toContainExactly / toContainInOrder
// ---------------------------------------------------------------------------------------------

/**
 * Pairs each expected item with a distinct received item that equals it (matcher values count),
 * choosing pairs so that as many as possible are matched. A greedy pass would fail
 * `[is.any(String), "a"]` against `["a", "b"]`; this does not.
 */
function pairItems(
  received: readonly unknown[],
  expected: readonly unknown[]
): { readonly missing: number[]; readonly unexpected: number[] } {
  const fits = expected.map((item) =>
    received.map((entry) => equals(entry, item, EQUALITY_TESTERS))
  );
  const owner: number[] = received.map(() => -1);

  const assign = (e: number, seen: boolean[]): boolean => {
    for (let r = 0; r < received.length; r += 1) {
      if (fits[e]?.[r] && !seen[r]) {
        seen[r] = true;
        const current = owner[r] as number;
        if (current === -1 || assign(current, seen)) {
          owner[r] = e;
          return true;
        }
      }
    }
    return false;
  };

  const missing: number[] = [];
  expected.forEach((_item, e) => {
    if (!assign(e, [])) {
      missing.push(e);
    }
  });
  const unexpected = owner.flatMap((e, r) => (e === -1 ? [r] : []));
  return { missing, unexpected };
}

/** `toContainExactly(items)`: the same items, in any order, with the same duplicates. */
export function checkToContainExactly(actual: unknown, expectedItems: readonly unknown[]): AssertionCheckVerdict {
  const received = arrayValue("toContainExactly", actual);
  const expected = arrayArgument("toContainExactly", expectedItems);
  const { missing, unexpected } = pairItems(received, expected);

  return {
    pass: missing.length === 0 && unexpected.length === 0,
    message: (negated) => {
      if (negated) {
        return buildFailureBody(
          "Expected the array not to contain exactly these items (in any order), but it does.",
          { expected, actual: received }
        );
      }
      const sections: string[] = [];
      if (missing.length > 0) {
        const { shown, more } = capped(missing);
        sections.push(
          [
            "Missing from received (expected, but not found):",
            ...shown.map((e) => `  - ${showExpected(expected[e])}`),
            ...(more ? [`  ${more}`] : []),
          ].join("\n")
        );
      }
      if (unexpected.length > 0) {
        const { shown, more } = capped(unexpected);
        sections.push(
          [
            "Unexpected in received (found, but not expected):",
            ...shown.map((r) => `  + [${r}] ${showReceived(received[r])}`),
            ...(more ? [`  ${more}`] : []),
          ].join("\n")
        );
      }
      return buildFailureBody(
        `The array does not contain exactly the expected items (order ignored): expected ${plural(expected.length, "item")}, received ${plural(received.length, "item")}.`,
        { expected, actual: received, extra: sections }
      );
    },
    expected,
    actual: received,
  };
}

export function assertToContainExactly<T>(ctx: MatcherContext<T>, expected: readonly unknown[]): void {
  settle(ctx, "toContainExactly", () => checkToContainExactly(ctx.value, expected));
}

/**
 * `toContainInOrder(items)`: the items appear in this order, not necessarily next to each other
 * (the expected items are a subsequence of the array). Other items may sit between them.
 */
export function checkToContainInOrder(actual: unknown, expectedItems: readonly unknown[]): AssertionCheckVerdict {
  const received = arrayValue("toContainInOrder", actual);
  const expected = arrayArgument("toContainInOrder", expectedItems);

  const found: number[] = [];
  let from = 0;
  let stuck = -1;
  for (let e = 0; e < expected.length; e += 1) {
    let at = -1;
    for (let r = from; r < received.length; r += 1) {
      if (equals(received[r], expected[e], EQUALITY_TESTERS)) {
        at = r;
        break;
      }
    }
    if (at === -1) {
      stuck = e;
      break;
    }
    found.push(at);
    from = at + 1;
  }

  const whereStuck = (): string => {
    const item = expected[stuck];
    const after = stuck === 0 ? undefined : (found[stuck - 1] as number);
    const anywhere = received.findIndex((entry) => equals(entry, item, EQUALITY_TESTERS));
    const earlier = stuck === 1 ? `Item 0 was found, at index ${found[0]}.` : `Items 0 to ${stuck - 1} were found, at indexes ${found.join(", ")}.`;
    return after === undefined
      ? `Expected item ${stuck} ${showExpected(item)} is not in the array.`
      : anywhere === -1
        ? `Expected item ${stuck} ${showExpected(item)} is not in the array. ${earlier}`
        : `Expected item ${stuck} ${showExpected(item)} comes after item ${stuck - 1} (at index ${after}), but it is only at index ${anywhere}, before it.`;
  };

  return {
    pass: stuck === -1,
    message: (negated) =>
      negated
        ? buildFailureBody("Expected the array not to contain these items in this order, but it does.", {
            expected,
            actual: received,
            extra: [`They are at indexes ${found.join(", ")}.`],
          })
        : buildFailureBody(`The array does not contain the expected items in order. ${whereStuck()}`, {
            expected,
            actual: received,
          }),
    expected,
    actual: received,
  };
}

export function assertToContainInOrder<T>(ctx: MatcherContext<T>, expected: readonly unknown[]): void {
  settle(ctx, "toContainInOrder", () => checkToContainInOrder(ctx.value, expected));
}

// ---------------------------------------------------------------------------------------------
// toBeSorted / toHaveUniqueItems
// ---------------------------------------------------------------------------------------------

/** Where an element's sort key, or its identity, comes from: a property name or a function. */
export type ItemKey = PropertyKey | ((element: never) => unknown);

export interface SortedOptions {
  readonly by?: ItemKey;
  readonly order?: "asc" | "desc";
}

export interface UniqueOptions {
  readonly by?: ItemKey;
}

function describeKey(by: ItemKey | undefined): string | undefined {
  if (by === undefined) {
    return undefined;
  }
  return typeof by === "function" ? "the `by` function" : `\`${String(by)}\``;
}

function keyOf(element: unknown, by: ItemKey | undefined): { readonly ok: true; readonly key: unknown } | { readonly ok: false } {
  if (by === undefined) {
    return { ok: true, key: element };
  }
  if (typeof by === "function") {
    return { ok: true, key: (by as (element: unknown) => unknown)(element) };
  }
  if ((typeof element !== "object" && typeof element !== "function") || element === null) {
    return { ok: false };
  }
  return { ok: true, key: (element as Record<PropertyKey, unknown>)[by] };
}

type SortValue =
  | { readonly kind: "number"; readonly value: number | bigint }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "date"; readonly value: number };

function sortValue(candidate: unknown): SortValue | undefined {
  if (typeof candidate === "number") {
    return Number.isNaN(candidate) ? undefined : { kind: "number", value: candidate };
  }
  if (typeof candidate === "bigint") {
    return { kind: "number", value: candidate };
  }
  if (typeof candidate === "string") {
    return { kind: "string", value: candidate };
  }
  if (candidate instanceof Date) {
    const time = candidate.getTime();
    return Number.isNaN(time) ? undefined : { kind: "date", value: time };
  }
  return undefined;
}

function compareKeys(a: SortValue, b: SortValue): number | undefined {
  if (a.kind !== b.kind) {
    return undefined;
  }
  return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
}

/**
 * `toBeSorted({ by, order })`: ascending by default; equal neighbours are fine. Numbers, bigints,
 * strings (by UTF-16 code unit, as `Array.prototype.sort` does) and valid Dates can be compared;
 * a value of another kind, or two of different kinds, is reported as such.
 */
export function assertToBeSorted<T>(ctx: MatcherContext<T>, options: SortedOptions = {}): void {
  const received = requireArray(ctx, "toBeSorted");
  const order = options.order ?? "asc";
  if (order !== "asc" && order !== "desc") {
    ctx.fail("toBeSorted", {
      message: buildFailureMessage("toBeSorted", 'Expected `order` to be "asc" or "desc"', {
        actual: order,
      }),
      actual: order,
    });
  }
  const name = subjectName(ctx);
  const by = options.by;
  const through = describeKey(by);

  const keys: { readonly element: unknown; readonly key: SortValue }[] = [];
  for (let index = 0; index < received.length; index += 1) {
    const element = received[index];
    const resolved = keyOf(element, by);
    if (!resolved.ok) {
      ctx.fail("toBeSorted", {
        message: buildFailureMessage(
          "toBeSorted",
          `Cannot read ${through} of ${name}[${index}]: it is not an object.`,
          { actual: element }
        ),
        actual: element,
      });
    }
    const key = sortValue((resolved as { key: unknown }).key);
    if (key === undefined) {
      ctx.fail("toBeSorted", {
        message: buildFailureMessage(
          "toBeSorted",
          `Cannot compare ${name}[${index}]${through ? ` (${through})` : ""}: ${showReceived((resolved as { key: unknown }).key)} is not a number, bigint, string or valid Date.`,
          { actual: element }
        ),
        actual: element,
      });
    }
    keys.push({ element, key: key as SortValue });
  }

  let outOfOrder = -1;
  for (let index = 1; index < keys.length; index += 1) {
    const previous = keys[index - 1] as (typeof keys)[number];
    const current = keys[index] as (typeof keys)[number];
    const comparison = compareKeys(previous.key, current.key);
    if (comparison === undefined) {
      ctx.fail("toBeSorted", {
        message: buildFailureMessage(
          "toBeSorted",
          `Cannot compare ${name}[${index - 1}] with ${name}[${index}]: one is a ${previous.key.kind}, the other a ${current.key.kind}.`,
          { actual: received }
        ),
        actual: received,
      });
    }
    // Keep scanning after the first out-of-order pair, so that every pair is checked for
    // comparability: an incomparable pair later in the array fails whatever the `.not`.
    const wrong = order === "asc" ? (comparison as number) > 0 : (comparison as number) < 0;
    if (wrong && outOfOrder === -1) {
      outOfOrder = index;
    }
  }

  const pass = outOfOrder === -1;
  if (!shouldFail(pass, ctx.negated)) {
    return;
  }
  const direction = order === "asc" ? "ascending" : "descending";
  if (ctx.negated) {
    ctx.fail("toBeSorted", {
      message: buildFailureMessage(
        "toBeSorted",
        `Expected the array not to be sorted ${direction}${through ? ` by ${through}` : ""}, but it is.`,
        { actual: received }
      ),
      actual: received,
    });
  }

  const before = keys[outOfOrder - 1] as (typeof keys)[number];
  const after = keys[outOfOrder] as (typeof keys)[number];
  const pairLine = (index: number, entry: (typeof keys)[number]): string =>
    by === undefined
      ? `  ${name}[${index}]: ${showReceived(entry.element)}`
      : `  ${name}[${index}]: ${showReceived(entry.element)}  (${through}: ${showReceived(entry.key.kind === "date" ? new Date(entry.key.value) : entry.key.value)})`;
  ctx.fail("toBeSorted", {
    message: buildFailureMessage(
      "toBeSorted",
      `The array is not sorted ${direction}${through ? ` by ${through}` : ""}. The first pair out of order is ${name}[${outOfOrder - 1}] and ${name}[${outOfOrder}]:`,
      {
        extra: [[pairLine(outOfOrder - 1, before), pairLine(outOfOrder, after)].join("\n")],
      }
    ),
    actual: received,
  });
}

/**
 * `toHaveUniqueItems({ by })`: no two items are deeply equal, or, with `by`, no two items have
 * deeply equal keys. The failure names every item that repeats an earlier one.
 */
export function assertToHaveUniqueItems<T>(ctx: MatcherContext<T>, options: UniqueOptions = {}): void {
  const received = requireArray(ctx, "toHaveUniqueItems");
  const name = subjectName(ctx);
  const by = options.by;
  const through = describeKey(by);

  const keys: unknown[] = [];
  received.forEach((element, index) => {
    const resolved = keyOf(element, by);
    if (!resolved.ok) {
      ctx.fail("toHaveUniqueItems", {
        message: buildFailureMessage(
          "toHaveUniqueItems",
          `Cannot read ${through} of ${name}[${index}]: it is not an object.`,
          { actual: element }
        ),
        actual: element,
      });
    }
    keys.push((resolved as { key: unknown }).key);
  });

  const repeats: { readonly index: number; readonly first: number }[] = [];
  for (let index = 1; index < keys.length; index += 1) {
    const first = keys.findIndex(
      (key, earlier) => earlier < index && equals(key, keys[index], EQUALITY_TESTERS)
    );
    if (first !== -1) {
      repeats.push({ index, first });
    }
  }

  const pass = repeats.length === 0;
  if (!shouldFail(pass, ctx.negated)) {
    return;
  }
  if (ctx.negated) {
    ctx.fail("toHaveUniqueItems", {
      message: buildFailureMessage(
        "toHaveUniqueItems",
        `Expected the array to contain repeated items${through ? ` (by ${through})` : ""}, but all ${plural(received.length, "item")} are unique.`,
        { actual: received }
      ),
      actual: received,
    });
  }

  const { shown, more } = capped(repeats);
  const lines = shown.map(({ index, first }) =>
    by === undefined
      ? `  ${name}[${index}] repeats ${name}[${first}]: ${showReceived(received[index])}`
      : `  ${name}[${index}] repeats ${name}[${first}], both have ${through} ${showReceived(keys[index])}`
  );
  ctx.fail("toHaveUniqueItems", {
    message: buildFailureMessage(
      "toHaveUniqueItems",
      `${plural(repeats.length, "item")} repeat${repeats.length === 1 ? "s" : ""} an earlier item${through ? ` (by ${through})` : ""}.`,
      { extra: [[...lines, ...(more ? [`  ${more}`] : [])].join("\n")] }
    ),
    actual: received,
  });
}

// ---------------------------------------------------------------------------------------------
// toBeEmpty
// ---------------------------------------------------------------------------------------------

interface Measure {
  readonly size: number;
  readonly unit: "character" | "item" | "property";
}

function measure(value: unknown): Measure | undefined {
  if (typeof value === "string") {
    return { size: value.length, unit: "character" };
  }
  if (Array.isArray(value)) {
    return { size: value.length, unit: "item" };
  }
  if (value instanceof Map || value instanceof Set) {
    return { size: value.size, unit: "item" };
  }
  if (typeof value === "object" && value !== null) {
    if (typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function") {
      return { size: Array.from(value as Iterable<unknown>).length, unit: "item" };
    }
    // Own enumerable symbol keys are properties too: `{ [Symbol("data")]: 1 }` is not empty.
    const symbols = Object.getOwnPropertySymbols(value).filter((key) =>
      Object.prototype.propertyIsEnumerable.call(value, key)
    );
    return { size: Object.keys(value).length + symbols.length, unit: "property" };
  }
  return undefined;
}

/**
 * `toBeEmpty()`: a string with no characters, an array, typed array, Map, Set or other iterable
 * with no entries, or a plain object with no own enumerable properties, string or symbol keys
 * alike (its `length`, if it has one, is just a property). Anything else fails, with or
 * without `.not`.
 */
export function assertToBeEmpty<T>(ctx: MatcherContext<T>): void {
  const measured = measure(ctx.value);
  if (measured === undefined) {
    ctx.fail("toBeEmpty", {
      message: buildFailureMessage(
        "toBeEmpty",
        "Expected value to be a string, an array, a Map, a Set, another iterable or an object",
        { actual: ctx.value }
      ),
      actual: ctx.value,
    });
  }

  const { size, unit } = measured as Measure;
  if (!shouldFail(size === 0, ctx.negated)) {
    return;
  }
  ctx.fail("toBeEmpty", {
    message: buildFailureMessage(
      "toBeEmpty",
      ctx.negated
        ? "Expected value not to be empty, but it is."
        : `Expected value to be empty, but it has ${plural(size, unit, unit === "property" ? "properties" : undefined)}.`,
      { actual: ctx.value }
    ),
    actual: ctx.value,
  });
}
