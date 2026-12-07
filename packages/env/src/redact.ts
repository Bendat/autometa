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

/**
 * Adds secrets to the process-wide redactor: `{ KEY: value }`. The value is masked as written, URL-encoded and in
 * base64, wherever `redact` is applied. A value shorter than {@link MIN_SECRET_LENGTH} is left alone.
 */
export const registerSecrets = (secrets: Readonly<Record<string, string>>): void => {
  const state = redactor();
  for (const [key, value] of Object.entries(secrets)) {
    if (typeof value !== "string" || value.length < MIN_SECRET_LENGTH) {
      continue;
    }
    for (const variant of new Set([value, encodeURIComponent(value), Buffer.from(value, "utf8").toString("base64")])) {
      if (variant.length >= MIN_SECRET_LENGTH) {
        state.variants.set(variant, key);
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

/**
 * Masks secrets in an error's message and stack in place, and returns it. Anything that is not an error comes back
 * as it was: a thrown string is masked.
 */
export const redactError = (error: unknown): unknown => {
  if (typeof error === "string") {
    return redact(error);
  }
  if (!(error instanceof Error) || redactor().variants.size === 0) {
    return error;
  }
  for (const field of ["message", "stack"] as const) {
    const text = error[field];
    if (typeof text === "string") {
      const masked = redact(text);
      if (masked !== text) {
        try {
          Object.defineProperty(error, field, { value: masked, configurable: true, writable: true, enumerable: false });
        } catch {
          // A frozen error keeps its text; the caller still has the masked copy it prints.
        }
      }
    }
  }
  return error;
};
