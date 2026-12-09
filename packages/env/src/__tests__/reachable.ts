/**
 * Every string a reporter could reach from `value`, whatever the field is called: own fields (hidden and symbol-keyed
 * ones too), the getters it would call (own, and `message`, `stack` and `cause` of the prototype chain), collections and
 * bytes. It knows nothing about the redactor, so a field the redactor skips still fails the test. A getter that throws
 * is a field nobody can read.
 */
export const reachable = (value: unknown, seen = new Set<unknown>(), found: string[] = []): string[] => {
  if (typeof value === "string") {
    found.push(value);
    return found;
  }
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return found;
  }
  seen.add(value);
  const read = (key: string | symbol): void => {
    try {
      reachable((value as Record<string | symbol, unknown>)[key], seen, found);
    } catch {
      // Nobody can read what throws.
    }
  };
  if (value instanceof Error) {
    for (const key of ["message", "stack", "cause", "reason", "label", "actual", "expected", "detail"]) read(key);
  }
  if (ArrayBuffer.isView(value)) {
    found.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("latin1"));
    return found;
  }
  if (value instanceof Map) {
    for (const [key, inner] of value) {
      reachable(key, seen, found);
      reachable(inner, seen, found);
    }
  }
  if (value instanceof Set) {
    for (const inner of value) reachable(inner, seen, found);
  }
  for (const key of Reflect.ownKeys(value)) read(key);
  return found;
};

/** The strings reachable from `value` that hold `secret`. */
export const leaksOf = (value: unknown, secret: string): string[] => reachable(value).filter((text) => text.includes(secret));
