/**
 * A parameter type's `transformer` takes the captured text and is called when the step is matched. Its `resolve` takes
 * what the transformer returned and the step's world, so it is called once the step is running. Both may be asynchronous,
 * and what either throws says which parameter type it was.
 */
import { isScenarioPendingError } from "@autometa/executor";
import { StepDataCancelledError } from "@autometa/gherkin";

import type { ParameterType } from "./types";

/** What was thrown, with the parameter type's name in front of its message. An `Error` stays the same object. */
const named = (name: string, error: unknown): unknown => {
  // A conversion that skips the scenario, or that was stopped because its step ended, has not failed.
  if (isScenarioPendingError(error) || error instanceof StepDataCancelledError) {
    return error;
  }
  const prefix = `parameter type {${name}}: `;
  if (!(error instanceof Error)) {
    const wrapped: Error & { cause?: unknown } = new Error(`${prefix}${String(error)}`);
    wrapped.cause = error;
    return wrapped;
  }
  const { message, stack } = error;
  if (!message.startsWith(prefix) && Object.isExtensible(error)) {
    error.message = `${prefix}${message}`;
    if (stack !== undefined && message !== "") {
      error.stack = stack.replace(message, () => error.message);
    }
  }
  return error;
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function";

/** Runs a conversion. A promise it returns is marked handled: a step that never gets to await it has failed already. */
const attempt = (name: string, convert: () => unknown): unknown => {
  try {
    const value = convert();
    if (!isThenable(value)) {
      return value;
    }
    const converted = Promise.resolve(value).catch((error: unknown) => {
      throw named(name, error);
    });
    converted.catch(() => undefined);
    return converted;
  } catch (error) {
    throw named(name, error);
  }
};

/** What the transformer makes of the captured groups. */
export const transformParameter = (type: ParameterType, groups: readonly unknown[]): unknown =>
  attempt(type.name, () => type.transformer(...(groups as string[])));

/**
 * What `resolve` makes of the transformer's value, which it waits for first. A type without `resolve` keeps the value.
 * `ended` is read right before `resolve` would be called, so a step that ended while it waited calls none: a late call
 * would run during the teardown, or the next attempt.
 */
export const resolveParameter = (type: ParameterType, value: unknown, world: unknown, ended: () => boolean): unknown =>
  attempt(type.name, () => {
    if (type.resolve === undefined) {
      return value;
    }
    const resolve = (settled: unknown): unknown => {
      if (ended()) {
        throw new StepDataCancelledError();
      }
      return type.resolve?.(settled, world);
    };
    return isThenable(value) ? Promise.resolve(value).then(resolve) : resolve(value);
  });
