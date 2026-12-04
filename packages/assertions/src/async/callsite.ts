import { relative, sep } from "node:path";

const LOCATION = /^(.*):(\d+):(\d+)$/;

interface Frame {
  readonly file: string;
  readonly line: number;
}

function parseFrames(stack: string | undefined): Frame[] {
  if (!stack) {
    return [];
  }
  const frames: Frame[] = [];
  for (const text of stack.split("\n").slice(1)) {
    // "    at fn (file:line:col)", "    at async fn (file:line:col)" or "    at file:line:col"
    let place = text.trim().replace(/^at\s+/, "");
    const open = place.lastIndexOf(" (");
    if (place.endsWith(")") && open !== -1) {
      place = place.slice(open + 2, -1);
    }
    const match = LOCATION.exec(place);
    if (!match) {
      continue;
    }
    const raw = match[1] as string;
    const file = raw.startsWith("file://") ? decodeURIComponent(raw.slice("file://".length)) : raw;
    frames.push({ file, line: Number(match[2]) });
  }
  return frames;
}

export interface CallSite {
  /** `file:line`, with the file relative to the working directory when it is inside it. */
  readonly location: string;
  readonly file: string;
  readonly line: number;
}

function display(file: string): string {
  const relativePath = relative(process.cwd(), file);
  return relativePath === "" || relativePath.startsWith(`..${sep}`) || relativePath === ".."
    ? file
    : relativePath.split(sep).join("/");
}

/**
 * Where the user's code called an async matcher: the first frame above `entry`, the function
 * the user actually invoked. `Error.captureStackTrace` drops `entry` and everything below it,
 * so the answer does not depend on what this package's own files are called, which is what a
 * bundle, a source map or an install path would otherwise change.
 */
export function captureCallSite(entry: (...args: never[]) => unknown): CallSite | undefined {
  const holder: { stack?: string } = {};
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Math.max(limit, 20);
  try {
    Error.captureStackTrace(holder, entry);
  } finally {
    Error.stackTraceLimit = limit;
  }
  // The first line of a captured stack is the error's own heading, which `parseFrames` skips;
  // a plain object has none, so give it one.
  const frame = parseFrames(`Error\n${holder.stack ?? ""}`).find(
    (candidate) => !candidate.file.startsWith("node:")
  );
  if (!frame) {
    return undefined;
  }
  return { location: `${display(frame.file)}:${frame.line}`, file: frame.file, line: frame.line };
}
