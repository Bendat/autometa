/**
 * Autometa loads a project's step files in introspection mode to learn which steps they define
 * (`autometa steps`, the `autometa run` preflight). An import must not call a service, so the HTTP
 * client refuses to send while one is running.
 *
 * `@autometa/project` owns the contract: while it loads, it sets one flag as shared state (D-114,
 * `@autometa/project/introspection`), and an API that needs a running scenario refuses (AM1108) when
 * it sees the flag. This package cannot depend on `@autometa/project`, so it reads the flag the way the
 * contract allows, and throws an error with the same code and message shape as `guardIntrospection`.
 */
import { DiagnosticError, sharedState } from "@autometa/errors";

const introspection = sharedState<IntrospectionState>("@autometa/project/introspection", 1, "@autometa/http");

interface IntrospectionState {
  readonly onGuard: (operation: string, hint: string | undefined, error: Error) => void;
}

/** What is thrown when a request is sent during introspection. It is a `DiagnosticError` with `code` `AM1108`. */
export class IntrospectionRefusal extends DiagnosticError {
  readonly code: "AM1108";
  readonly operation: string;
  readonly hint: string | undefined;

  constructor(operation: string, hint?: string) {
    super(
      "AM1108",
      `${operation} needs a running scenario, and Autometa is only loading the project to learn which steps it defines.` +
        (hint ? ` ${hint}` : " Call it from a hook or a step.")
    );
    this.code = "AM1108";
    this.name = "IntrospectionRefusal";
    this.operation = operation;
    this.hint = hint;
  }
}

/** Throws AM1108 while a project is loading in introspection mode, and does nothing otherwise. */
export const refuseDuringIntrospection = (operation: string, hint?: string): void => {
  const state = introspection.read();
  if (!state) {
    return;
  }
  const error = new IntrospectionRefusal(operation, hint);
  state.onGuard(operation, hint, error);
  throw error;
};
