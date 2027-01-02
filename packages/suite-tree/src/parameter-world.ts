/**
 * A parameter type's transformer that declares one more parameter than its regexp has capture groups is given the
 * scenario's world there, last, as a step handler is (`@autometa/cucumber-expressions` holds the rule). The others are
 * called as before, with the captured text only.
 *
 * Step arguments are matched before the step starts, and the world a transformer is given is the step's own, so such a
 * conversion is put off: the matcher returns a deferred argument, which the step converts once it is running.
 */
import { transformerArguments, transformerTakesWorld } from "@autometa/cucumber-expressions";
import { isScenarioPendingError } from "@autometa/executor";

import type { ParameterType } from "./types";

export const takesWorld = (type: ParameterType): boolean => transformerTakesWorld(type.transformer, type.regexp);

/** What the transformer threw, with the parameter type's name in front of its message. The error stays the same object. */
const named = (name: string, error: unknown): unknown => {
  // A transformer that skips the scenario has not failed.
  if (isScenarioPendingError(error)) {
    return error;
  }
  const prefix = `parameter type {${name}}: `;
  if (!(error instanceof Error)) {
    return Object.assign(new Error(`${prefix}${String(error)}`), { cause: error });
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

/** Calls the transformer with the captured groups, and with `world` after them when it takes it. */
export const convertParameter = (type: ParameterType, groups: readonly unknown[], world: unknown): unknown => {
  const received = transformerArguments(type.transformer, type.regexp, groups, world);
  try {
    const value = type.transformer(...(received as string[]));
    return isThenable(value)
      ? Promise.resolve(value).catch((error: unknown) => {
          throw named(type.name, error);
        })
      : value;
  } catch (error) {
    throw named(type.name, error);
  }
};
