import { AutomationError } from "@autometa/errors";

/**
 * Codes of the `AM25xx` family, "suite tree". See the error-code reference for each.
 *
 * - `AM2501`: the declaration uses a slot or a function that a later slice of the suite tree implements.
 * - `AM2502`: the declaration is not valid (a name, a slot, a value of the wrong kind).
 * - `AM2503`, `AM2504`: the project collector's (`@autometa/project`): a tree mixed with the builder, a node the config lacks.
 * - `AM2505`: a hook of a kind that runs once per run or per worker is registered, and nothing runs those yet.
 * - `AM2507`: a state slot is read in a scenario before anything set it.
 * - `AM2508`: a state slot is named `has`, which `state.has(...)` uses.
 * - `AM2509`: a node redeclares an inherited state slot as another kind of slot, or with another phrase.
 * - `AM2510`: state is used where there is no scenario to hold it, or from a node that does not see the slot.
 */
export type SuiteTreeErrorCode = "AM2501" | "AM2502" | "AM2505" | "AM2507" | "AM2508" | "AM2509" | "AM2510";

export class SuiteTreeError extends AutomationError {
  readonly code: SuiteTreeErrorCode;

  constructor(code: SuiteTreeErrorCode, message: string) {
    super(`${code}  ${message}`);
    this.name = "SuiteTreeError";
    this.code = code;
  }
}

/** The slice of the suite-tree plan that implements each thing the types already describe. */
const SLICE_OF = {
  fixtures: 3,
  env: 4,
  requires: 4,
  packs: 5,
} as const;

export type NotYet = keyof typeof SLICE_OF;

/**
 * Every slot has its final type from day one, so a declaration can compile and still ask for behaviour
 * that is not built. It stops with this error at the line that asks, never later and never silently.
 */
export function notYet(feature: NotYet, what: string): SuiteTreeError {
  const slice = SLICE_OF[feature];
  return new SuiteTreeError(
    "AM2501",
    `${what} is declared in the types but not implemented yet: it arrives in slice ${slice} of the suite tree. Remove it for now.`
  );
}

export function invalid(message: string): SuiteTreeError {
  return new SuiteTreeError("AM2502", message);
}

/** A `BeforeRun`, `AfterRun`, `BeforeAll` or `AfterAll` hook is registered: they need the fixture scopes of slice 3. */
export function hookScopeNotYet(hook: string, node: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2505",
    `${hook} on "${node}" runs once per ${hook.endsWith("Run") ? "run" : "worker"}, which needs the scoped world that arrives in slice 3 of the suite tree. ` +
      "Remove it for now, or use BeforeFeature/AfterFeature for set-up per feature file."
  );
}

/** A state slot is read in a scenario before anything set it (D-24). `hint` names the steps that assign it, when they could be found. */
export function stateUnset(slot: string, node: string, phrase: string | undefined, hint: string): SuiteTreeError {
  const named = phrase === undefined ? `"${slot}"` : `"${slot}" ("${phrase}")`;
  return new SuiteTreeError(
    "AM2507",
    `State slot ${named} of "${node}" was read before anything set it in this scenario.${hint} ` +
      `If it is legitimately absent, check state.has("${slot}") first.`
  );
}

/** A state slot is named `has`. */
export function stateNameReserved(node: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2508",
    `state: "has" is reserved on "${node}": state.has(name) uses it to ask whether a slot was set. Pick another name for the slot.`
  );
}

/** A node redeclares an inherited slot as another kind, or as a response with another phrase. */
export function stateConflict(slot: string, node: string, owner: string, was: string, now: string): SuiteTreeError {
  return new SuiteTreeError(
    "AM2509",
    `state: "${slot}" on "${node}" is inherited from "${owner}" as ${was}, and redeclared as ${now}. ` +
      "A slot may be redeclared only as the same kind of slot (and, for a response, with the same phrase). Use the inherited slot, or pick another name."
  );
}

/** State was reached where no scenario holds it. */
export function stateUnavailable(message: string): SuiteTreeError {
  return new SuiteTreeError("AM2510", message);
}
