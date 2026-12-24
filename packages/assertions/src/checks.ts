/**
 * The checks behind the built-in matchers that compare values, as pure functions. Each returns the verdict a suite-tree
 * `defineMatcher` check returns, so a domain matcher can `return assertionChecks.toMatchTable(actual, rows)` and fail
 * with the built-in's own message and diff. They import nothing from the suite tree.
 *
 * A verdict says whether the value passes and, lazily, what the failure says when the check was not negated or negated.
 * A call a check cannot judge (a subject that is not an array, a date that is not a date) throws the `EnsureError` the
 * built-in matcher throws, so it fails with and without `.not`.
 */
import { asCheck, type AssertionCheckVerdict } from "./core/verdict";
import type { ExpectedTable } from "./ensure";
import {
  checkToBeArrayContaining,
  checkToBeIterableContaining,
  checkToBeObjectContaining,
  checkToContainEqual,
  checkToHaveLength,
  checkToMatchObject,
} from "./matchers/collections";
import { checkToContainExactly, checkToContainInOrder } from "./matchers/collection-checks";
import {
  checkToBeAfter,
  checkToBeBefore,
  checkToBeBetween,
  checkToBeSameDay,
  checkToBeWithin,
} from "./matchers/dates";
import { checkToBe, checkToEqual, checkToStrictEqual } from "./matchers/equality";
import {
  checkToBeCloseTo,
  checkToBeGreaterThan,
  checkToBeGreaterThanOrEqual,
  checkToBeLessThan,
  checkToBeLessThanOrEqual,
} from "./matchers/numeric";
import { checkToHaveProperty } from "./matchers/property";
import { checkToContain, checkToMatch } from "./matchers/string";
import { checkTable, type TableMatcherName } from "./matchers/table";
import {
  checkToEndWith,
  checkToEqualIgnoringCase,
  checkToEqualIgnoringWhitespace,
  checkToMatchLines,
  checkToStartWith,
} from "./matchers/text";

/** Options for the table checks. */
export interface TableCheckOptions {
  /**
   * Names the subject's rows in the message (`orders[0].drink`).
   *
   * @defaultValue `"received"`
   */
  readonly label?: string;
}

const tableCheck = (matcher: TableMatcherName) =>
  asCheck((actual: unknown, expected: ExpectedTable<unknown>, options: TableCheckOptions = {}) =>
    checkTable(matcher, actual, expected, options.label)
  );

