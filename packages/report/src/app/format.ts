import type { Status } from "../model/types.js";

export const STATUS_LABEL: Record<Status, string> = {
  passed: "Passed",
  failed: "Failed",
  pending: "Pending",
  skipped: "Skipped",
  inconclusive: "Inconclusive",
  "judge-error": "Judge error",
  "budget-exceeded": "Budget exceeded",
  held: "Held",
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

const TYPE_NAMES: Record<string, string> = {
  "text/plain": "Text",
  "text/html": "HTML",
  "text/csv": "CSV",
  "text/markdown": "Markdown",
  "text/uri-list": "Links",
  "text/xml": "XML",
  "application/xml": "XML",
  "application/pdf": "PDF",
  "application/json": "JSON",
  "application/vnd.autometa.http-exchange+json": "HTTP exchange",
  "application/octet-stream": "File",
};

const LOG_TYPE = "text/x.cucumber.log+plain";

/** Whether an attachment is an entry of a log: what `log()` wrote, or what was captured from the console. */
export const isLogType = (mediaType: string): boolean =>
  mediaType.split(";")[0]?.trim().toLowerCase() === LOG_TYPE;

/**
 * What an attachment's media type is called: "Log" for a log entry, "Console" when its source is the console, else a
 * name for the type. The media type itself is shown on hover.
 */
export function logLabel(mediaType: string): string {
  const [base = "", ...parameters] = mediaType.split(";").map((part) => part.trim().toLowerCase());
  if (base === LOG_TYPE) {
    return parameters.includes("source=console") ? "Console" : "Log";
  }
  const known = TYPE_NAMES[base];
  if (known) {
    return known;
  }
  const [type = "", subtype = ""] = base.split("/");
  const record = /^vnd\.autometa\.(.+?)(?:\+json)?$/.exec(subtype)?.[1];
  if (record) {
    const words = record.replace(/-/g, " ");
    return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  }
  if (subtype.endsWith("+json")) {
    return "JSON";
  }
  const name = subtype.replace(/\+.*$/, "").toUpperCase();
  if (type === "image" || type === "video" || type === "audio") {
    return `${name} ${type}`;
  }
  return name ? `${name} file` : "File";
}
