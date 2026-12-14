import picocolors from "picocolors";

/** The colours the terminal report uses, on or off. Colour means status on the mark, and nothing else. */
export interface Style {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly red: (text: string) => string;
  readonly green: (text: string) => string;
  readonly yellow: (text: string) => string;
  readonly cyan: (text: string) => string;
}

const { createColors } = picocolors;

export function createStyle(enabled: boolean): Style {
  const colors = createColors(enabled);
  return { bold: colors.bold, dim: colors.dim, red: colors.red, green: colors.green, yellow: colors.yellow, cyan: colors.cyan };
}

/** Whether the terminal the process writes to takes colour (`NO_COLOR`, a pipe and `FORCE_COLOR` are read by picocolors). */
export function colorSupported(): boolean {
  return picocolors.isColorSupported;
}

/** `48 ms`, `0.50 ms`, `1.20 s`. */
export function formatDuration(ms: number): string {
  if (ms < 1) {
    return `${ms.toFixed(2)} ms`;
  }
  if (ms < 1000) {
    return `${ms.toFixed(0)} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}

/** `640 B`, `1.2 kB`, `3.4 MB`: decimal units, as a file manager shows them. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) {
    return `${bytes} B`;
  }
  if (bytes < 1_000_000) {
    return `${(bytes / 1000).toFixed(1)} kB`;
  }
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
