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

/** The frames read to know which place a call was made from: enough to step over a few of Node's own. */
const SHALLOW_LIMIT = 4;

/** Where each place in the compiled code leads, as its source maps say. */
const resolved = new Map<string, Frame>();
/** The formatter {@link resolved} was read with: another one, installed since, may map differently. */
let resolvedWith: unknown;

/** What V8 gives for one frame, with the two methods Node 18's types do not list. */
type Site = NodeJS.CallSite & { getScriptHash?: () => string; getScriptNameOrSourceURL(): string | undefined };

const unformatted = (_error: Error, sites: NodeJS.CallSite[]): NodeJS.CallSite[] => sites;

/** Puts the unformatted formatter in place, and says how to put back what was there. */
function replaceFormatter(found: PropertyDescriptor | undefined): () => void {
  // A plain writable property, as `source-map-support` leaves it, is assigned: that is twice as quick as defining it.
  if (found?.writable === true) {
    const host = Error as { prepareStackTrace?: unknown };
    host.prepareStackTrace = unformatted;
    return () => {
      host.prepareStackTrace = found.value;
    };
  }
  Object.defineProperty(Error, "prepareStackTrace", { value: unformatted, writable: true, configurable: true });
  return () => {
    if (found === undefined) {
      delete (Error as { prepareStackTrace?: unknown }).prepareStackTrace;
    } else {
      Object.defineProperty(Error, "prepareStackTrace", found);
    }
  };
}

/**
 * The compiled place of the first frame above `entry` that is not Node's own, read without formatting or source-mapping
 * the stack. `undefined` when it cannot be told this way: no such frame among the first few, code made by `eval`, or a
 * host that keeps its formatter.
 */
function placeOf(entry: (...args: never[]) => unknown): string | undefined {
  const formatter = Object.getOwnPropertyDescriptor(Error, "prepareStackTrace");
  const limit = Error.stackTraceLimit;
  const holder: { stack?: unknown } = {};
  let sites: unknown;
  try {
    const restore = replaceFormatter(formatter);
    try {
      Error.stackTraceLimit = SHALLOW_LIMIT;
      Error.captureStackTrace(holder, entry);
      // Formatted when first read, so it is read while the formatter above is in place.
      sites = holder.stack;
    } finally {
      Error.stackTraceLimit = limit;
      restore();
    }
  } catch {
    return undefined;
  }
  if (!Array.isArray(sites)) {
    return undefined;
  }
  if (formatter?.value !== resolvedWith) {
    resolved.clear();
    resolvedWith = formatter?.value;
  }
  for (const site of sites as Site[]) {
    const file = site.getFileName();
    if (site.isEval() || (!file && site.getScriptNameOrSourceURL())) {
      return undefined;
    }
    if (file && !file.startsWith("node:")) {
      // The hash tells apart two versions of one file that were loaded one after the other.
      return `${file}:${site.getLineNumber()}:${site.getColumnNumber()}:${site.getScriptHash?.() ?? ""}`;
    }
  }
  return undefined;
}

/** The first frame above `entry` that is not Node's own, as the formatted and source-mapped stack says. */
function frameOf(entry: (...args: never[]) => unknown): Frame | undefined {
  const holder: { stack?: string } = {};
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Math.max(limit, 20);
  try {
    Error.captureStackTrace(holder, entry);
    // The first line of a captured stack is the error's own heading, which `parseFrames` skips;
    // a plain object has none, so give it one.
    return parseFrames(`Error\n${holder.stack ?? ""}`).find((candidate) => !candidate.file.startsWith("node:"));
  } finally {
    Error.stackTraceLimit = limit;
  }
}

/**
 * Where the user's code called a matcher: the first frame above `entry`, the function the user actually invoked.
 * `Error.captureStackTrace` drops `entry` and everything below it, so the answer does not depend on what this package's
 * own files are called, which is what a bundle, a source map or an install path would otherwise change. The stack is
 * formatted once for each place in the compiled code; after that the answer is remembered.
 */
export function captureCallSite(entry: (...args: never[]) => unknown): CallSite | undefined {
  const place = placeOf(entry);
  let frame = place === undefined ? undefined : resolved.get(place);
  if (frame === undefined) {
    frame = frameOf(entry);
    if (frame !== undefined && place !== undefined) {
      resolved.set(place, frame);
    }
  }
  if (!frame) {
    return undefined;
  }
  return { location: `${display(frame.file)}:${frame.line}`, file: frame.file, line: frame.line };
}