/** One check for each built-in matcher that compares values, by matcher name. */
export const assertionChecks = Object.freeze({
  /**
   * Whether the value is the expected one by `Object.is`.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBe("ready", "ready");
   * ```
   */
  toBe: asCheck(checkToBe),
  /**
   * Whether the values are deeply equal; a failure carries the diff.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toEqual({ drink: "Latte" }, { drink: "Mocha" });
   * ```
   */
  toEqual: asCheck(checkToEqual),
  /**
   * Like `toEqual`, and also tells an `undefined` property from a missing one, and classes apart.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toStrictEqual({ drink: "Latte" }, { drink: "Latte", note: undefined });
   * ```
   */
  toStrictEqual: asCheck(checkToStrictEqual),
  /**
   * Whether the object holds the expected subset, at any depth.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toMatchObject({ drink: "Latte", price: 4 }, { drink: "Latte" });
   * ```
   */
  toMatchObject: asCheck(checkToMatchObject),
  /**
   * The same subset comparison as `toMatchObject`, under the other matcher's name.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeObjectContaining({ drink: "Latte", price: 4 }, { price: 4 });
   * ```
   */
  toBeObjectContaining: asCheck(checkToBeObjectContaining),
  /**
   * Whether a property exists at a path and, when a value is given, deeply equals it.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toHaveProperty({ order: { drink: "Latte" } }, "order.drink", "Latte");
   * ```
   */
  toHaveProperty: asCheck(checkToHaveProperty),
  /**
   * Whether a string matches a pattern or holds a substring.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toMatch("Flat White", /white$/i);
   * ```
   */
  toMatch: asCheck(checkToMatch),
  /**
   * Whether a string holds a substring, or an iterable an element.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toContain(["Latte", "Mocha"], "Mocha");
   * ```
   */
  toContain: asCheck(checkToContain),
  /**
   * Whether an array holds an element deeply equal to the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toContainEqual([{ drink: "Latte" }], { drink: "Latte" });
   * ```
   */
  toContainEqual: asCheck(checkToContainEqual),
  /**
   * Whether an array holds every expected element.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeArrayContaining(["Latte", "Mocha"], ["Mocha"]);
   * ```
   */
  toBeArrayContaining: asCheck(checkToBeArrayContaining),
  /**
   * Whether an iterable holds every expected element.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeIterableContaining(new Set(["Latte"]), ["Latte"]);
   * ```
   */
  toBeIterableContaining: asCheck(checkToBeIterableContaining),
  /**
   * Whether the length is the expected one, or within a range.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toHaveLength(["Latte"], { min: 1, max: 3 });
   * ```
   */
  toHaveLength: asCheck(checkToHaveLength),
  /**
   * Whether an array holds exactly these items, in any order.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toContainExactly(["Latte", "Mocha"], ["Mocha", "Latte"]);
   * ```
   */
  toContainExactly: asCheck(checkToContainExactly),
  /**
   * Whether the items appear in this order, with others allowed between them.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toContainInOrder(["grind", "tamp", "brew"], ["grind", "brew"]);
   * ```
   */
  toContainInOrder: asCheck(checkToContainInOrder),
  /**
   * Whether the rows are the table's rows, in order; a failure shows the table diff.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toMatchTable([{ drink: "Latte", price: 4 }], [{ drink: "Latte" }], { label: "orders" });
   * ```
   */
  toMatchTable: tableCheck("toMatchTable"),
  /**
   * Like `toMatchTable`, with the rows in any order.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toMatchTableInAnyOrder([{ drink: "Latte" }], [{ drink: "Latte" }]);
   * ```
   */
  toMatchTableInAnyOrder: tableCheck("toMatchTableInAnyOrder"),
  /**
   * Whether every row of the table is among the rows.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toContainTableRows([{ drink: "Latte" }, { drink: "Mocha" }], [{ drink: "Mocha" }]);
   * ```
   */
  toContainTableRows: tableCheck("toContainTableRows"),
  /**
   * Whether a string starts with a prefix.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toStartWith("order-7", "order-");
   * ```
   */
  toStartWith: asCheck(checkToStartWith),
  /**
   * Whether a string ends with a suffix.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toEndWith("receipt.pdf", ".pdf");
   * ```
   */
  toEndWith: asCheck(checkToEndWith),
  /**
   * Whether two strings are equal once both are lower-cased.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toEqualIgnoringCase("LATTE", "latte");
   * ```
   */
  toEqualIgnoringCase: asCheck(checkToEqualIgnoringCase),
  /**
   * Whether two strings are equal once each run of whitespace is one space.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toEqualIgnoringWhitespace(" Flat  White ", "Flat White");
   * ```
   */
  toEqualIgnoringWhitespace: asCheck(checkToEqualIgnoringWhitespace),
  /**
   * Whether a string has exactly these lines.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toMatchLines("Latte\nTotal: 4", ["Latte", /^Total:/]);
   * ```
   */
  toMatchLines: asCheck(checkToMatchLines),
  /**
   * Whether a number is greater than the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeGreaterThan(5, 4);
   * ```
   */
  toBeGreaterThan: asCheck(checkToBeGreaterThan),
  /**
   * Whether a number is greater than or equal to the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeGreaterThanOrEqual(4, 4);
   * ```
   */
  toBeGreaterThanOrEqual: asCheck(checkToBeGreaterThanOrEqual),
  /**
   * Whether a number is less than the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeLessThan(3, 4);
   * ```
   */
  toBeLessThan: asCheck(checkToBeLessThan),
  /**
   * Whether a number is less than or equal to the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeLessThanOrEqual(4, 4);
   * ```
   */
  toBeLessThanOrEqual: asCheck(checkToBeLessThanOrEqual),
  /**
   * Whether a number is close to the expected one at a precision (2 decimal places unless told).
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeCloseTo(4.501, 4.5, 2);
   * ```
   */
  toBeCloseTo: asCheck(checkToBeCloseTo),
  /**
   * Whether a date is within a tolerance of the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeWithin("2026-01-31T10:00:01Z", "2026-01-31T10:00:00Z", { seconds: 5 });
   * ```
   */
  toBeWithin: asCheck(checkToBeWithin),
  /**
   * Whether a date is strictly before the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeBefore("2026-01-30", "2026-01-31");
   * ```
   */
  toBeBefore: asCheck(checkToBeBefore),
  /**
   * Whether a date is strictly after the expected one.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeAfter("2026-02-01", "2026-01-31");
   * ```
   */
  toBeAfter: asCheck(checkToBeAfter),
  /**
   * Whether a date is between two others, both included.
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeBetween("2026-01-15", "2026-01-01", "2026-01-31");
   * ```
   */
  toBeBetween: asCheck(checkToBeBetween),
  /**
   * Whether two instants fall on the same day in a time zone (UTC unless told).
   *
   * @example
   * ```ts
   * import { assertionChecks } from "@autometa/assertions";
   *
   * const verdict = assertionChecks.toBeSameDay("2026-01-31T23:00:00Z", "2026-01-31", "UTC");
   * ```
   */
  toBeSameDay: asCheck(checkToBeSameDay),
});

export type { AssertionCheckVerdict };
