import type { Status } from "../model/types.js";

export const STATUS_LABEL: Record<Status, string> = {
  passed: "Passed",
  failed: "Failed",
  pending: "Pending",
  skipped: "Skipped",
  inconclusive: "Inconclusive",
  "judge-error": "Judge error",
  "budget-exceeded": "Budget exceeded",
  unknown: "Not run",
};

export function fmtMs(ms: number): string {
  if (!Number.isFinite(ms)) {
    return "";
  }
  if (ms < 1) {
    return "<1 ms";
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  }
  return `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`;
}

export const fmtDate = (ms: number): string =>
  `${new Date(ms).toISOString().replace("T", " ").slice(0, 16)} UTC`;

export const pct = (part: number, whole: number): number =>
  whole ? Math.round((1000 * part) / whole) / 10 : 0;

export const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** The first line of a message, cut to a length that fits a list row. */
export function firstLine(message: string, max = 110): string {
  const line = message.split("\n")[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** `13 Dec` (UTC): a date that fits under a column. */
export const fmtShort = (ms: number): string => {
  const date = new Date(ms);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

const sameDay = (a: number, b: number): boolean =>
  new Date(a).toISOString().slice(0, 10) ===
  new Date(b).toISOString().slice(0, 10);

const clock = (ms: number): string => new Date(ms).toISOString().slice(11, 16);

/**
 * The labels for the first and the newest of a list of runs: their dates, or their times when all of
 * them are on one day (a date twice says nothing).
 */
export const fmtEnds = (first: number, newest: number): [string, string] =>
  sameDay(first, newest)
    ? [clock(first), clock(newest)]
    : [fmtShort(first), fmtShort(newest)];

/** `13 Dec to 15 Dec`, or `13 Dec, 16:26 to 16:27 UTC` when the runs are on one day. */
export const fmtSpan = (first: number, newest: number): string =>
  sameDay(first, newest)
    ? `${fmtShort(first)}, ${clock(first)} to ${clock(newest)} UTC`
    : `${fmtShort(first)} to ${fmtShort(newest)}`;

/**
 * A report title and the scope it names. A title such as `places-service hardening (cdc-cities + api)`
 * lists the groups or modules of the run in a closing parenthesis, which grows with the run: the project
 * name is the title, and the list is the run's scope, shown under the overview's headline. A closing
 * parenthesis that is not a list of two or more names (`nightly (smoke)`) stays part of the title.
 */
export function splitTitle(title: string): { name: string; scope: string[] } {
  const found = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(title.trim());
  const scope = (found?.[2] ?? "")
    .split(/\s*[+,]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  const name = found?.[1]?.trim() ?? "";
  if (scope.length < 2 || name === "") {
    return { name: title.trim(), scope: [] };
  }
  return { name, scope };
}
