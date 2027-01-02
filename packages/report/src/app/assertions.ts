// The words of an assertion record, as a step lists it: "status is 201", "total is '10.00' (got '9.5')".
import type { Attachment } from "../model/types.js";
import { parse } from "./exchange.js";
import { isUnnamed } from "./failure-text.js";
import { ASSERTION_MEDIA_TYPE } from "./media-types.js";

/** What the report reads of `application/vnd.autometa.assertion+json` (`AssertionRecord` in `@autometa/messages`). */
export interface AssertionRow {
  matcher: string;
  label?: string;
  mode?: "hard" | "soft" | "polled";
  passed: boolean;
  source?: string;
  expected?: string;
  compared?: {
    actual?: string;
    truncated?: boolean;
    columns?: string[];
    /** How many rows a table check expected. */
    rows?: number;
    /** The compared cells of a table check, a row each, under `columns`. */
    cells?: string[][];
  };
  attempts?: number;
  lastFailure?: string;
  folded?: {
    checked: number;
    failed: number;
    total?: number;
    failures?: { index: number; matcher: string; label?: string; message: string }[];
  };
  failure?: { message: string; expected?: unknown; actual?: unknown; lossy?: boolean };
  /** The record holds no value. */
  withheld?: boolean;
  /** A mask hid something in a value the record holds. */
  masked?: boolean;
  omitted?: { passed: number; failed?: number };
  /** How long it took, where the record says. */
  durationMs?: number;
}

/** The record of an assertion, when the attachment is one a row can be made of. */
export const assertionOf = (attachment: Attachment | undefined): AssertionRow | undefined => {
  if (attachment?.mediaType !== ASSERTION_MEDIA_TYPE) {
    return undefined;
  }
  const record = parse(attachment) as Partial<AssertionRow> | undefined;
  return typeof record?.matcher === "string" && typeof record.passed === "boolean"
    ? (record as AssertionRow)
    : undefined;
};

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

/** What a row says of values it keeps back: all of them, or the ones a mask hid. */
export const keptBack = (row: AssertionRow): "values masked" | "values withheld" | undefined =>
  row.withheld ? "values withheld" : row.masked ? "values masked" : undefined;

/** How many assertions the rows stand for. */
export const countOf = (rows: readonly AssertionRow[]): number =>
  rows.reduce(
    (total, row) => total + (row.omitted ? row.omitted.passed + (row.omitted.failed ?? 0) : 1),
    0
  );
