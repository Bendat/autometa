import { gzipSync } from "node:zlib";
import { redact } from "@autometa/env";
import { httpStepsError } from "./errors";

/**
 * Functions in placeholders (D-164, D-165): `#(base64(json(change)))`. A function takes the values of its arguments and
 * returns a value. It is synchronous and pure: anything that waits belongs in a fixture or a step.
 *
 * `any` for the arguments so a pack can write `(iso: string) => ...` without a cast; the placeholder passes what the
 * argument resolved to.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PlaceholderFunction = (...args: any[]) => PlaceholderResult;

/** What a placeholder function may answer: anything that is not a promise (a value with a `then` is refused when it runs). */
export type PlaceholderResult = string | number | boolean | bigint | null | undefined | (object & { readonly then?: never });

/** The functions a pack declares with its `functions` option: a name to a function. */
export type PlaceholderFunctions = Readonly<Record<string, PlaceholderFunction>>;

/** A function the package ships. Its arity is checked before it runs, so a mistake is named where it was written. */
interface BuiltIn {
  readonly arity: number;
  readonly run: (args: readonly unknown[]) => unknown;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** What a value is, for a message: `an object`, `a number`, `bytes`. */
function describe(value: unknown): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "an array";
  if (isBytes(value)) return "bytes";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

/** Bytes: a `Buffer`, a typed array or an `ArrayBuffer`. */
export function isBytes(value: unknown): value is Uint8Array | ArrayBuffer {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}

function toBytes(bytes: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  return new Uint8Array(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
}

/** Text to encode: a string, or a number, boolean or bigint written as text. An object is refused, so what is encoded is never a guess. */
function textOf(name: string, value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  throw new Error(`${name} was given ${describe(value)}; write ${name}(json(...)) for a value that is not text.`);
}

/** Text, or bytes as they are: for the functions that encode either. */
function textOrBytes(name: string, value: unknown): string | Uint8Array {
  return isBytes(value) ? toBytes(value) : textOf(name, value);
}

/** The first characters of text for a message, masked first so a secret never reaches one. */
function excerpt(text: string): string {
  const masked = redact(text);
  return masked.length > 60 ? `${masked.slice(0, 60)}…` : masked;
}

const toBase64 = (value: unknown): string => {
  const input = textOrBytes("base64", value);
  return (typeof input === "string" ? Buffer.from(input, "utf8") : Buffer.from(input)).toString("base64");
};

/** Where `JSON.parse` failed, as a position only: never the parser's message, which quotes the input. */
function whereJsonFailed(error: unknown, text: string): string {
  const message = error instanceof Error ? error.message : "";
  if (text.trim() === "") {
    return "the text is empty";
  }
  if (/end of (JSON )?input|Unterminated/i.test(message)) {
    return "it ends before the JSON does";
  }
  const position = /position (\d+)/.exec(message)?.[1];
  if (position !== undefined) {
    return `invalid at position ${position}`;
  }
  const first = text.length - text.trimStart().length;
  return `invalid at position ${first}`;
}

/**
 * Whether text is whole base64 or base64url: the alphabet only, padding only at the end, and complete groups. Node's
 * decoder silently drops an incomplete trailing group, so a truncated value would otherwise decode to shorter data.
 * Unpadded text is accepted when its length leaves 2 or 3 characters in the last group, as base64url usually is.
 */
function isWellFormedBase64(text: string): boolean {
  const match = /^([A-Za-z0-9+/_-]*)(={0,2})$/.exec(text);
  if (!match) {
    return false;
  }
  const [, body = "", padding = ""] = match;
  if (padding.length > 0) {
    return (body.length + padding.length) % 4 === 0 && body.length % 4 !== 1;
  }
  return body.length % 4 !== 1;
}

const BUILT_INS: Readonly<Record<string, BuiltIn>> = {
  json: {
    arity: 1,
    run: ([value]) => {
      const text = JSON.stringify(value);
      if (text === undefined) {
        throw new Error(`json was given ${describe(value)}, which has no JSON form.`);
      }
      return text;
    },
  },
  parseJson: {
    arity: 1,
    run: ([value]) => {
      const text = isBytes(value) ? Buffer.from(toBytes(value)).toString("utf8") : textOf("parseJson", value);
      try {
        return JSON.parse(text) as unknown;
      } catch (error) {
        // The parser's own message quotes the start of the text, which can be part of a secret that redaction no
        // longer recognises; keep only where it failed, and quote the text through the masked excerpt.
        throw new Error(`parseJson could not read the text as JSON (${whereJsonFailed(error, text)}). The text starts: ${excerpt(text)}`);
      }
    },
  },
  base64: {
    arity: 1,
    run: ([value]) => toBase64(value),
  },
  base64url: {
    arity: 1,
    run: ([value]) => toBase64(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  },
  decodeBase64: {
    arity: 1,
    run: ([value]) => {
      const text = textOf("decodeBase64", value).trim();
      if (!isWellFormedBase64(text)) {
        throw new Error(`decodeBase64 was given text that is not base64. The text starts: ${excerpt(text)}`);
      }
      const bytes = Buffer.from(text.replace(/-/g, "+").replace(/_/g, "/"), "base64");
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
      } catch {
        throw new Error(`decodeBase64 decoded ${bytes.length} bytes that are not UTF-8 text, so there is no text to return.`);
      }
    },
  },
  urlencode: {
    arity: 1,
    run: ([value]) => encodeURIComponent(textOf("urlencode", value)),
  },
  gzip: {
    arity: 1,
    run: ([value]) => gzipSync(textOrBytes("gzip", value)),
  },
};

/** `file('name.json')` is a built-in whose reader is the pack's, so it is named here and run by the template. */
export const FILE_FUNCTION = "file";

/**
 * `unique('order')` and `uniqueInt('order')` are built-ins whose values are the scenario's (the world's `unique` member), so
 * they are named here and run by the template, as `file` is.
 */
export const UNIQUE_FUNCTIONS: readonly string[] = ["unique", "uniqueInt"];

/** The names no pack may declare. */
export const BUILT_IN_NAMES: readonly string[] = [...Object.keys(BUILT_INS), FILE_FUNCTION, ...UNIQUE_FUNCTIONS];

/** Whether a name is one the package ships. */
export function isBuiltIn(name: string): boolean {
  return name === FILE_FUNCTION || UNIQUE_FUNCTIONS.includes(name) || Object.prototype.hasOwnProperty.call(BUILT_INS, name);
}

/** Every name a placeholder may call: the built-ins, and the pack's own. */
export function knownFunctionNames(custom: PlaceholderFunctions | undefined): string[] {
  return [...BUILT_IN_NAMES, ...Object.keys(custom ?? {})];
}

/** The pack's own function of this name, if it declared one. */
export function customFunction(custom: PlaceholderFunctions | undefined, name: string): PlaceholderFunction | undefined {
  return custom !== undefined && Object.prototype.hasOwnProperty.call(custom, name) ? custom[name] : undefined;
}

/**
 * Runs a function the package ships, or the pack's own, on resolved arguments. Throws a plain error for the template to
 * wrap as AM4510 with the placeholder and the function. `file` is not run here.
 */
export function runFunction(name: string, args: readonly unknown[], custom: PlaceholderFunctions | undefined): unknown {
  const own = customFunction(custom, name);
  if (own !== undefined) {
    const result = own(...args);
    if (typeof result === "object" && result !== null && typeof (result as PromiseLike<unknown>).then === "function") {
      // Taken as handled, so a promise that rejects is not an unhandled rejection of its own; the diagnostic is the failure.
      try {
        (result as PromiseLike<unknown>).then(undefined, () => undefined);
      } catch {
        // A thenable that cannot take a handler is refused all the same.
      }
      throw new Error(`${name} answered with a promise. A function in a placeholder is synchronous: do the waiting in a fixture or a step, and pass the value in.`);
    }
    return result;
  }
  const builtIn = BUILT_INS[name];
  if (builtIn === undefined) {
    throw new Error(`${name} is not a function.`);
  }
  if (args.length !== builtIn.arity) {
    throw new Error(`${name} takes ${builtIn.arity} argument${builtIn.arity === 1 ? "" : "s"}, got ${args.length}.`);
  }
  return builtIn.run(args);
}

/**
 * The `functions` option of a pack, refused with AM4501 where it is written: it is an object, each name can be written in
 * a placeholder, none is a built-in (so a feature reads the same in every project) and each value is a function.
 */
export function refuseBadFunctions(
  functions: unknown,
  site: { readonly label: string; readonly location?: string }
): void {
  const locOpt = site.location !== undefined ? { location: site.location } : undefined;
  if (typeof functions !== "object" || functions === null || Array.isArray(functions)) {
    throw httpStepsError(
      "AM4501",
      `${site.label}: "functions" must be an object of named functions, such as { cents: (amount) => Math.round(Number(amount) * 100) }.`,
      locOpt
    );
  }
  for (const [name, fn] of Object.entries(functions)) {
    if (!NAME.test(name)) {
      throw httpStepsError(
        "AM4501",
        `${site.label}: function name "${name}" cannot be written in a placeholder. Use letters, digits and "_", starting with a letter or "_".`,
        locOpt
      );
    }
    if (isBuiltIn(name)) {
      throw httpStepsError(
        "AM4501",
        `${site.label}: function "${name}" is built in and cannot be redeclared. Built-in functions are ${BUILT_IN_NAMES.join(", ")}.`,
        locOpt
      );
    }
    if (typeof fn !== "function") {
      throw httpStepsError(
        "AM4501",
        `${site.label}: function "${name}" must be a function, not ${describe(fn)}.`,
        locOpt
      );
    }
  }
}
