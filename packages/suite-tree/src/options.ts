import { InvalidDurationError, parseDurationString } from "@autometa/executor";

import { invalid } from "./errors";
import { refuseUnknownKeys } from "./unknown-keys";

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

/** The options of a step, on a node and in a step pack. `tags` is not one (D-98): the callers refuse it first, with its own text. */
export const STEP_OPTION_KEYS = ["timeout", "table", "transpose", "docString", "perf"] as const;

/** What a step's `perf` option may say: the step is a load's set-up (D-201). Every other step is timed. */
export const STEP_PERF_MODES = ["setup"] as const;

/** A step's `perf` option: `"setup"`, or absent. */
export function checkStepPerf(where: string, perf: unknown): void {
  if (perf === undefined || (STEP_PERF_MODES as readonly unknown[]).includes(perf)) {
    return;
  }
  throw invalid(`${where}: perf takes "setup" (a step a load runs but does not time), not ${typeof perf === "string" ? `"${perf}"` : typeof perf}.`);
}

/** The options of a hook, of every kind. */
export const HOOK_OPTION_KEYS = ["name", "tags", "order", "timeout"] as const;

/** A hook's `tags`: a tag expression in a string. An empty string is allowed (the executor reads it as none). */
export function checkHookTags(where: string, tags: unknown): void {
  if (tags !== undefined && typeof tags !== "string") {
    throw invalid(`${where}: tags must be a tag expression in a string, such as "@slow and not @wip", not ${typeof tags}.`);
  }
}

/** A hook's `order`: a finite number. */
export function checkHookOrder(where: string, order: unknown): void {
  if (order !== undefined && (typeof order !== "number" || !Number.isFinite(order))) {
    throw invalid(`${where}: order must be a number, not ${typeof order === "number" ? String(order) : typeof order}.`);
  }
}

/**
 * A step's options: no key the step does not have (the callers refuse `tags` before, with its own text), then `timeout`.
 * What `table`, `transpose` and `docString` say is checked with the step's data (`checkStepData`).
 */
export function checkStepOptions(where: string, options: Readonly<Record<string, unknown>>): void {
  refuseUnknownKeys(where, "option", options, STEP_OPTION_KEYS, { name: "a step's text is its name", order: "a hook's option" });
  checkTimeout(where, options["timeout"]);
  checkStepPerf(where, options["perf"]);
}

/** A hook's options: no key a hook does not have, then `name`, `tags`, `order` and `timeout`. */
export function checkHookOptions(where: string, options: Readonly<Record<string, unknown>>): void {
  refuseUnknownKeys(where, "option", options, HOOK_OPTION_KEYS, {
    table: "a step's option",
    docString: "a step's option",
    transpose: "a step's option",
    description: "a hook is named with name",
  });
  checkHookName(where, options["name"]);
  checkHookTags(where, options["tags"]);
  checkHookOrder(where, options["order"]);
  checkTimeout(where, options["timeout"]);
}

/** A validated `timeout` in milliseconds. */
export function timeoutMilliseconds(timeout: number | string): number {
  return typeof timeout === "number" ? timeout : parseDurationString(timeout);
}
