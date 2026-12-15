/**
 * The test-data builder: `Builder.of<T>(defaults)` returns a class, and a subclass of it holds named
 * variants. State is the DTO itself (plain data), so `with` and `edit` rebuild a builder from it.
 */

import { DiagnosticError } from "@autometa/errors";

type Fn = (...args: never[]) => unknown;
type Primitive = string | number | boolean | bigint | symbol | null | undefined;
/** Values a draft or a path walk treats as one leaf: they are not mapped over. */
type Opaque = Primitive | Fn | Date | RegExp | Error | ArrayBuffer | ArrayBufferView;

/** A default is the value, or a function that makes a fresh one each time a builder starts. */
export type BuilderDefaults<T> = { [K in keyof T]: T[K] | (() => T[K]) };

/**
 * `T` as `edit` hands it to a callback: `readonly` removed at every depth, so a draft is changed in
 * place. Dates stay Dates; a `ReadonlyMap` or `ReadonlySet` becomes a `Map` or `Set`.
 */
export type BuilderDraft<T> = T extends Opaque
  ? T
  : T extends ReadonlyMap<infer K, infer V>
  ? Map<BuilderDraft<K>, BuilderDraft<V>>
  : T extends ReadonlySet<infer E>
  ? Set<BuilderDraft<E>>
  : { -readonly [K in keyof T]: BuilderDraft<T[K]> };

declare const reserved: unique symbol;
/** Marks `with`, `edit` and `build` so that a subclass cannot replace them, as a method or a property. */
type Reserved<F> = F & { readonly [reserved]: true };

/**
 * A builder: immutable state, three members. A contract field is never a member, so a field may be
 * named `build` or `defaults`; a variant method may share a name with a field. `with`, `edit` and
 * `build` are reserved: a subclass that declares one is a compile error.
 */
export interface Builder<T extends object> {
  /** Flat, shallow overrides. Returns a new builder of the same class; this one is unchanged. */
  readonly with: Reserved<(overrides: Partial<T>) => this>;
  /**
   * Runs `change` on a copy of the state, with every field writable at every depth, and returns a new
   * builder of the same class. The callback's return value is ignored.
   */
  readonly edit: Reserved<(change: (draft: BuilderDraft<T>) => void) => this>;
  /** The value, synchronously, as a fresh copy each call. */
  readonly build: Reserved<() => T>;
}

/** The class `Builder.of` returns: `new X(seed?)`, the seed laid over the defaults. */
export type BuilderConstructor<T extends object> = new (seed?: Partial<T>) => Builder<T>;

// -- plain data only: a contract with a function-valued field is a compile error -------------------

type Joined<K extends string, P> = P extends ""
  ? K
  : P extends `[${string}`
  ? `${K}${P}`
  : P extends string
  ? `${K}.${P}`
  : never;
type InArray<P> = P extends ""
  ? "[]"
  : P extends `[${string}`
  ? `[]${P}`
  : P extends string
  ? `[].${P}`
  : never;

/** The paths of the function-valued fields of `T` (`"onDone"`, `"deep.items[].callback"`); `""` is `T` itself. */
type FunctionPaths<T, Depth extends unknown[] = []> = Depth["length"] extends 6
  ? never
  : 0 extends 1 & T
  ? never
  : T extends Fn
  ? ""
  : T extends Opaque
  ? never
  : T extends readonly (infer E)[]
  ? InArray<FunctionPaths<E, [...Depth, 0]>>
  : T extends ReadonlyMap<unknown, infer V>
  ? InArray<FunctionPaths<V, [...Depth, 0]>>
  : T extends ReadonlySet<infer E>
  ? InArray<FunctionPaths<E, [...Depth, 0]>>
  : T extends object
  ? {
      [K in keyof T & string]-?: FunctionPaths<T[K], [...Depth, 0]> extends infer P
        ? Joined<K, P>
        : never;
    }[keyof T & string]
  : never;

/** What `Builder.of` asks for when `T` is not plain data: nothing can satisfy it, and the message names the field. */
type PlainDataOnly<Message extends string> = { readonly "plain data only": Message };

/** A builder builds one record: arrays, tuples and functions are not contracts. */
type OfDefaults<T> = [T] extends [readonly unknown[] | Fn]
  ? PlainDataOnly<"Builder.of<T> builds one object: T is an array, a function or a primitive. For a list, use an array of builders or a factory function">
  : OfRecord<T>;

