// How long a participant waits, kept where the matchers can find it from an element: on the participant, and the
// participant on their browser context, which every page and locator of theirs leads to.
import type { BrowserContext } from "@playwright/test";

import type { Duration } from "@autometa/assertions";

import type { Participant } from "./participants";

// `Symbol.for`, so that a participant made by one copy of this package is read by another (ESM and CommonJS).
export const PATIENCE = Symbol.for("@autometa/playwright/patience");
const PARTICIPANT = Symbol.for("@autometa/playwright/participant");

/**
 * How long a participant waits when an expectation says nothing: their role's `patience`, then the fixture's. The
 * locator matchers put it before the config's and Playwright's `expect.timeout`.
 */
export const patienceOf = (participant: Participant): Duration | undefined =>
  (participant as { readonly [PATIENCE]?: Duration })[PATIENCE];

/** Says whose browser a context is. Playwright's own context is the default participant's, scenario by scenario. */
export const takeContext = (context: BrowserContext, participant: Participant): void => {
  Object.defineProperty(context, PARTICIPANT, { configurable: true, value: participant });
};

/** The patience of whoever's browser a context is; nothing where it is nobody's. */
export const patienceIn = (context: BrowserContext | undefined): Duration | undefined => {
  const participant = (context as { readonly [PARTICIPANT]?: Participant } | undefined)?.[PARTICIPANT];
  return participant === undefined ? undefined : patienceOf(participant);
};
