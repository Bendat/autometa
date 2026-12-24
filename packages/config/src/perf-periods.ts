/**
 * A load's periods as times (design performance-mode PF53): named windows on the load's clock. The schema checks each
 * time's shape; this reads them, so `autometa perf` and anything else that reads a period reads its times the one way.
 * Whether periods overlap, or fit the load, is for the command that runs it (AM3611).
 */
import type { PerfPeriodSchema } from "./schema";
import type { z } from "zod";

/** A period, read: from `fromMs` up to, and not including, `toMs`. */
export interface PerfPeriod {
  readonly name: string;
  readonly fromMs: number;
  readonly toMs: number;
  /** The period the others are compared with. */
  readonly baseline?: true;
}

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;
/** A number and its unit. The longer unit first, so `ms` is not read as minutes. */
const PART = /(\d+(?:\.\d+)?)\s*(ms|s|m|h)/g;

/** `"1m30s"` as 90000: each part of the duration, added. A number is ms. */
const timeMs = (value: number | string): number =>
  typeof value === "number"
    ? value
    : [...value.matchAll(PART)].reduce((sum, [, figure, unit]) => sum + Number(figure) * UNIT_MS[unit as keyof typeof UNIT_MS], 0);

/** The periods a config declares, in the order it declares them; none when it declares none. */
export function readPerfPeriods(periods: Readonly<Record<string, z.output<typeof PerfPeriodSchema>>> | undefined): PerfPeriod[] {
  return Object.entries(periods ?? {}).map(([name, period]) => ({
    name,
    fromMs: timeMs(period.from),
    toMs: timeMs(period.to),
    ...(period.baseline ? { baseline: true as const } : {}),
  }));
}
