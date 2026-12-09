/** Where the redactor lives: on `globalThis` under a registered symbol, so two copies of this package share one. */
const REDACTOR = Symbol.for("@autometa/env/redactor");

/** A secret shorter than this is not masked: masking a short value would mangle ordinary text. */
export const MIN_SECRET_LENGTH = 6;

interface Redactor {
  /** Each text to mask (a secret as written, URL-encoded and base64) and the key it belongs to. */
  readonly variants: Map<string, string>;
  /** The texts, longest first: one that contains another is masked whole. */
  ordered: string[] | undefined;
  /** The keys already warned about as too short to mask, so each is named once per process. */
  readonly warned?: Set<string>;
}

const redactor = (): Redactor => {
  const holder = globalThis as unknown as Record<symbol, Redactor | undefined>;
  const state = (holder[REDACTOR] ??= { variants: new Map(), ordered: undefined, warned: new Set() });
  // A redactor made by an older copy of this package has no `warned`.
  (state as { warned?: Set<string> }).warned ??= new Set();
  return state;
};

/** The code of the warning for a declared secret that is too short to mask. */
export const SHORT_SECRET_CODE = "AM2530";

/** Says, once per key per process, that a declared secret is under the floor. The text names the key, never the value. */
const warnShort = (state: Redactor, key: string): void => {
  const warned = state.warned as Set<string>;
  if (warned.has(key)) {
    return;
  }
  warned.add(key);
  process.emitWarning(
    `${SHORT_SECRET_CODE}  ${key} is declared secret but is shorter than ${MIN_SECRET_LENGTH} characters, so it is not masked. ` +
      `Use a longer value, or do not declare it secret.`,
    { type: "AutometaEnvWarning", code: SHORT_SECRET_CODE }
  );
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
 * base64, wherever `redact` is applied. A text shorter than {@link MIN_SECRET_LENGTH} is left alone, and its key is
 * named once in a warning (`AM2530`, never the value). Callers that register guesses (the name-based fallback) filter
 * short values out first, so only a declared secret warns.
 */
export const registerSecrets = (secrets: Readonly<Record<string, string | readonly string[]>>): void => {
  const state = redactor();
  for (const [key, given] of Object.entries(secrets)) {
    for (const value of typeof given === "string" ? [given] : given) {
      if (typeof value !== "string") {
        continue;
      }
      if (value.trim().length < MIN_SECRET_LENGTH) {
        // An empty value is an unset key, not a short secret.
        if (value.trim().length > 0) {
          warnShort(state, key);
        }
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
  state.warned?.clear();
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

/** What `redactBytes` searches in: one character per byte (latin1), so a search is a byte search and nothing is decoded. */
const binary = (text: string): string => Buffer.from(text, "utf8").toString("latin1");

/**
 * Masks secrets in bytes, without decoding them: each text the redactor knows (a secret as written, URL-encoded,
 * base64 and the rest), as the UTF-8 bytes it is written in, is searched for in the bytes and replaced with the bytes
 * of its mask. Text, text with a byte order mark or a stray byte, a latin1 file and a binary payload with a readable
 * chunk (a PNG `tEXt` chunk) are all searched the same way, and every other byte stays as it was. Bytes without a
 * secret come back as the same array. A secret that is not stored as one of those texts (UTF-16, compressed or
 * encrypted data) is not found.
 */
export const redactBytes = (bytes: Uint8Array): Uint8Array => {
  const state = redactor();
  if (state.variants.size === 0 || bytes.byteLength === 0) {
    return bytes;
  }
  state.ordered ??= [...state.variants.keys()].sort((a, b) => b.length - a.length);
  const original = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  let result = original;
  for (const variant of state.ordered) {
    const needle = binary(variant);
    if (result.includes(needle)) {
      result = result.split(needle).join(binary(maskOf(state.variants.get(variant) as string)));
    }
  }
  return result === original ? bytes : new Uint8Array(Buffer.from(result, "latin1"));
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
