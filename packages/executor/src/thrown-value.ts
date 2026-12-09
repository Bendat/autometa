import { isGherkinStepError } from "@autometa/errors";

/**
 * The value a step threw, kept next to the wrapper the runner builds for the report. The wrapper's own `cause` is the
 * normalised Error (a thrown string becomes `new Error(string)`), so it cannot tell `null` or `undefined` from "nothing
 * recorded", and it has lost the structure of a thrown object.
 */
const thrownValues = new WeakMap<object, unknown>();

export function recordThrownValue(wrapper: object, thrown: unknown): void {
  thrownValues.set(wrapper, thrown);
}

/** What was recorded for the wrapper the runner made of a step's error, if `error` is one. */
export function recordedThrownValue(error: unknown): { readonly value: unknown } | undefined {
  return typeof error === "object" && error !== null && thrownValues.has(error)
    ? { value: thrownValues.get(error) }
    : undefined;
}

/**
 * What was thrown before the runner wrapped it for the report. A failure that is not wrapped (a Before hook's, a
 * timeout of the whole scenario) is itself.
 */
export function thrownValueOf(error: unknown): unknown {
  const recorded = recordedThrownValue(error);
  if (recorded !== undefined) {
    return recorded.value;
  }
  return isGherkinStepError(error) && error.cause !== undefined ? error.cause : error;
}
