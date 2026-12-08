/** Where the redactor lives: on `globalThis` under a registered symbol, so two copies of this package share one. */
const REDACTOR = Symbol.for("@autometa/env/redactor");

/** A secret shorter than this is not masked: masking a short value would mangle ordinary text. */
export const MIN_SECRET_LENGTH = 6;

interface Redactor {
  /** Each text to mask (a secret as written, URL-encoded and base64) and the key it belongs to. */
  readonly variants: Map<string, string>;
  /** The texts, longest first: one that contains another is masked whole. */
  ordered: string[] | undefined;
}

const redactor = (): Redactor => {
  const holder = globalThis as unknown as Record<symbol, Redactor | undefined>;
  return (holder[REDACTOR] ??= { variants: new Map(), ordered: undefined });
};

/** The mask for a key: `‹CAFE_TOKEN›`. It names the key, never the value. */
export const maskOf = (key: string): string => `‹${key}›`;

/** The form of a value in a query string that `URLSearchParams` writes: a space as `+`, and `!'()~` and `*` escaped or not as it does. */
const formEncoded = (value: string): string => new URLSearchParams({ v: value }).toString().slice(2);

/** `encodeURIComponent` that also escapes the characters it leaves alone (`!'()*~`), as a strict encoder writes them. */
const strictlyEncoded = (value: string): string =>
  encodeURIComponent(value).replace(/[!'()*~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

/** The texts a secret shows up as in output: as written and trimmed, JSON-escaped (inside a JSON string), URL-encoded (as a component, as a form and strictly) and base64. */
const variantsOf = (value: string): string[] => {
  const variants = new Set<string>();
  for (const base of new Set([value, value.trim()])) {
    if (base === "") {
      continue;
    }
    variants.add(base);
    variants.add(JSON.stringify(base).slice(1, -1));
    variants.add(encodeURIComponent(base));
    variants.add(formEncoded(base));
    variants.add(strictlyEncoded(base));
    variants.add(Buffer.from(base, "utf8").toString("base64"));
  }
  return [...variants];
};

/**
 * Adds secrets to the process-wide redactor: `{ KEY: value }`, or `{ KEY: [text, another text] }` for a key that is
 * written one way and parsed to another. Each text is masked as written, trimmed, JSON-escaped, URL-encoded and in
 * base64, wherever `redact` is applied. A text shorter than {@link MIN_SECRET_LENGTH} is left alone.
 */
export const registerSecrets = (secrets: Readonly<Record<string, string | readonly string[]>>): void => {
  const state = redactor();
  for (const [key, given] of Object.entries(secrets)) {
    for (const value of typeof given === "string" ? [given] : given) {
      if (typeof value !== "string" || value.trim().length < MIN_SECRET_LENGTH) {
        continue;
      }
      for (const variant of variantsOf(value)) {
        if (variant.length >= MIN_SECRET_LENGTH && !state.variants.has(variant)) {
          state.variants.set(variant, key);
        }
      }
    }
  }
  state.ordered = undefined;
};

/** Forgets every registered secret. For tests, and for a host that loads another project. */
export const clearSecrets = (): void => {
  const state = redactor();
  state.variants.clear();
  state.ordered = undefined;
};

/** Replaces every registered secret in `text` with the mask of its key. Plain string search, no patterns. */
export const redact = (text: string): string => {
  const state = redactor();
  if (state.variants.size === 0 || text === "") {
    return text;
  }
  state.ordered ??= [...state.variants.keys()].sort((a, b) => b.length - a.length);
  let result = text;
  for (const variant of state.ordered) {
    if (result.includes(variant)) {
      result = result.split(variant).join(maskOf(state.variants.get(variant) as string));
    }
  }
  return result;
};

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The text a run of bytes spells in UTF-8, or `undefined` for bytes that are not valid UTF-8. */
const textOf = (bytes: Uint8Array): string | undefined => {
  try {
    return utf8.decode(bytes);
  } catch {
    return undefined;
  }
};

/**
 * Masks secrets in bytes that are text. A secret cannot be found in an image, so bytes are searched only when they
 * decode as UTF-8: they are masked as text and written back as UTF-8 bytes. Bytes that are not text, and bytes with no
 * secret in them, come back as the same array.
 */
export const redactBytes = (bytes: Uint8Array): Uint8Array => {
  if (redactor().variants.size === 0 || bytes.byteLength === 0) {
    return bytes;
  }
  const text = textOf(bytes);
  if (text === undefined) {
    return bytes;
  }
  const masked = redact(text);
  return masked === text ? bytes : new TextEncoder().encode(masked);
};

const ERROR_TEXT = ["message", "stack", "reason"] as const;
const ERROR_LISTS = ["errors", "failures"] as const;
const ERROR_NESTED = ["cause", "error"] as const;
const ERROR_VALUES = ["actual", "expected"] as const;

/** A value shaped like an error, from any realm: `instanceof Error` is false for an error made outside a Jest or `vm` sandbox. */
const isErrorLike = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && typeof (value as { message?: unknown }).message === "string";

/** A copy of a value with every string in it masked, or the value itself when nothing in it changed. */
const maskValue = (value: unknown, depth = 0): unknown => {
  if (typeof value === "string") {
    return redact(value);
  }
  if (depth > 5 || typeof value !== "object" || value === null) {
    return value;
  }
  const prototype = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    const masked = value.map((inner) => maskValue(inner, depth + 1));
    return masked.some((inner, at) => inner !== value[at]) ? masked : value;
  }
  if (prototype === Object.prototype || prototype === null) {
    let copy: Record<string, unknown> | undefined;
    for (const [key, inner] of Object.entries(value)) {
      const masked = maskValue(inner, depth + 1);
      if (masked !== inner) {
        copy ??= { ...(value as Record<string, unknown>) };
        copy[key] = masked;
      }
    }
    return copy ?? value;
  }
  return value;
};

const setField = (target: Record<string, unknown>, field: string, value: unknown): void => {
  try {
    Object.defineProperty(target, field, { value, configurable: true, writable: true, enumerable: Object.prototype.propertyIsEnumerable.call(target, field) });
  } catch {
    // A frozen error keeps its text; the caller still has the masked copy it prints.
  }
};

const maskError = (error: Record<string, unknown>, seen: Set<object>): void => {
  if (seen.has(error)) {
    return;
  }
  seen.add(error);
  for (const field of ERROR_TEXT) {
    const text = error[field];
    if (typeof text === "string") {
      const masked = redact(text);
      if (masked !== text) {
        setField(error, field, masked);
      }
    }
  }
  for (const field of ERROR_VALUES) {
    if (field in error) {
      const masked = maskValue(error[field]);
      if (masked !== error[field]) {
        setField(error, field, masked);
      }
    }
  }
  for (const field of ERROR_LISTS) {
    const list = error[field];
    if (Array.isArray(list)) {
      for (const inner of list) {
        if (isErrorLike(inner)) {
          maskError(inner, seen);
        }
      }
    }
  }
  // `cause` is the error that led to this one; `error` is the original a collected failure keeps (an `ensure.soft` or
  // `ensure.all` aggregate holds each `EnsureError` there, with its own `actual` and `expected`).
  for (const field of ERROR_NESTED) {
    const nested = error[field];
    if (typeof nested === "string") {
      setField(error, field, redact(nested));
    } else if (isErrorLike(nested)) {
      maskError(nested, seen);
    }
  }
};

/**
 * Masks secrets in an error in place, and returns it: its message, stack, `reason` (a pending scenario's), the
 * `actual` and `expected` values of a failed assertion, the entries of an aggregate (`errors`, `failures`) and its
 * `cause`, all the way down. Anything that is not an error comes back as it was: a thrown string is masked.
 */
export const redactError = (error: unknown): unknown => {
  if (typeof error === "string") {
    return redact(error);
  }
  if (!isErrorLike(error) || redactor().variants.size === 0) {
    return error;
  }
  maskError(error, new Set());
  return error;
};
