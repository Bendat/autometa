import { AutomationError } from "@autometa/errors";

/**
 * Codes of the `AM25xx` family, "suite tree". See the error-code reference for each.
 *
 * - `AM2501`: the declaration uses a slot or a function that a later slice of the suite tree implements.
 * - `AM2502`: the declaration is not valid (a name, a slot, a value of the wrong kind).
 * - `AM2503`, `AM2504`: the project collector's (`@autometa/project`): a tree mixed with the builder, a node the config lacks.
 * - `AM2505`: a hook of a kind that runs once per run or per worker is registered, and nothing runs those yet.
 */
export type SuiteTreeErrorCode = "AM2501" | "AM2502" | "AM2505";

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
  state: 2,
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
