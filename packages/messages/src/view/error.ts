import { fileUrlToPath, parseSourceRef } from "./location.js";
import type { ViewError, ViewFrame, ViewLocation } from "./types.js";

/** What turning a thrown value into a {@link ViewError} needs from its caller. */
export interface ErrorViewContext {
  readonly relative: (file: string) => string;
  /** Whether a frame's file is Node's or Autometa's rather than the project's. */
  readonly isFrameworkFile: (file: string) => boolean;
  readonly redact: (text: string) => string;
}

interface ErrorLike {
  readonly name?: unknown;
  readonly message?: unknown;
  readonly stack?: unknown;
  readonly code?: unknown;
  readonly cause?: unknown;
}

const DIAGNOSTIC_CODE = /^AM\d{4}$/;
const MAX_UNWRAP = 5;

function isObject(value: unknown): value is ErrorLike {
  return typeof value === "object" && value !== null;
}

/**
 * The error the user's code threw. The runner wraps a step's failure in a `GherkinStepError` that carries the
 * original as its `cause` and borrows its stack, so a report names the original: `EnsureError`, not `GherkinStepError`.
 */
function unwrap(thrown: unknown): unknown {
  let current = thrown;
  for (let depth = 0; depth < MAX_UNWRAP; depth += 1) {
    if (isObject(current) && current.name === "GherkinStepError" && isObject(current.cause)) {
      current = current.cause;
      continue;
    }
    break;
  }
  return current;
}

function textOf(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

interface RawFrame {
  readonly raw: string;
  readonly prefix: string;
  readonly fn?: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

function parseFrame(text: string): RawFrame | undefined {
  const trimmed = text.trim();
  if (!trimmed.startsWith("at ")) {
    return undefined;
  }
  let rest = trimmed.slice(3);
  let prefix = "";
  if (rest.startsWith("async ")) {
    prefix = "async ";
    rest = rest.slice(6);
  }
  let fn: string | undefined;
  let place = rest;
  const open = rest.indexOf(" (");
  if (open > 0 && rest.endsWith(")")) {
    fn = rest.slice(0, open);
    place = rest.slice(open + 2, -1);
  }
  const parsed = parseSourceRef(place);
  if (parsed?.line === undefined || parsed.file.length === 0) {
    return { raw: trimmed, prefix };
  }
  return {
    raw: trimmed,
    prefix,
    ...(fn !== undefined ? { fn } : {}),
    file: fileUrlToPath(parsed.file),
    line: parsed.line,
    ...(parsed.column !== undefined ? { column: parsed.column } : {}),
  };
}

/** The frames of a stack: the lines after the message that start with `at`. */
function framesOf(stack: string, message: string, context: ErrorViewContext): ViewFrame[] {
  const at = message.length > 0 ? stack.indexOf(message) : -1;
  const lines = (at >= 0 ? stack.slice(at + message.length) : stack).split("\n");
  const frames: ViewFrame[] = [];
  for (const line of lines) {
    const parsed = parseFrame(line);
    if (!parsed) {
      continue;
    }
    if (parsed.file === undefined || parsed.line === undefined) {
      // `at new Promise (<anonymous>)`, `at node:...` without a line: no file of the project's.
      frames.push({ text: context.redact(parsed.raw), framework: true });
      continue;
    }
    // A path can carry a secret (a folder named for a customer), so the structured location is masked like the text.
    const file = context.redact(context.relative(parsed.file));
    const location: ViewLocation = {
      file,
      line: parsed.line,
      ...(parsed.column !== undefined ? { column: parsed.column } : {}),
    };
    const where = `${file}:${parsed.line}${parsed.column !== undefined ? `:${parsed.column}` : ""}`;
    const text = `at ${parsed.prefix}${parsed.fn !== undefined ? `${parsed.fn} (${where})` : where}`;
    frames.push({
      text: context.redact(text),
      location,
      framework: context.isFrameworkFile(parsed.file),
    });
  }
  return frames;
}

/** A thrown value as the view shows it: the original error's name and message, its stack split into frames, the first frame that is the project's. */
export function toViewError(thrown: unknown, context: ErrorViewContext): ViewError {
  const error = unwrap(thrown);
  if (!isObject(error)) {
    return { name: "Error", message: context.redact(textOf(error)), frames: [] };
  }
  const name = typeof error.name === "string" && error.name.length > 0 ? error.name : "Error";
  const message = typeof error.message === "string" ? error.message : textOf(error.message ?? "");
  const stack = typeof error.stack === "string" ? error.stack : "";
  const frames = framesOf(stack, message, context);
  const location = frames.find((frame) => !frame.framework && frame.location !== undefined)?.location;
  const code = typeof error.code === "string" && DIAGNOSTIC_CODE.test(error.code) ? error.code : undefined;
  return {
    name: context.redact(name),
    message: context.redact(message),
    ...(code !== undefined ? { code } : {}),
    ...(location !== undefined ? { location } : {}),
    frames,
  };
}
