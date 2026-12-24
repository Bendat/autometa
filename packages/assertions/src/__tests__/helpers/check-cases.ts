/** Inputs that each comparing matcher passes and fails on, shared by the checks' tests. */
export interface CheckCase {
  readonly name: string;
  readonly passing: readonly (readonly unknown[])[];
  readonly failing: readonly (readonly unknown[])[];
}

const rows = [
  { drink: "Latte", price: 4 },
  { drink: "Mocha", price: 5 },
];
const table = { raw: () => [["drink"], ["Latte"], ["Mocha"]], hashes: () => [{ drink: "Latte" }, { drink: "Mocha" }] };
const day = "2026-01-02T10:00:00Z";
const later = "2026-01-04T10:00:00Z";

export const CHECK_CASES: readonly CheckCase[] = [
  { name: "toBe", passing: [[1, 1]], failing: [[1, 2], [{ a: 1 }, { a: 1 }]] },
  { name: "toEqual", passing: [[{ a: 1 }, { a: 1 }]], failing: [[{ a: 1 }, { a: 2 }], ["x", "y"], [undefined, 1]] },
  { name: "toStrictEqual", passing: [[[1], [1]]], failing: [[{ a: 1 }, { a: 1, b: undefined }]] },
  { name: "toMatchObject", passing: [[{ a: 1, b: 2 }, { a: 1 }]], failing: [[{ a: 1 }, { a: 2 }], [5, { a: 2 }]] },
  { name: "toBeObjectContaining", passing: [[{ a: 1, b: 2 }, { a: 1 }]], failing: [[{ a: 1 }, { a: 2 }], [null, { a: 2 }]] },
  {
    name: "toHaveProperty",
    passing: [[{ a: { b: 1 } }, "a.b"], [{ a: 1 }, "a", 1], [{ a: undefined }, "a", undefined]],
    failing: [[{}, "a"], [{ a: { x: 1 } }, "a", { x: 2 }], [null, "a"]],
  },
  { name: "toMatch", passing: [["latte", "att"], ["latte", /tte$/]], failing: [["latte", "mocha"], [5, "a"]] },
  { name: "toContain", passing: [["latte", "att"], [[1, 2], 2], ["Latte", "LAT", { ignoreCase: true }]], failing: [["latte", "x"], [[1, 2], 3], [5, 1]] },
  { name: "toContainEqual", passing: [[[{ a: 1 }], { a: 1 }]], failing: [[[{ a: 1 }], { a: 2 }], ["a", "a"]] },
  { name: "toBeArrayContaining", passing: [[[1, 2], [2]]], failing: [[[1, 2], [3]], [5, [1]]] },
  { name: "toBeIterableContaining", passing: [[new Set([1, 2]), [2]]], failing: [[new Set([1]), [3]], [5, [1]]] },
  { name: "toHaveLength", passing: [[[1], 1], ["abc", { min: 1, max: 3 }]], failing: [[[1], 2], [[1], { min: 2 }], ["abcd", { max: 3 }], [5, 1]] },
  { name: "toContainExactly", passing: [[[1, 2], [2, 1]]], failing: [[[1, 2], [1, 3]]] },
  { name: "toContainInOrder", passing: [[[1, 2, 3], [1, 3]]], failing: [[[1, 2, 3], [3, 1]], [[1], [2]]] },
  { name: "toMatchTable", passing: [[rows, table], [rows, rows]], failing: [[[rows[1], rows[0]], table], [rows, [{ drink: "Latte", price: 1 }]]] },
  { name: "toMatchTableInAnyOrder", passing: [[[rows[1], rows[0]], table]], failing: [[[rows[0]], table]] },
  { name: "toContainTableRows", passing: [[rows, [{ drink: "Mocha" }]]], failing: [[rows, [{ drink: "Flat White" }]]] },
  { name: "toStartWith", passing: [["latte", "lat"]], failing: [["latte", "moc"]] },
  { name: "toEndWith", passing: [["latte", "tte"]], failing: [["latte", "cha"]] },
  { name: "toEqualIgnoringCase", passing: [["LATTE", "latte"]], failing: [["latte", "mocha"]] },
  { name: "toEqualIgnoringWhitespace", passing: [[" flat  white ", "flat white"]], failing: [["flatwhite", "flat white"]] },
  { name: "toMatchLines", passing: [["a\nb", ["a", /b/]]], failing: [["a\nb", ["a", "c"]]] },
  { name: "toBeGreaterThan", passing: [[2, 1]], failing: [[1, 2]] },
  { name: "toBeGreaterThanOrEqual", passing: [[2, 2]], failing: [[1, 2]] },
  { name: "toBeLessThan", passing: [[1, 2]], failing: [[2, 1]] },
  { name: "toBeLessThanOrEqual", passing: [[2, 2]], failing: [[3, 2]] },
  { name: "toBeCloseTo", passing: [[1.001, 1], [1.4, 1, 0]], failing: [[1.1, 1]] },
  { name: "toBeWithin", passing: [[day, day, { seconds: 1 }]], failing: [[later, day, { minutes: 1 }]] },
  { name: "toBeBefore", passing: [[day, later]], failing: [[later, day], [day, day]] },
  { name: "toBeAfter", passing: [[later, day]], failing: [[day, later]] },
  { name: "toBeBetween", passing: [[day, day, later]], failing: [[later, day, day]] },
  { name: "toBeSameDay", passing: [[day, "2026-01-02T23:00:00Z"]], failing: [[day, later], [day, later, "Europe/Dublin"]] },
];

/** Calls a matcher cannot judge: the built-in fails them with and without `.not`. */
export const REFUSED_CASES: readonly (readonly [string, readonly unknown[]])[] = [
  ["toMatchObject", [{}, 5]],
  ["toContain", [[1], 1, { ignoreCase: true }]],
  ["toContain", ["abc", 1]],
  ["toHaveLength", [[1], { min: 3, max: 1 }]],
  ["toContainExactly", ["a", []]],
  ["toContainExactly", [[], "a"]],
  ["toContainInOrder", [5, []]],
  ["toMatchTable", [5, []]],
  ["toMatchTable", [[{ a: 1 }], 5]],
  ["toMatchTable", [[{ a: 1 }], [5]]],
  ["toMatchTable", [[{ a: 1 }], [{ zzz: 1 }]]],
  ["toStartWith", [5, "a"]],
  ["toEndWith", ["a", 5]],
  ["toEqualIgnoringCase", [5, "a"]],
  ["toMatchLines", ["a", "a"]],
  ["toBeGreaterThan", ["1", 0]],
  ["toBeLessThan", [1, Number.NaN]],
  ["toBeCloseTo", [1, 1, -1]],
  ["toBeWithin", [0, 0, {}]],
  ["toBeBefore", ["nope", 0]],
  ["toBeBetween", [0, 5, 1]],
  ["toBeSameDay", [0, 0, "Nowhere/Town"]],
];
