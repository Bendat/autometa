// What a failure message says once the record beside it says the rest: its diff, and the matcher's name.
import type { AssertionRow } from "./assertions.js";

// eslint-disable-next-line no-control-regex
const COLOURS = /\u001b\[[0-9;]*m/g;

/** A line of the message without its indent (a soft summary indents each failure) and colours; else `undefined`. */
const within = (line: string | undefined, indent: string): string | undefined => {
  const plain = line?.replace(COLOURS, "");
  return plain === "" ? "" : plain?.startsWith(indent) ? plain.slice(indent.length) : undefined;
};

const EXPECTED_HEAD = /^( *)- Expected(?: +- \d+)?$/;
const RECEIVED_HEAD = /^\+ Received(?: +\+ \d+)?$/;
const DIFF_LINE = /^(?:$|[-+ ] |[-+]$|@@ )/;

/** The same value with every object's keys in order, so that the order of keys is never shown as a difference. */
const keysInOrder = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(keysInOrder);
  }
  return value && typeof value === "object"
    ? Object.fromEntries(
        Object.entries(value)
          .sort(([one], [two]) => (one < two ? -1 : one > two ? 1 : 0))
          .map(([key, inner]) => [key, keysInOrder(inner)])
      )
    : value;
};

/** A side of a diff as the diff writes it. */
export const diffText = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(keysInOrder(value), null, 2) ?? String(value);

/** Whether a row draws the diff of its failure: it holds both sides, and they read differently. */
export const drawsDiff = (row: AssertionRow): boolean =>
  !row.passed &&
  !row.folded?.failures?.length &&
  row.failure !== undefined &&
  "expected" in row.failure &&
  "actual" in row.failure &&
  diffText(row.failure.expected) !== diffText(row.failure.actual);

/** Whether that diff says all the message's comparison does: a record cut at a limit may not show what differed. */
const diffSaysAll = (row: AssertionRow): boolean => drawsDiff(row) && !row.failure?.lossy;

/**
 * `message` without its text diffs (`- Expected`, `+ Received` and the lines under them), when the `drawn` records
 * draw at least as many. A message with more diffs than that keeps them all: nothing else would show the rest.
 */
export function withoutTextDiffs(message: string, drawn: number): string {
  const lines = message.split("\n");
  const kept: string[] = [];
  let found = 0;
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] as string;
    const head = EXPECTED_HEAD.exec(line.replace(COLOURS, ""));
    const indent = head?.[1] ?? "";
    if (!head || !RECEIVED_HEAD.test(within(lines[at + 1], indent) ?? "")) {
      kept.push(line);
      continue;
    }
    found += 1;
    at += 1;
    while (at + 1 < lines.length && DIFF_LINE.test(within(lines[at + 1], indent) ?? "end")) {
      at += 1;
    }
    kept.push("");
  }
  if (found === 0 || found > drawn) {
    return message;
  }
  return tidy(kept.join("\n"));
}

const VALUE_LINE = /^( *)(Expected|Received):(.*)$/;

/**
 * `message` without its `Expected:` and `Received:` values, each with the lines it runs on to, when the `drawn` records
 * show both sides of at least as many. A label of its own (`Received length:`) is not one of them.
 */
export function withoutValueLines(message: string, drawn: number): string {
  const lines = message.split("\n");
  const kept: string[] = [];
  const found = { Expected: 0, Received: 0 };
  for (let at = 0; at < lines.length; at += 1) {
    const value = VALUE_LINE.exec((lines[at] as string).replace(COLOURS, ""));
    if (!value) {
      kept.push(lines[at] as string);
      continue;
    }
    const [, indent = "", label, rest = ""] = value;
    found[label as keyof typeof found] += 1;
    const quote = /^ *(["'`])/.exec(rest)?.[1];
    if (quote) {
      // A string runs on, blank lines and all, to the line that closes its quote.
      let last = rest.trim();
      while ((last.length < 2 || !last.endsWith(quote)) && at + 1 < lines.length) {
        at += 1;
        last = (lines[at] as string).replace(COLOURS, "").trim();
        last = last.length === 1 ? ` ${last}` : last;
      }
    } else {
      // An object or an array runs on over its indented lines and its closing bracket.
      while (/^(?: |[}\])])/.test(within(lines[at + 1], indent) ?? "")) {
        at += 1;
      }
    }
  }
  const most = Math.max(found.Expected, found.Received);
  return most === 0 || most > drawn ? message : tidy(kept.join("\n"));
}

