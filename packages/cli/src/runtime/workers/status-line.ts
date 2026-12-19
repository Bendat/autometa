import { stripVTControlCharacters } from "node:util";

import pc from "picocolors";

/** What the live line says about the run (D-148 item 3). */
export interface StatusSnapshot {
  /** How many feature files have been handed out so far, those still running and those done. */
  readonly started: number;
  /** How many feature files the run has. */
  readonly total: number;
  readonly workers: number;
  /** Scenarios that passed, and scenarios that failed, so far. */
  readonly passed: number;
  readonly failed: number;
  /** The feature files that are running now, as they are named on the line. */
  readonly running: readonly string[];
}

export interface FormatStatusOptions {
  /** The width of the terminal. The line is at most one column short of it, so it never wraps. Without it the line is whole. */
  readonly columns?: number | undefined;
  /** Whether the failed count is red. Defaults to what the terminal supports. */
  readonly color?: boolean | undefined;
}

const SEPARATOR = " · ";
const MORE = "…";

const width = (text: string): number => stripVTControlCharacters(text).length;

/**
 * The status line: `Running 3 of 18 features on 4 workers · 31 passed · 1 failed · orders.feature, bills.feature, tabs.feature`.
 * A failed count of 0 is left out and the failed count is red, so a failure is what the eye finds. When the line is wider than
 * the terminal the running files are dropped from the end and `…` says there are more; then they all go; then the line is cut.
 */
export function formatStatus(snapshot: StatusSnapshot, options: FormatStatusOptions = {}): string {
  const colors = pc.createColors(options.color ?? pc.isColorSupported);
  const limit = options.columns === undefined ? Number.POSITIVE_INFINITY : Math.max(1, options.columns - 1);
  const counts = [
    `Running ${snapshot.started} of ${snapshot.total} features on ${snapshot.workers} workers`,
    `${snapshot.passed} passed`,
    ...(snapshot.failed > 0 ? [colors.red(`${snapshot.failed} failed`)] : []),
  ].join(SEPARATOR);

  const named = (shown: number): string => {
    const files = snapshot.running.slice(0, shown).join(", ");
    const more = shown < snapshot.running.length ? `${shown > 0 ? ", " : ""}${MORE}` : "";
    return `${counts}${SEPARATOR}${files}${more}`;
  };
  for (let shown = snapshot.running.length; shown > 0; shown -= 1) {
    const line = named(shown);
    if (width(line) <= limit) {
      return line;
    }
  }
  if (width(counts) <= limit) {
    return counts;
  }
  // Even the counts do not fit: the line is cut, and loses its colour with the rest of its escape codes.
  return stripVTControlCharacters(counts).slice(0, limit);
}

/** What the status line needs of a stream: the write it wraps, whether it is a terminal, and how wide it is. */
export interface StatusStream {
  write(chunk: string | Uint8Array, ...rest: unknown[]): boolean;
  readonly isTTY?: boolean | undefined;
  readonly columns?: number | undefined;
}

/** Whether the live line is wanted: output goes to a terminal that can redraw a line, and the run is not in CI. */
export const statusLineWanted = (stream: StatusStream, env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
  stream.isTTY === true && env.TERM !== "dumb" && (env.CI === undefined || env.CI === "" || env.CI === "false");

export interface StatusLineOptions {
  /** The streams whose writes the line makes room for: standard output and standard error. It is drawn on the first. */
  readonly streams: readonly StatusStream[];
  /** The line's content, asked for each time it is drawn. */
  readonly snapshot: () => StatusSnapshot;
  /** How often it is redrawn while nothing is written, in milliseconds. 0 turns the timer off. Defaults to 250. */
  readonly intervalMs?: number | undefined;
  /** False draws nothing and touches no stream. Defaults to true. */
  readonly enabled?: boolean | undefined;
}

export interface StatusLine {
  /** Draws the line again with the snapshot as it is now, if the cursor is at the start of a line. */
  refresh(): void;
  /** Clears the line and gives the streams back. Writing after it is as without a line. */
  stop(): void;
}

const ERASE = "\r\u001B[2K";

const endsWithNewline = (chunk: string | Uint8Array): boolean =>
  typeof chunk === "string" ? chunk.endsWith("\n") : chunk.length > 0 && chunk[chunk.length - 1] === 0x0a;

/**
 * One line below the output, redrawn in place (D-148 item 3). It wraps `write` on the streams the run writes to: before
 * anything is written the line is erased, and once a line of output is complete the status line is drawn again under it, so
 * the output scrolls above it and it stays last. A write that does not end its line is left alone, and the line comes back
 * when the line is done. Not a terminal (CI, a pipe): the caller passes `enabled: false` and nothing is drawn or wrapped.
 */
export function createStatusLine(options: StatusLineOptions): StatusLine {
  const first = options.streams[0];
  if (options.enabled === false || first === undefined) {
    return { refresh: () => undefined, stop: () => undefined };
  }
  const originals = options.streams.map((stream) => stream.write);
  const drawTo = (text: string): void => {
    originals[0]?.call(first, text);
  };
  /** Whether the status line is on the screen, with the cursor after it. */
  let visible = false;
  /** Whether the cursor is at the start of a line, so a line may be drawn. */
  let atLineStart = true;
  let stopped = false;

  const erase = (): void => {
    if (visible) {
      drawTo(ERASE);
      visible = false;
      atLineStart = true;
    }
  };

  const draw = (): void => {
    if (stopped || visible || !atLineStart) {
      return;
    }
    drawTo(formatStatus(options.snapshot(), { columns: first.columns }));
    visible = true;
    atLineStart = false;
  };

  options.streams.forEach((stream, position) => {
    const original = originals[position] as StatusStream["write"];
    stream.write = function write(chunk: string | Uint8Array, ...rest: unknown[]): boolean {
      erase();
      const result = original.call(stream, chunk, ...rest);
      if (chunk.length > 0) {
        atLineStart = endsWithNewline(chunk);
      }
      draw();
      return result;
    };
  });

  const interval = options.intervalMs ?? 250;
  const timer = interval > 0 ? setInterval(() => line.refresh(), interval) : undefined;
  timer?.unref?.();

  const line: StatusLine = {
    refresh() {
      erase();
      draw();
    },
    stop() {
      if (stopped) {
        return;
      }
      clearInterval(timer);
      erase();
      stopped = true;
      options.streams.forEach((stream, position) => {
        stream.write = originals[position] as StatusStream["write"];
      });
    },
  };

  draw();
  return line;
}
