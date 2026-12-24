// The words of an assertion record, as a step lists it: "status is 201", "total is '10.00' (got '9.5')".
import { isUnnamed } from "./failure-text.js";

/** What the report reads of `application/vnd.autometa.assertion+json` (`AssertionRecord` in `@autometa/messages`). */
export interface AssertionRow {
  matcher: string;
  label?: string;
  mode?: "hard" | "soft" | "polled";
  passed: boolean;
  source?: string;
  expected?: string;
  compared?: { actual?: string; truncated?: boolean; columns?: string[]; rows?: number };
  attempts?: number;
  lastFailure?: string;
  folded?: {
    checked: number;
    failed: number;
    total?: number;
    failures?: { index: number; matcher: string; label?: string; message: string }[];
  };
  failure?: { message: string; expected?: unknown; actual?: unknown };
  withheld?: boolean;
  omitted?: { passed: number; failed?: number };
}

const VERBS: Record<string, string> = {
  toBe: "is",
  toEqual: "equals",
  toStrictEqual: "strictly equals",
  toMatch: "matches",
  toMatchObject: "matches",
  toContain: "contains",
  toContainEqual: "contains",
  toContainExactly: "contains exactly",
  toContainInOrder: "contains in order",
  toContainTableRows: "contains the table's rows",
  toMatchTable: "matches the table",
  toMatchTableInAnyOrder: "matches the table in any order",
  toMatchLines: "matches the lines",
  toStartWith: "starts with",
  toEndWith: "ends with",
  toEqualIgnoringCase: "equals, ignoring case,",
  toEqualIgnoringWhitespace: "equals, ignoring whitespace,",
  toSatisfyAll: "all satisfy",
  toSatisfyAny: "has one that satisfies",
  toThrow: "throws",
  // The checks of a mapped HTTP step, named for what they check.
  status: "is",
  header: "is",
  body: "is",
};

const spaced = (name: string): string =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/\b[A-Z](?=[a-z])/g, (c) => c.toLowerCase());

/** `toBeGreaterThan` reads "is greater than", `toHaveStatus` "has status"; an unknown name is written as it is. */
const verbOf = (name: string): string => {
  const known = VERBS[name];
  if (known) {
    return known;
  }
  const match = /^to(Be|Have)([A-Z].*)?$/.exec(name);
  if (!match) {
    return name;
  }
  const rest = match[2] ? ` ${spaced(match[2])}` : "";
  return `${match[1] === "Be" ? "is" : "has"}${rest}`;
};

const negate = (verb: string, name: string): string => {
  if (verb === name) {
    return `not ${verb}`;
  }
  if (/^is\b/.test(verb)) {
    return verb.replace(/^is/, "is not");
  }
  const [first = "", ...rest] = verb.split(" ");
  const base =
    first === "has" ? "have" : first.replace(/(ch)es\b/, "$1").replace(/s(,?)$/, "$1");
  return ["does not", base, ...rest].join(" ");
};

/** `matcher` in words: `resolves.not.toBe` reads "resolves to a value that is not" at its plainest. */
export function phraseOf(matcher: string): string {
  const parts = matcher.split(".");
  const name = parts.pop() ?? matcher;
  const not = parts.includes("not");
  const verb = not ? negate(verbOf(name), name) : verbOf(name);
  if (parts.includes("resolves")) {
    return `resolves, and ${verb}`;
  }
  if (parts.includes("rejects")) {
    return not ? "does not reject with" : "rejects with";
  }
  return verb;
}

const GOT_LIMIT = 40;

/** A short actual value of a failure, to say beside what was expected. */
const gotOf = (row: AssertionRow): string | undefined => {
  const actual = row.failure?.actual;
  if (row.passed || actual === undefined || (typeof actual === "object" && actual !== null)) {
    return undefined;
  }
  const text = typeof actual === "string" ? `'${actual}'` : String(actual);
  return text.length <= GOT_LIMIT ? text : undefined;
};

const foldedText = (row: AssertionRow): string => {
  const { checked, failed, total } = row.folded as NonNullable<AssertionRow["folded"]>;
  const passed = `${checked - failed} of ${checked} passed`;
  const stopped =
    total !== undefined && total > checked ? `, stopped before the other ${total - checked}` : "";
  return `${row.label ?? "each element"}: ${passed}${stopped}`;
};

const tableText = (row: AssertionRow): string => {
  const { rows, columns } = row.compared ?? {};
  if (rows === undefined) {
    return "";
  }
  return ` (${rows} ${rows === 1 ? "row" : "rows"}${columns?.length ? `: ${columns.join(", ")}` : ""})`;
};

/** The sentence of one row. */
export function sentenceOf(row: AssertionRow): string {
  if (row.omitted) {
    const { passed, failed = 0 } = row.omitted;
    const counted = [
      passed > 0 ? `${passed} more passed` : "",
      failed > 0 ? `${failed} more failed` : "",
    ].filter(Boolean);
    return `and ${counted.join(", ")}`;
  }
  if (row.folded) {
    return foldedText(row);
  }
  const got = gotOf(row);
  return [
    row.label ?? "value",
    isUnnamed(row.matcher) ? "" : phraseOf(row.matcher),
    row.expected,
  ]
    .filter(Boolean)
    .join(" ")
    .concat(tableText(row), got === undefined ? "" : ` (got ${got})`);
}

/** A mask as `@autometa/http` writes it in a value's place: `‹masked›`, or the name of a declared secret. */
const MASK = /‹[^‹›]*›/u;

/**
 * What a row says of values it keeps back. A withheld record either shows a mask where a value was, or holds no value
 * at all.
 */
export function keptBack(row: AssertionRow): "values masked" | "values withheld" | undefined {
  if (!row.withheld) {
    return undefined;
  }
  const held = [row.expected, row.compared?.actual, row.failure?.expected, row.failure?.actual];
  return MASK.test(JSON.stringify(held)) ? "values masked" : "values withheld";
}

/** How many assertions the rows stand for. */
export const countOf = (rows: readonly AssertionRow[]): number =>
  rows.reduce(
    (total, row) => total + (row.omitted ? row.omitted.passed + (row.omitted.failed ?? 0) : 1),
    0
  );
