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
