import { AM3704, UIError } from "./errors";
import type { Participant } from "./participants";

declare const ACTION: unique symbol;

/**
 * Something a user does, with a name for the report: written with `act`. A role's saved sign-in is one
 * (`signIn: act("sign in", ...)`).
 */
export interface Action {
  readonly [ACTION]: true;
  /** What the report shows for it: never its arguments. */
  readonly name: string;
}

/** What an action holds, where it is run. */
export interface ActionData {
  readonly name: string;
  readonly run: (participant: Participant) => unknown;
}

// `Symbol.for`, so that an action made by one copy of this package runs in another (ESM and CommonJS).
const DATA = Symbol.for("@autometa/playwright/action");

export const readAction = (value: unknown): ActionData | undefined =>
  typeof value === "object" && value !== null ? (value as { readonly [DATA]?: ActionData })[DATA] : undefined;

/**
 * An action with a name, and what the participant does: `run` is given the participant, with their page, their
 * context and `on`. The name is what the report shows, so it never holds the action's arguments.
 *
 * @example
 * const signInAs = (email: string, password: string) =>
 *   act("sign in", async (me) => {
 *     await me.page.goto(SignInPage.path);
 *     const form = me.on(SignInPage).form;
 *     await form.email.fill(email);
 *     await form.password.fill(password);
 *     await form.submit.click();
 *   });
 */
export function act(name: string, run: (participant: Participant) => unknown): Action {
  if (typeof name !== "string" || name.trim() === "") {
    throw new UIError(AM3704, "act(name, run) needs a name: what the report shows for the action.");
  }
  if (typeof run !== "function") {
    throw new UIError(AM3704, `act("${name}", run) needs a function: what the participant does.`);
  }
  const action = { name };
  Object.defineProperty(action, DATA, { value: Object.freeze({ name, run }) });
  return Object.freeze(action) as unknown as Action;
}
