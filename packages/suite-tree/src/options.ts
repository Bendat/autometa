import { InvalidDurationError, parseDurationString } from "@autometa/executor";

import { invalid } from "./errors";

/**
 * The options of a step and of a hook, read once when they are registered (D-100 6.2, 6.3, 6.5). The executor reads a
 * duration string when the step or hook runs; a value it could not use is refused here, where the author wrote it.
 */

/**
 * A `timeout` option: milliseconds, or a duration string (`'500ms'`, `'30s'`, `'2m'`, `'1h'`), and above zero. `where`
 * says whose it is (`Given("a slow cup") on "shop"`). The `{ duration, unit }` form of the builder is not a form here.
 */
export function checkTimeout(where: string, timeout: unknown): void {
  if (timeout === undefined) {
    return;
  }
  if (typeof timeout === "number") {
    if (!Number.isFinite(timeout) || timeout <= 0) {
      throw invalid(`${where}: timeout must be above zero (milliseconds, or a string such as '30s'), not ${String(timeout)}.`);
    }
    return;
  }
  if (typeof timeout === "string") {
    let milliseconds: number;
    try {
      milliseconds = parseDurationString(timeout);
    } catch (error) {
      if (error instanceof InvalidDurationError) {
        throw invalid(`${where}: timeout "${timeout}" is not a duration. Write milliseconds (5000) or a string such as '500ms', '30s', '2m' or '1h'.`);
      }
      throw error;
    }
    if (milliseconds <= 0) {
      throw invalid(`${where}: timeout "${timeout}" must be above zero.`);
    }
    return;
  }
  if (typeof timeout === "object" && timeout !== null) {
    throw invalid(`${where}: timeout takes milliseconds or a string, not an object like { duration, unit }. Write '5s' or 5000.`);
  }
  throw invalid(`${where}: timeout must be milliseconds (5000) or a string such as '5s', not ${typeof timeout}.`);
}

/** A hook's `name` option: a string with something in it. */
export function checkHookName(where: string, name: unknown): void {
  if (name === undefined) {
    return;
  }
  if (typeof name !== "string" || name.trim() === "") {
    throw invalid(`${where}: name must be a non-empty string.`);
  }
}

/** A step's options: `timeout` is checked here; `tags` is refused by the caller (AM2502 with its own text). */
export function checkStepOptions(where: string, options: Readonly<Record<string, unknown>>): void {
  checkTimeout(where, options["timeout"]);
}

/** A hook's options: `name` and `timeout`. */
export function checkHookOptions(where: string, options: Readonly<Record<string, unknown>>): void {
  checkHookName(where, options["name"]);
  checkTimeout(where, options["timeout"]);
}

/** A validated `timeout` in milliseconds. */
export function timeoutMilliseconds(timeout: number | string): number {
  return typeof timeout === "number" ? timeout : parseDurationString(timeout);
}
