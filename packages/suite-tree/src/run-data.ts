// What a run fixture's value is (D-155): data. Checked once, when the factory resolves, before anyone reads the value; then
// frozen, so every reader sees the same value and a write is a TypeError at the line that wrote. With workers the value is
// copied to each one, so whatever that copy would drop or change is not data either, with one worker too.

import { types } from "node:util";

const PRIMITIVES: ReadonlySet<string> = new Set(["string", "number", "boolean", "bigint", "undefined"]);

/** "a" or "an", by the first letter of the class name. */
const article = (name: string): string => (/^[aeiou]/i.test(name) ? "an" : "a");

/**
 * The first member of `value`, in key order, that is not data, as `path is what`: a function, a symbol, a getter or setter, an
 * object that contains itself, a `Proxy`, or an instance of a class (any prototype but `Object.prototype`: a client, a
 * connection, a `Map`, a `Set`, a promise, an `Error`; an object with no prototype is data). Also what a copy would not keep: a
 * non-enumerable property, and see `firstNonDataInBuiltIn`. `Date` and `Uint8Array` are data. `structuredClone` is not this check: it
 * copies a class instance without its methods and says nothing.
 */
export function firstNonData(
  value: unknown,
  path: string,
  above: Set<object> = new Set(),
  checked: WeakSet<object> = new WeakSet()
): string | undefined {
  if (value === null || PRIMITIVES.has(typeof value)) {
    return undefined;
  }
  if (typeof value === "function") {
    return `${path} is a function`;
  }
  if (typeof value === "symbol") {
    return `${path} is a symbol`;
  }
  const object = value as object;
  // Before anything reads the object, so no trap of the proxy runs.
  if (types.isProxy(object)) {
    return `${path} is a Proxy`;
  }
  if (above.has(object)) {
    return `${path} refers back to an object above it`;
  }
  // Checked already, elsewhere in the value: an object shared many times is walked once.
  if (checked.has(object)) {
    return undefined;
  }
  above.add(object);
  try {
    const found = firstNonDataIn(object, path, above, checked);
    if (found === undefined) {
      checked.add(object);
    }
    return found;
  } finally {
    // Only the objects above this one count: the same object twice, side by side, is not a cycle.
    above.delete(object);
  }
}

/**
 * A `Date` or bytes exactly as built in: no subclass, no property of its own but a byte's index, and nothing a copy would
 * change. A copy of bytes is extensible, over a fixed, unshared buffer of just their own length. A `Date` may be in any state:
 * `freezeData` freezes each one, the original and the copy alike.
 */
function firstNonDataInBuiltIn(object: Date | Uint8Array, path: string): string | undefined {
  const kind = object instanceof Date ? "Date" : "Uint8Array";
  const prototype = Object.getPrototypeOf(object) as { constructor?: { name?: unknown } } | null;
  if (prototype !== (object instanceof Date ? Date.prototype : Uint8Array.prototype)) {
    const name = typeof prototype?.constructor?.name === "string" && prototype.constructor.name !== "" ? prototype.constructor.name : kind;
    return `${path} is ${article(name)} ${name} (a class instance)`;
  }
  for (const key of Reflect.ownKeys(object)) {
    if (typeof key === "symbol") {
      return `${path} has a symbol key`;
    }
    if (object instanceof Uint8Array && isIndex(key, object.length)) {
      continue;
    }
    return object instanceof Date ? `${path}.${key} is a property of a Date` : `${path}.${key} is a property of a Uint8Array that is not an element`;
  }
  if (object instanceof Uint8Array) {
    if (!Object.isExtensible(object)) {
      return `${path} is a Uint8Array that is not extensible`;
    }
    const buffer = object.buffer as ArrayBufferLike & { readonly resizable?: boolean };
    if (types.isSharedArrayBuffer(buffer)) {
      return `${path} is a view of shared memory`;
    }
    if (buffer.resizable === true) {
      return `${path} is a view of a resizable buffer`;
    }
    if (object.byteLength !== buffer.byteLength) {
      return `${path} is a view of part of a larger buffer`;
    }
  }
  return undefined;
}

/** The first member of `object` that is not data; `object` is on the path above already. */
function firstNonDataIn(object: object, path: string, above: Set<object>, checked: WeakSet<object>): string | undefined {
  if (object instanceof Date || object instanceof Uint8Array) {
    return firstNonDataInBuiltIn(object, path);
  }
  if (Array.isArray(object) && Object.getPrototypeOf(object) === Array.prototype) {
    return firstNonDataInArray(object, path, above, checked);
  }
  const prototype = Object.getPrototypeOf(object) as { constructor?: { name?: unknown } } | null;
  if (prototype !== null && prototype !== Object.prototype) {
    const name = typeof prototype.constructor?.name === "string" && prototype.constructor.name !== "" ? prototype.constructor.name : undefined;
    return name === undefined ? `${path} is an object with a prototype of its own (a class instance)` : `${path} is ${article(name)} ${name} (a class instance)`;
  }
  for (const key of Reflect.ownKeys(object)) {
    if (typeof key === "symbol") {
      return `${path} has a symbol key`;
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, key) as PropertyDescriptor;
    if (descriptor.get !== undefined || descriptor.set !== undefined) {
      return `${path}.${key} is a getter or setter`;
    }
    if (!descriptor.enumerable) {
      return `${path}.${key} is a non-enumerable property`;
    }
    const found = firstNonData(descriptor.value, `${path}.${key}`, above, checked);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** An element's key: a canonical array index below the length. */
const isIndex = (key: string, length: number): boolean => /^(0|[1-9]\d*)$/.test(key) && Number(key) < length;

/**
 * An array's own properties, read from their descriptors so no getter runs: each element must be a data property holding data,
 * and the array may have no property but its elements and `length`.
 */
function firstNonDataInArray(array: unknown[], path: string, above: Set<object>, checked: WeakSet<object>): string | undefined {
  for (const key of Reflect.ownKeys(array)) {
    if (typeof key === "symbol") {
      return `${path} has a symbol key`;
    }
    if (key === "length") {
      continue;
    }
    if (!isIndex(key, array.length)) {
      return `${path}.${key} is a property of an array that is not an element`;
    }
    const descriptor = Object.getOwnPropertyDescriptor(array, key) as PropertyDescriptor;
    if (descriptor.get !== undefined || descriptor.set !== undefined) {
      return `${path}[${key}] is a getter or setter`;
    }
    if (!descriptor.enumerable) {
      return `${path}[${key}] is a non-enumerable property`;
    }
    const found = firstNonData(descriptor.value, `${path}[${key}]`, above, checked);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/**
 * Freezes `value` and everything it holds that can be frozen. A non-empty `Uint8Array` cannot be (a typed array's elements are
 * not properties), and a frozen `Date` still takes `setTime` (its time is in a slot): such a change is local to the process that
 * made it, which the reference says once. Run after `firstNonData`, so the value is a tree of data.
 */
export function freezeData<T>(value: T, done: WeakSet<object> = new WeakSet()): T {
  if (value === null || typeof value !== "object" || value instanceof Uint8Array || done.has(value)) {
    return value;
  }
  done.add(value);
  for (const key of Reflect.ownKeys(value)) {
    freezeData((value as Record<PropertyKey, unknown>)[key], done);
  }
  return Object.freeze(value);
}
