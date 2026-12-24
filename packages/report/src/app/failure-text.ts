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

/** Whether a row draws the diff of its failure. */
export const drawsDiff = (row: AssertionRow): boolean =>
  !row.passed &&
  !row.folded?.failures?.length &&
  row.failure !== undefined &&
  "expected" in row.failure &&
  "actual" in row.failure;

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

/** What a step or hook failed with, beside the records of what it asserted. */
export function stepMessage(message: string, rows: readonly AssertionRow[]): string {
  const failed = rows.filter((row) => !row.passed && !row.omitted);
  const only = failed.length === 1 ? failed[0] : undefined;
  return withMatcherNamed(withoutTextDiffs(message, rows.filter(drawsDiff).length), only?.matcher);
}

const unindented = (text: string): string => text.replace(COLOURS, "").replace(/^ +/gm, "");

/** Whether `said` already holds `message`, whole: a soft summary indents each failure it lists. */
export const isSaid = (message: string, said: string | undefined): boolean =>
  said !== undefined && unindented(said).includes(unindented(message));

/** The message of one row's own failure. */
export const rowMessage = (row: AssertionRow): string =>
  withMatcherNamed(withoutTextDiffs(row.failure?.message ?? "", drawsDiff(row) ? 1 : 0), row.matcher);