const tidy = (text: string): string => text.replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "");

/** A matcher name that says nothing: a mapped check that was recorded without one. */
export const isUnnamed = (matcher: string | undefined): boolean => !matcher || matcher.split(".").pop() === "check";

/** `message` with a `Matcher: check` heading naming the record's matcher, or left out when there is none to name. */
export function withMatcherNamed(message: string, matcher?: string): string {
  const name = isUnnamed(matcher) ? undefined : matcher;
  const named = message
    .replace(/^( *)Matcher: check *(\n|$)/gm, (_, indent: string, end: string) =>
      name ? `${indent}Matcher: ${name}${end}` : ""
    )
    .replace(/^(\d+\) )check(?= \[|$)/gm, `$1${name ?? "assertion"}`);
  return named === message ? message : tidy(named);
}

/** `message` without what the `drawn` diffs beside it already show. */
const withoutRepeats = (message: string, drawn: number): string =>
  withoutValueLines(withoutTextDiffs(message, drawn), drawn);

/** A line of a stack trace: `at name (file:1:2)`, `at file:1:2`, `at async Promise.all (index 0)`. */
const FRAME = /^\s+at .*(?::\d+:\d+\)?|\(<anonymous>\)|\(native\)|\(index \d+\))$/;

/**
 * A stack as its message and its frames. The frames are indented, as a diff's lines and a value's lines are, so they
 * are set aside before anything is taken out of the message.
 */
function framesApart(text: string): [string, string] {
  const lines = text.split("\n");
  let first = lines.length;
  while (first > 0 && (lines[first - 1] === "" || FRAME.test((lines[first - 1] as string).replace(COLOURS, "")))) {
    first -= 1;
  }
  return first === lines.length
    ? [text, ""]
    : [lines.slice(0, first).join("\n"), lines.slice(first).join("\n")];
}

/** The first line of a soft summary, and of a mapped HTTP check's failure. */
const SOFT_SUMMARY = /^\d+ assertions? failed\n/;
const MAPPED_CHECK = /^(?:mapped in .* → )?response '.*\n/;

/**
 * Whether a row's failure is one `error` reports: its message is the error's, or starts it; follows the first line of a
 * mapped HTTP check; or is listed in a soft summary. A failure that was caught, before the step failed with something
 * else, is none of these.
 */
function describes(row: AssertionRow, error: string): boolean {
  // A record cuts a long message and marks the cut.
  const message = (row.failure?.message ?? "").replace(COLOURS, "").replace(/…$/, "");
  const said = error.replace(COLOURS, "");
  if (!message) {
    return false;
  }
  return (
    said.startsWith(message) ||
    said.replace(MAPPED_CHECK, "").startsWith(message) ||
    (SOFT_SUMMARY.test(said) && isSaid(message, said))
  );
}

/**
 * What a step or hook failed with, beside the records of what it asserted. `text` is what is shown: the error's message
 * or its stack. Only a record that describes the `error` takes anything out of it.
 */
export function stepMessage(text: string, rows: readonly AssertionRow[], error: string = text): string {
  const [message, frames] = framesApart(text);
  const failed = rows.filter((row) => !row.passed && !row.omitted && describes(row, error));
  const only = failed.length === 1 ? failed[0] : undefined;
  const said = withMatcherNamed(withoutRepeats(message, failed.filter(diffSaysAll).length), only?.matcher);
  return frames ? `${said}\n${frames}` : said;
}

const unindented = (text: string): string => text.replace(COLOURS, "").replace(/^ +/gm, "");

/** Whether `said` already holds `message`, whole: a soft summary indents each failure it lists. */
export const isSaid = (message: string, said: string | undefined): boolean =>
  said !== undefined && unindented(said).includes(unindented(message));

/** The message of one row's own failure. */
export const rowMessage = (row: AssertionRow): string =>
  withMatcherNamed(withoutRepeats(row.failure?.message ?? "", diffSaysAll(row) ? 1 : 0), row.matcher);