type OfRecord<T> = [FunctionPaths<T>] extends [never]
  ? BuilderDefaults<T>
  : PlainDataOnly<`Builder.of<T> holds plain data only: field ${FunctionPaths<T>} is a function. Build the data, then pass it to your class`>;

// -- implementation ------------------------------------------------------------------------------

const hasOwn = (target: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(target, key);

/** `AM3203` when the defaults are declared, `AM3204` when a builder copies a value it holds or is given. */
type CopyCode = "AM3203" | "AM3204";

function notPlainData(code: CopyCode, key: string | undefined, reason: unknown): DiagnosticError {
  const detail = reason instanceof Error ? reason.message : String(reason);
  const where = key === undefined ? "a value" : `field "${key}"`;
  const when =
    code === "AM3203"
      ? "The defaults of Builder.of hold plain data only"
      : "A builder holds plain data only";
  return new DiagnosticError(
    code,
    `${when}, and ${where} cannot be copied (${detail}). Build the data, then pass it to your class.`
  );
}

/** The path of the first SharedArrayBuffer in `value` (or a view over one), which `structuredClone` would share. */
function findShared(value: unknown, path: string, seen: WeakSet<object>): string | undefined {
  if (typeof value !== "object" || value === null || seen.has(value)) return undefined;
  seen.add(value);
  if (typeof SharedArrayBuffer !== "undefined") {
    if (value instanceof SharedArrayBuffer) return path;
    if (ArrayBuffer.isView(value))
      return value.buffer instanceof SharedArrayBuffer ? path : undefined;
  }
  if (value instanceof Map) {
    for (const [key, entry] of value) {
      const found =
        findShared(key, `${path}.key`, seen) ??
        findShared(entry, `${path}.get(${String(key)})`, seen);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (value instanceof Set) {
    for (const entry of value) {
      const found = findShared(entry, `${path}.item`, seen);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  for (const key of Object.keys(value)) {
    const child = (value as Record<string, unknown>)[key];
    const found = findShared(
      child,
      Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`,
      seen
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/** `structuredClone` with the offending field named when a value cannot be copied. */
function copy<V extends object>(source: V, code: CopyCode = "AM3204"): V {
  const seen = new WeakSet<object>();
  for (const key of Object.keys(source)) {
    const shared = findShared((source as Record<string, unknown>)[key], key, seen);
    if (shared !== undefined) {
      throw notPlainData(
        code,
        shared,
        "a SharedArrayBuffer is shared memory, and a copy would still share it"
      );
    }
  }
  try {
    return structuredClone(source);
  } catch (error) {
    for (const [key, value] of Object.entries(source)) {
      try {
        structuredClone(value);
      } catch (cause) {
        throw notPlainData(code, key, cause);
      }
    }
    throw notPlainData(code, undefined, error);
  }
}

/** The state of each builder: the DTO itself. A WeakMap, so the builder has no member for a field to clash with. */
const states = new WeakMap<object, object>();

const stateOf = <T extends object>(builder: BuilderBase<T>): T => states.get(builder) as T;

/** What a derived builder is to hold, and the one instance that took it. */
interface Derivation {
  readonly state: object;
  adopted: object | undefined;
}

/**
 * Tokens are objects made inside `adopt` for one derived builder: only a token in this map is read as a
 * state to take, so a seed cannot pretend to be one, and a constructor that builds another builder cannot
 * hand it the token it was not given.
 */
const derivations = new WeakMap<object, Derivation>();

/**
 * A new builder of the same class that holds `whole`, a complete copy of a state. The class is
 * constructed with a token in place of the seed, and the base constructor takes the state as it is: no
 * default is applied, no supplier runs, a field deleted from the state stays deleted. The instance is
 * made by its own constructor, so a private method of the subclass works on it, and the constructor runs
 * once for each derived builder. A subclass constructor must pass its argument on to `super`.
 */
function adopt<T extends object, B extends BuilderBase<T>>(builder: B, whole: T): B {
  const token = Object.freeze(Object.create(null) as object);
  const derivation: Derivation = { state: whole, adopted: undefined };
  derivations.set(token, derivation);
  const derived = new (builder.constructor as new (seed: object) => B)(token);
  derivations.delete(token);
  if (derivation.adopted !== derived) {
    throw new DiagnosticError(
      "AM3206",
      `${builder.constructor.name}'s constructor did not pass its argument to super(...). ` +
        "with() and edit() make a builder by constructing the class with its new state in place of the " +
        "seed, so a constructor must forward its argument: constructor(seed?) { super(seed); }."
    );
  }
  return derived;
}

function assertRecord(defaults: unknown): void {
  const prototype: unknown =
    typeof defaults === "object" && defaults !== null ? Object.getPrototypeOf(defaults) : undefined;
  if (prototype === Object.prototype || (prototype === null && typeof defaults === "object"))
    return;
  const given = Array.isArray(defaults)
    ? "an array"
    : defaults === null
    ? "null"
    : typeof defaults === "object"
    ? `an instance of ${(defaults as object).constructor?.name ?? "another class"}`
    : `a ${typeof defaults}`;
  throw new DiagnosticError(
    "AM3207",
    `Builder.of builds one object, and its defaults are ${given}. A builder holds one plain object ` +
      "(a record); for a list, make an array of builders or a factory function that returns the list."
  );
}

function assertNoFields(builder: object): void {
  const fields = Object.keys(builder);
  if (fields.length === 0) return;
  throw new DiagnosticError(
    "AM3205",
    `${builder.constructor.name} declares instance field ${fields
      .map((f) => `"${f}"`)
      .join(", ")}. ` +
      "A Builder subclass declares methods only: its state is the DTO, and with() and edit() " +
      "build a new instance from the DTO alone, so a field would be lost."
  );
}

/** The defaults of one `Builder.of` call, in the order they were given. */
interface DefaultsSnapshot {
  readonly keys: readonly string[];
  /** The values that are not functions, copied together, so a reference shared between fields stays shared. */
  readonly values: Readonly<Record<string, unknown>>;
  readonly suppliers: ReadonlyMap<string, () => unknown>;
}

abstract class BuilderBase<T extends object> {
  protected constructor(defaults: DefaultsSnapshot, seed: Partial<T> | undefined) {
    const derivation =
      typeof seed === "object" && seed !== null ? derivations.get(seed) : undefined;
    if (derivation !== undefined && derivation.adopted === undefined) {
      derivation.adopted = this;
      states.set(this, derivation.state);
      return;
    }
    // A name such as __proto__ is a field like any other: the dictionaries have no prototype setter.
    const state = Object.create(null) as Record<string, unknown>;
    for (const key of defaults.keys) {
      if (seed !== undefined && hasOwn(seed, key)) continue;
      const supplier = defaults.suppliers.get(key);
      state[key] = supplier === undefined ? defaults.values[key] : supplier();
    }
    // One copy of the whole state, so references between its fields hold.
    states.set(this, copy({ ...state, ...seed }));
  }

  with(overrides: Partial<T>): this {
    assertNoFields(this);
    // The state is cloned as it is, so a field that refers to the root still refers to the copy, and
    // the overrides are laid over the cloned root.
    const next = copy(stateOf(this));
    const given = copy(overrides as object);
    for (const key of Object.keys(given)) {
      Object.defineProperty(next, key, {
        value: (given as Record<string, unknown>)[key],
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return adopt(this, next);
  }

  edit(change: (draft: BuilderDraft<T>) => void): this {
    assertNoFields(this);
    const draft = copy(stateOf(this));
    void change(draft as BuilderDraft<T>);
    return adopt(this, copy(draft));
  }

  build(): T {
    return copy(stateOf(this));
  }
}

function of<T extends object>(defaults: OfDefaults<T>): BuilderConstructor<T> {
  assertRecord(defaults);
  // A snapshot, so changing the object afterwards cannot change the builder, and a value that cannot
  // be copied is refused here, where it is declared. The values are copied in one call, so a reference
  // that two fields share stays shared.
  const keys = Object.keys(defaults);
  const suppliers = new Map<string, () => unknown>();
  const plain = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const value = (defaults as Record<string, unknown>)[key];
    if (typeof value === "function") suppliers.set(key, value as () => unknown);
    else plain[key] = value;
  }
  const snapshot: DefaultsSnapshot = { keys, values: copy(plain, "AM3203"), suppliers };
  return class extends BuilderBase<T> {
    constructor(seed?: Partial<T>) {
      super(snapshot, seed);
    }
  } as unknown as BuilderConstructor<T>;
}

/**
 * Test data: `Builder.of<T>(defaults)` returns a class. Use it as it is for plain data, or extend it
 * with methods for named variants.
 */
export const Builder = { of };
