/**
 * Layer 1 of introspection mode (project-model 5.2): Autometa's own guard.
 *
 * While a project loads in introspection mode, the load sets one flag, as shared state (D-114). An
 * Autometa API that needs a running scenario (an env read, a fixture build, a hook run, a client that
 * connects) calls {@link guardIntrospection} first. The flag is not in a module, so every copy of this
 * package in the process agrees, and a package that cannot depend on `@autometa/project` can read it too:
 *
 * ```ts
 * import { sharedState } from "@autometa/errors";
 *
 * const state = sharedState<unknown>("@autometa/project/introspection", 1, "@autometa/my-package").read();
 * ```
 *
 * This file imports only the error base, so the runtime entry can export the guard without the detectors.
 */

import { DiagnosticError, sharedState, type SharedState } from "@autometa/errors";

/** The shared state that holds the flag. The loader sets it for the length of a load and clears it after. */
// Annotated, so the declaration names the type from `@autometa/errors` rather than a path into its source.
export const introspectionState: SharedState<IntrospectionState> = sharedState<IntrospectionState>("@autometa/project/introspection", 1, "@autometa/project");

/** What the loader keeps in {@link introspectionState} while it loads. */
export interface IntrospectionState {
  /** The guard's violations are recorded here, with the file being imported, before the guard throws. */
  readonly onGuard: (operation: string, hint: string | undefined, error: IntrospectionGuardError) => void;
}

/** What {@link guardIntrospection} throws. It carries `code: "AM1108"`; match on that, not on `instanceof`. */
export class IntrospectionGuardError extends DiagnosticError {
  readonly code = "AM1108";
  readonly operation: string;
  readonly hint: string | undefined;

  constructor(operation: string, hint?: string) {
    super(
      "AM1108",
      `${operation} needs a running scenario, and Autometa is only loading the project to learn which steps it defines.` +
        (hint ? ` ${hint}` : " Call it from a hook or a step.")
    );
    this.name = "IntrospectionGuardError";
    this.operation = operation;
    this.hint = hint;
  }
}

const stateOf = (): IntrospectionState | undefined => introspectionState.read();

/** True while a project is loading in introspection mode, in this process. */
export const isIntrospecting = (): boolean => stateOf() !== undefined;

/**
 * Throws AM1108 when called during an introspection load, and does nothing otherwise. Call it first
 * in any API that must not run while Autometa only loads the project.
 *
 * @param operation what was about to happen, for the message: `"Reading env"`, `"Building the http fixture"`.
 * @param hint what to do instead; the default says to move the call into a hook or a step.
 */
export const guardIntrospection = (operation: string, hint?: string): void => {
  const state = stateOf();
  if (!state) {
    return;
  }
  const error = new IntrospectionGuardError(operation, hint);
  state.onGuard(operation, hint, error);
  throw error;
};
