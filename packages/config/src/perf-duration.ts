/**
 * The one reading of a duration under `perf` (design performance-mode): the schema checks with it, and everything that
 * reads a load's times reads them with it. A number is milliseconds. A string is one number (whole or decimal) and its
 * unit, `ms`, `s`, `m` or `h`, or whole hours, minutes and seconds together, largest first (`"1m30s"`, `"1h15m"`).
 */
import { DiagnosticError } from "@autometa/errors";

/** A value that is not a duration: the code a test's timeout that is not one has too. */
export const NOT_A_DURATION_CODE = "AM1007";

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
const ONE_UNIT = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h)\s*$/;
/** Hours, minutes and seconds together: two of them at least (one alone is `ONE_UNIT`). */
const TOGETHER = /^\s*(?:(\d+)h(?:(\d+)m)?(?:(\d+)s)?|(\d+)m(\d+)s)\s*$/;

/** The duration in ms, or `undefined` when the value is not one. */
export function parsePerfDuration(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : undefined;
  if (typeof value !== "string") return undefined;
  const one = ONE_UNIT.exec(value);
  if (one) return Number(one[1]) * UNIT_MS[one[2] as keyof typeof UNIT_MS];
  const together = TOGETHER.exec(value);
  if (!together) return undefined;
  const [, hours, minutes, seconds, minutesAlone, secondsAfter] = together;
  return (
    Number(hours ?? 0) * UNIT_MS.h +
    Number(minutes ?? minutesAlone ?? 0) * UNIT_MS.m +
    Number(seconds ?? secondsAfter ?? 0) * UNIT_MS.s
  );
}

/** Why a value is refused as a duration, in the words every place that refuses one uses. */
export const notADuration = (value: unknown): string =>
  `${typeof value === "string" ? JSON.stringify(value) : String(value)} is not a duration: use a number of ` +
  "milliseconds or a string such as '500ms', '30s', '1.5h' or '1m30s'";

/** A duration the schema has checked, in ms. One that does not read is refused with `AM1007`. */
export function perfDurationMs(value: number | string): number {
  const ms = parsePerfDuration(value);
  if (ms === undefined) throw new DiagnosticError(NOT_A_DURATION_CODE, notADuration(value), { exitCode: 2 });
  return ms;
}
