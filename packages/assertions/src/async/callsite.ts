import { relative, sep } from "node:path";

/**
 * Finding "where the user called this": the first frame of a captured stack that is not one of
 * this package's own files. Each module that can sit between the user's code and the capture
 * registers itself, so the answer holds for the source tree (many files) and for the bundle
 * (one file) alike, without guessing at install paths.
 */
const internalFiles = new Set<string>();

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

/**
 * Call once at the top level of a module that appears in stacks between the user's code and
 * {@link captureCallSite}. Marks the calling module's file (and this one's) as internal.
 */
export function registerInternalFile(): void {
  const frames = parseFrames(new Error("callsite").stack);
  // frames[0] is this module (where the Error is created), frames[1] is the caller.
  for (const frame of frames.slice(0, 2)) {
    internalFiles.add(frame.file);
  }
}

registerInternalFile();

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

/** The first non-internal frame of the current stack, or `undefined` when there is none. */
export function captureCallSite(): CallSite | undefined {
  const holder = { stack: undefined as string | undefined };
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Math.max(limit, 30);
  try {
    holder.stack = new Error("callsite").stack;
  } finally {
    Error.stackTraceLimit = limit;
  }
  const frame = parseFrames(holder.stack).find(
    (candidate) => !internalFiles.has(candidate.file) && !candidate.file.startsWith("node:")
  );
  if (!frame) {
    return undefined;
  }
  return { location: `${display(frame.file)}:${frame.line}`, file: frame.file, line: frame.line };
}
