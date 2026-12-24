/**
 * A load's periods as times (design performance-mode PF53): named windows on the load's clock. The schema checks each
 * time's shape; this reads them, so `autometa perf` and anything else that reads a period reads its times the one way.
 * Whether periods overlap, or fit the load, is for the command that runs it (AM3611).
 */
import { perfDurationMs } from "./perf-duration";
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

/** The periods a config declares, in the order it declares them; none when it declares none. */
export function readPerfPeriods(periods: Readonly<Record<string, z.output<typeof PerfPeriodSchema>>> | undefined): PerfPeriod[] {
  return Object.entries(periods ?? {}).map(([name, period]) => ({
    name,
    fromMs: perfDurationMs(period.from),
    toMs: perfDurationMs(period.to),
    ...(period.baseline ? { baseline: true as const } : {}),
  }));
}
