import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { redact as redactSecrets } from "@autometa/env";
import type { TestEvent } from "@autometa/events";
import { isFrameworkStackFile } from "@autometa/errors/node";

import { createScenarioViewsWithBodies } from "../../internal.js";
import { createScenarioViews } from "../reducer.js";
import type { ScenarioView, ViewLocation } from "../types.js";
import { Script, picklesOf } from "../../__tests__/script.js";

const here = dirname(fileURLToPath(import.meta.url));

/** The repository root: the capture's files are the real examples and packages, so the frame rule reads real manifests. */
export const REPO = resolve(here, "../../../../..");
/** The project the capture was taken in: a private `@autometa/*` package, so a project. */
export const CAFE = join(REPO, "examples", "suite-tree-cafe");
export const STEPS_FILE = join(CAFE, "src", "groups", "api", "orders", "orders.steps.ts");
const ENSURE_FILE = join(REPO, "packages", "assertions", "src", "ensure.ts");
const EQUALITY_FILE = join(REPO, "packages", "assertions", "src", "matchers", "equality.ts");

export const FEATURE_URI = "src/groups/api/orders/orders.feature";

/** The feature of the lead's capture: the third of six steps fails. Its steps are on lines 4 to 9. */
export const ORDERS_FEATURE = `Feature: Orders share what a scenario created

  Scenario: Steps share the order an earlier step placed
    Given the customer is Maya
    When the customer orders 2 latte
    Then the order was accepted
    And the order total is 8
    And the bill is 8
    And the customer is still "Maya"
`;

/**
 * What `ensure(201).toBe(200)` throws: the message `@autometa/assertions` pins in its own `messages.test.ts` (slice F2, on main).
 * It is written out here because messages does not depend on the assertion library.
 */
export const ENSURE_MESSAGE = [
  "ensure(received).toBe(expected)",
  "Expected values to be strictly equal",
  "",
  "Expected: 200",
  "Received: 201",
].join("\n");

/** An `EnsureError` thrown from line 43 of the step file, through four frames of the assertion library. */
export function ensureError(): Error {
  const error = new Error(ENSURE_MESSAGE);
  error.name = "EnsureError";
  error.stack = [
    `EnsureError: ${ENSURE_MESSAGE}`,
    `    at _EnsureChainImpl.fail (${ENSURE_FILE}:1713:1)`,
    `    at Object.fail (${ENSURE_FILE}:1673:5)`,
    `    at assertToBe (${EQUALITY_FILE}:33:9)`,
    `    at _EnsureChainImpl.toBe (${ENSURE_FILE}:1229:3)`,
    `    at Object.handler (${STEPS_FILE}:43:31)`,
  ].join("\n");
  return error;
}

export interface Captured {
  readonly views: ScenarioView[];
  readonly events: TestEvent[];
}

/** Runs recorded events through a listener, the way the dispatcher would, and returns what it produced. */
export async function reduce(
  events: readonly TestEvent[],
  options: {
    readonly root?: string;
    readonly definitions?: (id: string) => ViewLocation | undefined;
    readonly redact?: (text: string) => string;
    readonly isFrameworkFile?: (file: string) => boolean;
    /** Built as a load builds an example: with each text attachment's body. */
    readonly withBodies?: boolean;
  } = {}
): Promise<ScenarioView[]> {
  const views: ScenarioView[] = [];
  const listener = (options.withBodies ? createScenarioViewsWithBodies : createScenarioViews)({
    onScenario: (view) => {
      views.push(view);
    },
    root: options.root ?? CAFE,
    isFrameworkFile: options.isFrameworkFile ?? ((file) => isFrameworkStackFile(file)),
    redact: options.redact ?? redactSecrets,
    ...(options.definitions ? { definitions: options.definitions } : {}),
  });
  for (const [sequence, event] of events.entries()) {
    await listener.onEvent?.({
      sequence,
      event,
      resolve: () => {
        throw new Error("not used");
      },
      tags: [],
      currentScope: "scenario",
    });
  }
  return views;
}

/** The capture's scenario: three steps that run, the third failing, a log entry on it, three steps that do not. */
export function captureEvents(): TestEvent[] {
  const [pickle] = picklesOf(FEATURE_URI, ORDERS_FEATURE);
  if (!pickle) {
    throw new Error("The capture's feature has no scenario");
  }
  const error = ensureError();
  const script = new Script(pickle);
  script
    .featureStarted()
    .scenarioStarted()
    .step(0, { durationMs: 20, definitionId: "def-given" })
    .step(1, { durationMs: 20, definitionId: "def-when" })
    .step(2, { status: "failed", durationMs: 4, error, definitionId: "def-then" }, () => {
      script.attach("placed order 201", "text/x.cucumber.log+plain", { step: 2 });
    })
    .skipped(3)
    .skipped(4)
    .skipped(5)
    .scenarioCompleted({
      status: "failed",
      durationMs: 48,
      error,
      outcome: { status: "failed", attempts: 1 },
    })
    .featureCompleted();
  return script.events;
}

export async function captureView(): Promise<ScenarioView> {
  const [view] = await reduce(captureEvents(), {
    definitions: (id) =>
      id === "def-then" ? { file: STEPS_FILE, line: 41, column: 1 } : undefined,
  });
  if (!view) {
    throw new Error("The capture produced no view");
  }
  return view;
}
