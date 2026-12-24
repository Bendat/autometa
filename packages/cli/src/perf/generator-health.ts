/**
 * The load generator measures itself (PF25): the event loop's delay, a window a second, and the CPU the load took.
 * When the delay stays high, the latencies measured include the generator's own queueing, so the summary says the
 * generator, not the target, may be the bottleneck.
 */
import { monitorEventLoopDelay } from "node:perf_hooks";

/** The p99 loop delay, in ms, above which a window counts as overloaded. */
export const LOOP_DELAY_LIMIT_MS = 50;
/** How many overloaded windows in a row make the generator overloaded. */
export const OVERLOADED_WINDOWS = 5;

interface DelayMonitor {
  enable(): void;
  disable(): void;
  reset(): void;
  /** In nanoseconds. */
  percentile(percentile: number): number;
}

type CpuUsage = (from?: { user: number; system: number }) => { user: number; system: number };

export interface GeneratorHealthOptions {
  readonly monitor?: DelayMonitor;
  readonly cpuUsage?: CpuUsage;
}

/** What the generator measured of itself. */
export interface GeneratorSummary {
  readonly windows: number;
  /** The highest window's p99 loop delay. */
  readonly loopDelayP99Ms: number;
  /** The longest run of windows over the limit. */
  readonly overloadedWindows: number;
  readonly overloaded: boolean;
  readonly cpuMs: number;
}

export class GeneratorHealth {
  private readonly monitor: DelayMonitor;
  private readonly cpuUsage: CpuUsage;
  private readonly cpuStart: { user: number; system: number };
  private windows = 0;
  private worst = 0;
  private run = 0;
  private longestRun = 0;

  constructor(options: GeneratorHealthOptions = {}) {
    this.monitor = options.monitor ?? monitorEventLoopDelay({ resolution: 10 });
    this.cpuUsage = options.cpuUsage ?? ((from) => process.cpuUsage(from));
    this.cpuStart = this.cpuUsage();
    this.monitor.enable();
  }

  /** Closes a window: call it once a second. */
  tick(): void {
    const p99 = this.monitor.percentile(99) / 1e6;
    this.monitor.reset();
    this.windows += 1;
    this.worst = Math.max(this.worst, p99);
    this.run = p99 >= LOOP_DELAY_LIMIT_MS ? this.run + 1 : 0;
    this.longestRun = Math.max(this.longestRun, this.run);
  }

  summary(): GeneratorSummary {
    const cpu = this.cpuUsage(this.cpuStart);
    return {
      windows: this.windows,
      loopDelayP99Ms: Math.round(this.worst * 10) / 10,
      overloadedWindows: this.longestRun,
      overloaded: this.longestRun >= OVERLOADED_WINDOWS,
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    };
  }

  stop(): void {
    this.monitor.disable();
  }
}

/** Nothing when the generator kept up; one line when it may have been the bottleneck. */
export function generatorLines(summary: GeneratorSummary): string[] {
  if (!summary.overloaded) return [];
  return [
    `The load generator may be the bottleneck: its event loop was delayed ${LOOP_DELAY_LIMIT_MS} ms or more (p99) for ${summary.overloadedWindows} s, up to ${Math.round(summary.loopDelayP99Ms)} ms. Fewer virtual users, or workers, would measure the target more truly.`,
  ];
}
