// A run fixture's value on the channel between the command's process and a worker (D-155 item 9). The value is data by
// then (AM2535 is raised before it is sent), and Node's own serializer keeps all of it: `Date`, `bigint`, `undefined`,
// bytes, holes, `NaN`. Both ends are the same Node binary (a worker is a fork), so its format is read as it is written.
import { deserialize, serialize } from "node:v8";

/** A value over this many bytes once encoded is warned about (AM2540): it is copied into every worker. */
export const LARGE_RUN_VALUE_BYTES = 8 * 1024 * 1024;

/** The code of a run fixture's value that is large. */
export const AM2540 = "AM2540";

export interface EncodedRunValue {
  /** The value, as the channel carries it: the channel is JSON. */
  readonly data: string;
  /** How large the value is, encoded. */
  readonly bytes: number;
}

/**
 * The objects of a value that have no prototype. The serializer gives each `Object.prototype`, but keeps references within one
 * message, so they travel beside the value as a list and lose it again on arrival.
 */
const withoutPrototype = (value: unknown): object[] => {
  const found: object[] = [];
  const seen = new Set<object>();
  const walk = (member: unknown): void => {
    if (member === null || typeof member !== "object" || member instanceof Date || member instanceof Uint8Array || seen.has(member)) {
      return;
    }
    seen.add(member);
    if (Object.getPrototypeOf(member) === null) {
      found.push(member);
    }
    Object.values(member).forEach(walk);
  };
  walk(value);
  return found;
};

export const encodeRunValue = (value: unknown): EncodedRunValue => {
  const serialized = serialize([value, withoutPrototype(value)]);
  return { data: serialized.toString("base64"), bytes: serialized.byteLength };
};

/**
 * Gives every `Uint8Array` of a decoded value a buffer of its own. The serializer leaves each as a view into the whole
 * message, so `bytes.buffer` would be the rest of it, and more than the value.
 */
const ownBytes = (value: unknown, done: Map<object, unknown>): unknown => {
  if (value === null || typeof value !== "object" || value instanceof Date) {
    return value;
  }
  const known = done.get(value);
  if (known !== undefined) {
    return known;
  }
  if (value instanceof Uint8Array) {
    // The view's own elements, copied: `slice` would keep a `Buffer` a `Buffer`, and this is bytes.
    const copy = Uint8Array.from(value as ArrayLike<number>);
    done.set(value, copy);
    return copy;
  }
  done.set(value, value);
  for (const key of Object.keys(value)) {
    const member = (value as Record<string, unknown>)[key];
    const owned = ownBytes(member, done);
    if (owned !== member) {
      // A plain assignment to `__proto__` would set the prototype instead of the member.
      Object.defineProperty(value, key, { value: owned, enumerable: true, configurable: true, writable: true });
    }
  }
  return value;
};

export const decodeRunValue = (data: string): unknown => {
  // A `Uint8Array` over the same bytes: `deserialize` is typed for one, and not for a `Buffer` of a newer `lib`.
  const [value, bare] = deserialize(new Uint8Array(Buffer.from(data, "base64"))) as [unknown, object[]];
  for (const object of bare) {
    Object.setPrototypeOf(object, null);
  }
  return ownBytes(value, new Map());
};
