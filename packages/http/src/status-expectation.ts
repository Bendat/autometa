import { StatusCodes } from "@autometa/status-codes";
import { HTTPBuilderError } from "./builder-errors";
import { nearest } from "./suggest";

/**
 * What `res.expect(...)` takes: a status (`202`), a status class (`"2xx"`), a reason name (`"Created"`, in any casing or
 * spelling), a comparison (`"<500"`), or a list of these, any of which will do.
 */
export type ExpectedStatus = number | string | readonly (number | string)[];

/** A parsed expectation: whether a status meets it, and how to write it in a message. */
export interface ParsedExpectation {
  matches(status: number): boolean;
  readonly label: string;
}

const normalize = (name: string) => name.toLowerCase().replace(/[\s_-]+/g, "");

const byName = new Map<string, { status: number; statusText: string }>();
for (const [key, entry] of Object.entries(StatusCodes)) {
  byName.set(normalize(key), entry);
  byName.set(normalize(entry.statusText), entry);
}
const names = [...new Set([...byName.values()].map((entry) => entry.statusText))];

function invalid(detail: string): never {
  throw new HTTPBuilderError("AM4104", `res.expect(...) ${detail}`);
}

/** The expectation `expected` says, or an AM4104 error when it says none. */
export function parseExpectation(expected: ExpectedStatus): ParsedExpectation {
  if (Array.isArray(expected)) {
    if (expected.length === 0) {
      return invalid("was given an empty list; give the statuses any of which will do.");
    }
    const parsed = expected.map((item) => parseExpectation(item as number | string));
    return {
      matches: (status) => parsed.some((item) => item.matches(status)),
      label: parsed.map((item) => item.label).join(" or "),
    };
  }
  if (typeof expected === "number") {
    if (!Number.isInteger(expected) || expected < 100 || expected > 599) {
      return invalid(`was given ${String(expected)}, which is not an HTTP status (100 to 599).`);
    }
    return { matches: (status) => status === expected, label: String(expected) };
  }
  if (typeof expected !== "string") {
    return invalid(`takes a status (202), a class ("2xx"), a name ("Created"), a comparison ("<500") or a list of these.`);
  }
  const text = expected.trim();
  const statusClass = /^([1-5])xx$/i.exec(text);
  if (statusClass) {
    const digit = Number(statusClass[1]);
    return { matches: (status) => Math.floor(status / 100) === digit, label: `${digit}xx` };
  }
  const comparison = /^(<=|>=|<|>)\s*(\d{3})$/.exec(text);
  if (comparison) {
    const limit = Number(comparison[2]);
    const operator = comparison[1];
    const matches =
      operator === "<" ? (status: number) => status < limit
      : operator === "<=" ? (status: number) => status <= limit
      : operator === ">" ? (status: number) => status > limit
      : (status: number) => status >= limit;
    return { matches, label: `${operator}${limit}` };
  }
  if (/^\d+$/.test(text)) {
    return parseExpectation(Number(text));
  }
  const named = byName.get(normalize(text));
  if (named) {
    return { matches: (status) => status === named.status, label: `${named.status} (${named.statusText})` };
  }
  const near = nearest(text, names, 3);
  return invalid(
    `was given "${expected}", which is not a status, a class ("2xx"), a name or a comparison ("<500").` +
      (near ? ` Did you mean "${near}"?` : "")
  );
}
