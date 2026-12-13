import { inspect, types } from "node:util";

import { sharedState } from "@autometa/errors";

/** A secret shorter than this is not masked: masking a short value would mangle ordinary text. */
export const MIN_SECRET_LENGTH = 6;

interface Redactor {
  /** Each text to mask (a secret as written, URL-encoded and base64) and the key it belongs to. */
  readonly variants: Map<string, string>;
  /** The texts, longest first: one that contains another is masked whole. */
  ordered: string[] | undefined;
  /** The keys already warned about as too short to mask, so each is named once per process. */
  readonly warned: Set<string>;
}

/** Shared state (D-114), so two copies of this package share one redactor. A shape change raises its version. */
const redactorState = sharedState<Redactor>("@autometa/env/redactor", 1, "@autometa/env");

const redactor = (): Redactor => redactorState.getOrCreate(() => ({ variants: new Map(), ordered: undefined, warned: new Set() }));

/**
 * `redact`, published for packages that mask text without importing this one: the executor masks what a step writes to the
 * console. A package that is not loaded has registered no secret, so the reader falls back to the text as it is.
 */
const redactApiState = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/env");

/** The code of the warning for a declared secret that is too short to mask. */
export const SHORT_SECRET_CODE = "AM2530";

/** Says, once per key per process, that a declared secret is under the floor. The text names the key, never the value. */
const warnShort = (state: Redactor, key: string): void => {
  const { warned } = state;
  if (warned.has(key)) {
    return;
  }
  warned.add(key);
  process.emitWarning(
    `${SHORT_SECRET_CODE}: ${key} is declared secret but is shorter than ${MIN_SECRET_LENGTH} characters, so it is not masked. ` +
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

redactApiState.set({ redact });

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

/** Fields that say what an error is, not what it holds: they are never rewritten, so its class, name and code survive. */
const IDENTITY_FIELDS: ReadonlySet<string> = new Set(["name", "code"]);

/** Fields whose values are errors (or lists of them) in their own right: an object with a `message` there is masked in place. */
const ERROR_FIELDS: ReadonlySet<string> = new Set(["cause", "error", "errors", "failures"]);

/** How deep errors and values nest before the rest is judged as text instead (a chain this long is not a real one). */
const MAX_DEPTH = 64;

/** What stands for a value nested deeper than {@link MAX_DEPTH}. */
const TOO_DEEP = "[nested too deeply to be checked for secrets]";

/** What one call remembers: where each object went, so a cycle is visited once and every path to it sees the same result. */
interface Walk {
  /** An object to what stands for it now: itself when it is masked in place, a copy when it is not. */
  readonly done: Map<object, unknown>;
  /** The objects being walked right now, to notice a path that leads back to one. */
  readonly active: Set<object>;
  /** The objects a path led back to while they were being walked: a copy of one would still hold the original. */
  readonly looped: Set<object>;
  /** Errors are copied, not written to, so no error the caller holds is changed. */
  readonly copy: boolean;
  /** Set when the walk found something to mask (or could not check it): without it, the value comes back as it is. */
  changed: boolean;
}

/** Masks `text`, and notes on the walk that there was something to mask. */
const maskText = (text: string, walk: Walk): string => {
  const masked = redact(text);
  if (masked !== text) {
    walk.changed = true;
  }
  return masked;
};

/** An error from any realm: `instanceof Error` is false for one made outside a Jest or `vm` sandbox. */
const isNativeError = (value: object): boolean => value instanceof Error || types.isNativeError(value);

/** A value that is an error by its shape: an object that has text for a `message`. */
const hasMessage = (value: object): boolean => typeof (value as { message?: unknown }).message === "string";

const isPlain = (value: object): boolean => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** An instance of a class the user wrote: a plain bag of fields behind a prototype, with no internal slots a copy would lose (a `URL`, a `Date`, a stream). */
const isUserObject = (value: object): boolean => Object.prototype.toString.call(value) === "[object Object]" && !isPlain(value);

/**
 * What stands for a value this walk cannot take apart (an instance of a class, a value too deep): its text, as
 * `util.inspect` writes it, masked, when that text holds a secret; the value itself when it holds none. Text is what a
 * reporter shows of such a value anyway.
 */
const asText = (value: object, walk: Walk): unknown => {
  const text = inspect(value, { depth: 8, maxArrayLength: 200, maxStringLength: 50_000, breakLength: Infinity, getters: false });
  const masked = maskText(text, walk);
  return masked === text ? value : masked;
};

/**
 * The same walk for everything an error holds, so a field nobody listed is masked too (`unawaited`, `label`, an HTTP
 * client's `config`, a field a user's error class adds). A string is masked; an error is masked in place; any other
 * object is copied when a secret is in it and shared when none is, so a value the test still holds (the subject of a
 * failed assertion) is never changed.
 */
const scrub = (value: unknown, walk: Walk, depth: number, asError: boolean): unknown => {
  if (typeof value === "string") {
    return maskText(value, walk);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (walk.done.has(value)) {
    return walk.done.get(value);
  }
  if (walk.active.has(value)) {
    walk.looped.add(value);
    return value;
  }
  if (depth > MAX_DEPTH) {
    // Not walked, so not known to be clean: nothing a chain this long holds is a reason to risk a secret.
    walk.changed = true;
    return TOO_DEEP;
  }
  if (isNativeError(value) || (asError && hasMessage(value))) {
    return scrubError(value, walk, depth);
  }
  if (ArrayBuffer.isView(value)) {
    return scrubBytes(value, walk);
  }
  const mark = walk.done.size;
  walk.active.add(value);
  try {
    let result = walk.looped.has(value) ? undefined : scrubContents(value, walk, depth, asError, false);
    if (result === undefined || (result !== value && walk.looped.has(value))) {
      // Something led back to this object, so a copy of it made as the walk went would still point at the original, secret
      // and all. Walk it again, with a copy that stands in for the object from the start: the way back leads to the copy.
      forget(walk, mark);
      result = scrubContents(value, walk, depth, asError, true);
    }
    return remember(walk, value, result);
  } finally {
    walk.active.delete(value);
  }
};

/** Drops what the walk remembered after `mark`, which was made while a cycle was not known and may point at an original. */
const forget = (walk: Walk, mark: number): void => {
  let at = 0;
  for (const key of [...walk.done.keys()]) {
    if (at++ >= mark) {
      walk.done.delete(key);
    }
  }
};

const remember = (walk: Walk, original: object, result: unknown): unknown => {
  walk.done.set(original, result);
  return result;
};

const scrubBytes = (view: ArrayBufferView, walk: Walk): unknown => {
  if (!(view instanceof Uint8Array)) {
    return view;
  }
  const masked = redactBytes(view);
  if (masked === view) {
    return view;
  }
  walk.changed = true;
  return Buffer.isBuffer(view) ? Buffer.from(masked) : masked;
};

/**
 * An array, a plain object, a Map or a Set, copied when something in it changed; any other object as text when it holds a
 * secret. Only the entries of an array that sits in an error's field (`errors`, `failures`) can be errors of their own, so
 * only those are masked in place. With `copied`, the copy exists before its entries are walked and is always returned (the
 * object is in a cycle that holds a secret): an entry that leads back to the object finds the copy.
 */
const scrubContents = (value: object, walk: Walk, depth: number, asError: boolean, copied: boolean): unknown => {
  const next = (inner: unknown, inErrors = false): unknown => scrub(inner, walk, depth + 1, inErrors);
  const stand = <T extends object>(shell: T): T => {
    walk.done.set(value, shell);
    return shell;
  };
  if (Array.isArray(value)) {
    // A copy has the length, the indices and the holes of the array, and the properties it has besides its elements.
    const emptyCopy = (): unknown[] => {
      const copy = new Array<unknown>(value.length);
      return Object.getPrototypeOf(value) === Array.prototype ? copy : (Object.setPrototypeOf(copy, Object.getPrototypeOf(value)) as unknown[]);
    };
    const keys = Object.keys(value);
    const isIndex = (key: string): boolean => String(Number(key)) === key;
    const at = (key: string): unknown => next((value as unknown as Record<string, unknown>)[key], asError && isIndex(key));
    const put = (copy: unknown[], key: string, inner: unknown): void => {
      (copy as unknown as Record<string, unknown>)[key] = inner;
    };
    if (copied) {
      const shell = stand(emptyCopy());
      for (const key of keys) {
        put(shell, key, at(key));
      }
      return shell;
    }
    const masked = keys.map((key) => [key, at(key)] as const);
    if (masked.every(([key, inner]) => inner === (value as unknown as Record<string, unknown>)[key])) {
      return value;
    }
    const copy = emptyCopy();
    for (const [key, inner] of masked) {
      put(copy, key, inner);
    }
    return copy;
  }
  if (value instanceof Map) {
    if (copied) {
      const shell = stand(new Map<unknown, unknown>());
      for (const [key, inner] of [...value]) {
        shell.set(next(key), next(inner));
      }
      return shell;
    }
    const kept = [...value];
    const entries = kept.map(([key, inner]) => [next(key), next(inner)] as const);
    return entries.some(([key, inner], at) => key !== kept[at]?.[0] || inner !== kept[at]?.[1]) ? new Map(entries) : value;
  }
  if (value instanceof Set) {
    if (copied) {
      const shell = stand(new Set<unknown>());
      for (const inner of [...value]) {
        shell.add(next(inner));
      }
      return shell;
    }
    const kept = [...value];
    const masked = kept.map((inner) => next(inner));
    return masked.some((inner, at) => inner !== kept[at]) ? new Set(masked) : value;
  }
  if (isPlain(value) || isUserObject(value)) {
    // The copy has the prototype of the original, so a class instance still reads as its class.
    const copyOfValue = (): Record<string, unknown> => Object.assign(Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>, value);
    let copy: Record<string, unknown> | undefined = copied ? stand(copyOfValue()) : undefined;
    for (const [key, inner] of Object.entries(value)) {
      const masked = next(inner);
      if (masked !== inner) {
        copy ??= copyOfValue();
        copy[key] = masked;
      }
    }
    return copy ?? value;
  }
  return asText(value, walk);
};

/**
 * The fields of an error a reporter reads by name, which are read through a getter when one defines them, on the error or
 * on its class (`get message()`). Any other getter on the prototype chain is left alone.
 */
const REPORTING_FIELDS: readonly string[] = ["message", "cause", "reason", "error", "errors", "failures", "actual", "expected", "label"];

/** A field of an error the walk reads, and how it can be written back. */
interface Field {
  readonly key: string | symbol;
  /** The property it is read from: the error's own, or the one a class of its chain defines, whose value a masked own field shadows. */
  readonly property: PropertyDescriptor;
  readonly own: boolean;
}

/** The property that defines `key` on the prototype chain of an error (below `Object.prototype`), or `undefined`. */
const inheritedProperty = (error: object, key: string): PropertyDescriptor | undefined => {
  for (let prototype = Object.getPrototypeOf(error) as object | null; prototype !== null && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype) as object | null) {
    const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
    if (descriptor !== undefined) {
      return descriptor;
    }
  }
  return undefined;
};

/**
 * What of an error is read and masked, besides its `stack` (below): every own field that holds a value, whatever its key;
 * the own getters a serializer would call (an enumerable one, or a reporting field); and the reporting fields a class of
 * its chain defines, as a getter or as a value (`Object.create(error)` has no `message` of its own, and reads the one of
 * `error`). Reading any other getter would run code of the user's that nothing asked for: a getter that is not enumerable
 * and not a reporting field is not read by a reporter either, so it is left alone.
 */
const fieldsOf = (error: object): Field[] => {
  const fields: Field[] = [];
  const own = new Set<string | symbol>();
  for (const key of Reflect.ownKeys(error)) {
    own.add(key);
    if (IDENTITY_FIELDS.has(key as string) || key === "stack") {
      continue;
    }
    const property = Object.getOwnPropertyDescriptor(error, key);
    if (property === undefined) {
      continue;
    }
    if ("value" in property || (typeof key === "string" && (property.enumerable === true || REPORTING_FIELDS.includes(key)))) {
      fields.push({ key, property, own: true });
    }
  }
  for (const key of REPORTING_FIELDS) {
    const property = own.has(key) ? undefined : inheritedProperty(error, key);
    if (property !== undefined) {
      fields.push({ key, property, own: false });
    }
  }
  return fields;
};

/** Whether a masked value can be written back to the error itself: if not, the walk masks a copy. */
const writable = (error: object, { property, own }: Field): boolean => {
  if (!own) {
    return Object.isExtensible(error);
  }
  return property.configurable === true || ("value" in property && property.writable === true);
};

/** The value of a field, read the way a reporter reads it (through its getter); `undefined` when the getter throws, since nobody can read that. */
const readField = (error: object, { key, property, own }: Field): unknown => {
  try {
    return own && "value" in property ? property.value : (error as Record<string | symbol, unknown>)[key];
  } catch {
    return undefined;
  }
};

/** Whether masking a value can change it: text with a secret in it, or an object (which may hold one, or be copied). */
const mayChange = (value: unknown): boolean => (typeof value === "string" ? redact(value) !== value : typeof value === "object" && value !== null);

/**
 * The text an error shows as its stack, or `undefined`. The engine keeps `stack` as an accessor of the error (not a plain
 * field) and builds it once, so it is read and written by name, apart from the fields the walk goes through.
 */
const stackOf = (error: object): string | undefined => {
  try {
    const stack = (error as { stack?: unknown }).stack;
    return typeof stack === "string" ? stack : undefined;
  } catch {
    return undefined;
  }
};

/** A copy of an error with its prototype and fields, open to writes: the stack is a field of the copy, as text. */
const copyOf = (error: object, stack: string | undefined): object => {
  const descriptors = Object.getOwnPropertyDescriptors(error);
  delete descriptors["stack"];
  for (const descriptor of Object.values(descriptors)) {
    descriptor.configurable = true;
    if ("value" in descriptor) {
      descriptor.writable = true;
    }
  }
  const copy = Object.create(Object.getPrototypeOf(error), descriptors) as object;
  if (stack !== undefined) {
    Object.defineProperty(copy, "stack", { value: stack, configurable: true, writable: true, enumerable: false });
  }
  return copy;
};

/** Writes the masked stack: as a field when the error lets it be redefined, through its setter when it does not. */
const setStack = (error: object, stack: string): void => {
  try {
    Object.defineProperty(error, "stack", { value: stack, configurable: true, writable: true, enumerable: false });
  } catch {
    (error as { stack?: unknown }).stack = stack;
  }
  if (stackOf(error) !== stack) {
    throw new Error("the stack of an error could not be masked");
  }
};

/** Whether `stack` can be masked on the error itself: a field it lets be redefined or assigned, or a new one when it takes any. */
const stackWritable = (error: object): boolean => {
  const own = Object.getOwnPropertyDescriptor(error, "stack");
  if (own === undefined) {
    return Object.isExtensible(error);
  }
  return own.configurable === true || ("value" in own ? own.writable === true : own.set !== undefined);
};

/**
 * Masks an error in place: every text it holds (its message and stack, the fields of an assertion, each entry of an
 * aggregate, its cause, whatever fields its class adds) and the errors in them. Its identity, class, `name` and `code`
 * are left as they are. A field that is a getter is read through it, and when its value holds a secret it is replaced by
 * the masked value as a plain field (a getter that returns a string without a secret stays a getter; one that returns an
 * object is pinned to the masked object, since it may hand out a new one on every read). A field of the error's own that
 * holds a value keeps its flags when it is masked, so a sealed error is masked in place. An error that has to be written
 * where it cannot be (a frozen or read-only field, a getter that cannot be redefined, a field of its class on an error that
 * takes no new field, a stack that cannot be replaced) is copied, with the same prototype, and the copy is returned.
 */
const scrubError = (error: object, walk: Walk, depth: number): unknown => {
  const stack = stackOf(error);
  // Only a field that holds something that may change is written, so only one of those decides whether a copy is needed:
  // an error that cannot be written to, and has nothing to mask, comes back as it is.
  const reads = fieldsOf(error)
    .map((field) => ({ field, value: readField(error, field) }))
    .filter(({ value }) => mayChange(value));
  const maskedStack = stack === undefined ? undefined : maskText(stack, walk);
  const stackChanges = stack !== undefined && maskedStack !== stack;
  let copied = walk.copy || reads.some(({ field }) => !writable(error, field)) || (stackChanges && !stackWritable(error));
  // The stack is written before anything is walked, so that whether the error has to be copied is known when the walk
  // starts: a way back to the error, found on the way, must lead to the copy, not to an original that still holds the text.
  // A setter that takes the write and keeps the old text is found out here.
  if (!copied && stackChanges) {
    try {
      setStack(error, maskedStack as string);
    } catch {
      copied = true;
    }
  }
  const target = copied ? copyOf(error, maskedStack ?? stack) : error;
  walk.done.set(error, target);
  walk.active.add(error);
  try {
    for (const { field, value } of reads) {
      const masked = scrub(value, walk, depth + 1, typeof field.key === "string" && ERROR_FIELDS.has(field.key));
      const { property } = field;
      // A getter may hand out a new object each time it is read, so the masked one is pinned: it is what is read next.
      const pinned = !(field.own && "value" in property) && typeof masked === "object" && masked !== null;
      if (masked !== value || pinned) {
        // A field of the error's own that holds a value keeps its flags (a sealed error's field is writable, not configurable);
        // a getter, or a field of a class, is shadowed by a plain field.
        Object.defineProperty(
          target,
          field.key,
          field.own && "value" in property
            ? { value: masked }
            : { value: masked, configurable: true, writable: true, enumerable: property.enumerable ?? false }
        );
      }
    }
  } finally {
    walk.active.delete(error);
  }
  return target;
};

/** What stands in for an error the walk could not finish with: it names the class and the code, and holds nothing else. */
const withheld = (error: unknown): Error => {
  const stand = new Error("The error was withheld: it could not be checked for secrets.");
  try {
    const { name, code } = error as { name?: unknown; code?: unknown };
    if (typeof name === "string") {
      stand.name = redact(name);
    }
    if (typeof code === "string") {
      (stand as { code?: string }).code = code;
    }
  } catch {
    // An error that cannot even be asked its name stays a plain one.
  }
  return stand;
};

/**
 * Masks the secrets in whatever was thrown, and returns it. This is the one rule for an error that leaves a step, a hook
 * or a cleanup, so it covers every part of one a reporter, a log or a message could print:
 *
 * - its message and stack, its `cause` (to any depth, a cycle included) and the errors an aggregate holds (`errors`,
 *   `failures`, and the `error` each failure keeps), `actual`, `expected`, `label`, `reason` and any other field;
 * - values inside those fields: arrays, plain objects, instances of a user's classes, maps, sets and bytes are masked
 *   (copied when a secret is in them, a copy of an instance keeps its prototype, so the value a test still holds is not
 *   changed); a value that cannot be copied (a `URL`, a stream) is replaced by its text, masked, when that text holds a
 *   secret, and what is nested deeper than {@link MAX_DEPTH} levels (64: no real cause chain is) by a note.
 *
 * An error is masked in place, so its identity, class, `name` and `code` stay (`instanceof` works, a code such as
 * `AM5001` survives, and every holder of the error sees the masked one). A `message`, `cause` or other reporting field
 * that is a getter (on the error or on its class) is read through the getter and, when it holds a secret, replaced by the
 * masked value as a plain field; own getters that a serializer calls (enumerable ones) are read too, and no other getter is.
 * Only an error that holds a secret where it cannot be written (a frozen one, a getter that cannot be redefined, a stack
 * that cannot be replaced) comes back as a copy with the
 * same prototype. A value that is in a cycle and holds a secret is copied with the cycle kept; the original is never
 * returned once a secret was found in it. A thrown string is masked; an object that is not an error is
 * masked the way a value in an error is; a number, `null` or `undefined` come back as they were. Text that is already a
 * mask stays one. This function does not throw: an error it cannot walk is replaced by one that names its class and code and
 * holds no text.
 */
export const redactError = (error: unknown, options: RedactErrorOptions = {}): unknown => {
  if (typeof error === "string") {
    return redact(error);
  }
  if (typeof error !== "object" || error === null || redactor().variants.size === 0) {
    return error;
  }
  try {
    const walk: Walk = { done: new Map(), active: new Set(), looped: new Set(), copy: options.copy === true, changed: false };
    const result = scrub(error, walk, 0, true);
    // A copy is made only of what masking changes: an error with nothing to mask is the error itself.
    return walk.copy && !walk.changed ? error : result;
  } catch {
    return withheld(error);
  }
};

/** How {@link redactError} treats the errors it is given. */
export interface RedactErrorOptions {
  /**
   * Mask copies, not the errors themselves: when something in the value holds a secret, every error in it (the error,
   * its causes, the errors an aggregate holds) is copied, with its prototype, and the copy is masked, so the error the
   * caller holds is left as it was thrown. Without it an error is masked in place. A value with nothing to mask (no
   * secret registered, or none of them in it) comes back as it is, in either mode: the same error, not a copy.
   */
  readonly copy?: boolean;
}
