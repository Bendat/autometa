import { joinList, nearestKey } from "@autometa/suite-tree/internal";
import { httpStepsError } from "./errors";

/**
 * The keys a declaration or an options object takes, and the refusal of any other key (K1, D-104). An unknown key was once
 * ignored: `suceeds: 201` ran the action with the default status. It is refused where it is written, as AM4501, with the
 * nearest known key and the keys the object takes. The wording is the tree's (`nearestKey`, `joinList`), so a typo gets
 * the same suggestion in a step's options and in a mapping.
 */

/** The object a refusal is about: its name in the message, where it sits, the keys it takes and what a key that belongs elsewhere says. */
export interface KeySet {
  /** The object as the message names it: `'I place an order'`, `defineHttpSteps("orders")`, `orders.with(...)`. */
  readonly label: string;
  /** What the object is, after `in`: `an action`, `the config`. */
  readonly where: string;
  /** The same thing as the subject of the list of keys: `An action takes`, `The config takes`. */
  readonly takes: string;
  /** The keys the object takes. */
  readonly known: readonly string[];
  /** A sentence for a key that is not a typo of a known key but belongs to another target: `"path" belongs to a request, not to a call.` */
  readonly hints?: Readonly<Record<string, string>>;
  /** Where the object was written, when the mapping's location is known. */
  readonly location?: string;
}

/** Throws AM4501 for each own key of `given` that `set.known` does not hold, all in one message, in the order written. */
export function refuseUnknownKeys(given: object, set: KeySet): void {
  const unknown = Object.keys(given).filter((key) => !set.known.includes(key));
  if (unknown.length === 0) {
    return;
  }
  const plural = unknown.length > 1;
  const notes = unknown
    .map((key) => {
      const near = nearestKey(key, set.known);
      if (near !== undefined) {
        return plural ? ` Did you mean "${near}" for "${key}"?` : ` Did you mean "${near}"?`;
      }
      const hint = set.hints !== undefined && Object.prototype.hasOwnProperty.call(set.hints, key) ? set.hints[key] : undefined;
      return hint !== undefined ? ` ${hint}` : "";
    })
    .join("");
  const names = joinList(unknown.map((key) => `"${key}"`));
  throw httpStepsError(
    "AM4501",
    `${set.label}: unknown key${plural ? "s" : ""} ${names} in ${set.where}.${notes} ${set.takes}: ${joinList(set.known)}.`,
    set.location !== undefined ? { location: set.location } : undefined
  );
}

/** The keys of `defineHttpSteps(name, config)`. */
export const CONFIG_KEYS: readonly string[] = [
  "responses",
  "fields",
  "schemas",
  "spec",
  "specs",
  "clients",
  "parameterTypes",
  "actions",
  "checks",
  "functions",
  "envelope",
];

/** The keys of `defineHttpSteps(node, name, config)`. */
export const ANCHORED_CONFIG_KEYS: readonly string[] = [...CONFIG_KEYS, "http"];

/** The keys of an action that makes a request, by `request` or by `operation`. */
export const REQUEST_ACTION_KEYS: readonly string[] = [
  "args",
  "keyword",
  "request",
  "operation",
  "path",
  "query",
  "headers",
  "withoutHeaders",
  "body",
  "envelope",
  "message",
  "attributes",
  "table",
  "returns",
  "succeeds",
  "fails",
  "mustSucceed",
  "storeAs",
];

/** The keys of an action whose `call` is its own code: no request is made, so the keys of a request are refused beside it. */
export const CALL_ACTION_KEYS: readonly string[] = ["args", "keyword", "call", "table", "succeeds", "fails", "mustSucceed", "storeAs"];

/** Why each key of a request is refused beside `call`, and what the key is for. */
export const CALL_ACTION_HINTS: Readonly<Record<string, string>> = {
  request: `"request" cannot go with "call".`,
  operation: `"operation" cannot go with "call".`,
  path: `"path" belongs to a request, not to a call.`,
  query: `"query" belongs to a request, not to a call.`,
  headers: `"headers" belongs to a request, not to a call.`,
  withoutHeaders: `"withoutHeaders" belongs to a request, not to a call.`,
  body: `"body" belongs to a request, not to a call.`,
  envelope: `"envelope" belongs to a request, not to a call.`,
  message: `"message" belongs to a request, not to a call.`,
  attributes: `"attributes" belongs to a request, not to a call.`,
  returns: `"returns" belongs to a request, not to a call.`,
};

/** The keys of a check. */
export const CHECK_KEYS: readonly string[] = ["args", "response", "status", "message", "matches", "contains", "header", "table", "check"];

/** The keys of a check's `message`, when it is not `true`. */
export const CHECK_MESSAGE_KEYS: readonly string[] = ["at"];

/** The keys of a step's `table` configuration. */
export const TABLE_KEYS: readonly string[] = ["fills", "shape", "types"];

/** The keys of `pack.with(...)` on a pack made by `defineHttpSteps`. */
export const DEFINED_WITH_KEYS: readonly string[] = ["http", "space", "clients", "specs", "name"];

/** The keys of `httpSteps.with(...)` (tier 1). */
export const TECHNICAL_WITH_KEYS: readonly string[] = ["name", "http", "space", "payloadDir", "schemas", "fields", "responsePhrase", "functions", "envelope"];
