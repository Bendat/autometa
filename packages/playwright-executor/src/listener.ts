import type { EventEnvelope, AttachmentEvent } from "@autometa/events";
import { readLogEntry, registerTestListener } from "@autometa/events";
import { sharedState } from "@autometa/errors";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { createScenarioViews, type ScenarioView } from "@autometa/messages/view";
import { test as playwright } from "@playwright/test";

import { bridge } from "./bridge";
import { installConsoleRedaction } from "./console";
import { addToStepLog, logLine } from "./host-steps";

/** The content type of the scenario's view, attached to its test under {@link VIEW_ATTACHMENT} (D-135 item 7). */
export const VIEW_CONTENT_TYPE = "application/vnd.autometa.scenario-view+json";

/**
 * The name of the attachment that carries the view. It starts with an underscore, which Playwright's own reporters, its
 * HTML report and its trace viewer leave out: only a reporter that asks for it sees it.
 */
export const VIEW_ATTACHMENT = "_autometa-scenario";

/** Autometa's own records (`application/vnd.autometa.*`) are not forwarded to Playwright's report. */
const OWN_RECORD_PREFIX = "application/vnd.autometa.";

/**
 * `redact` from `@autometa/env`, read without importing it (D-114), as the executor does: a process where `env` was never
 * loaded has registered no secret, so the text is as written. Importing it would make this package type-check `env`'s
 * declarations with the TypeScript 4.9 it builds with.
 */
const redactApi = sharedState<{ readonly redact: (text: string) => string }>(
  "@autometa/env/redact-api",
  1,
  "@autometa/playwright-executor"
);

const redact = (text: string): string => redactApi.read()?.redact(text) ?? text;

/** Takes the held view, if the scenario that just ran left one. */
export function takeScenarioView(): ScenarioView | undefined {
  const view = bridge.held;
  bridge.held = undefined;
  return view;
}

/** Attaches the view of the scenario a test ran to the test itself, not to a step: call it where no step is open. */
export async function attachScenarioView(): Promise<void> {
  const view = takeScenarioView();
  if (view === undefined) {
    return;
  }
  try {
    await playwright.info().attach(VIEW_ATTACHMENT, { body: JSON.stringify(view), contentType: VIEW_CONTENT_TYPE });
  } catch {
    // There is no running test to attach to: the view is for Autometa's reporter, and it has none to give it to.
  }
}

const bodyOf = (event: AttachmentEvent): string | Buffer => (event.encoding === "base64" ? Buffer.from(event.body, "base64") : event.body);

/**
 * What the worker does with the events of a scenario that Playwright's report has no place for:
 *
 * - a user attachment becomes `test.info().attach(...)`, made inside the step that made it, so Playwright files it under the
 *   step;
 * - a log entry joins the log of the step or hook that is running, which the step attaches as one `log` attachment when it
 *   ends (see `createHostSteps`);
 * - the scenario's view is built from the same events and held for the test to attach (see `attachScenarioView`).
 */
async function onAttachment({ event }: EventEnvelope<AttachmentEvent>): Promise<void> {
  if (event.mediaType.toLowerCase().startsWith(OWN_RECORD_PREFIX)) {
    return;
  }
  const entry = event.encoding === "identity" ? readLogEntry({ mediaType: event.mediaType, body: event.body }) : undefined;
  if (entry !== undefined) {
    const line = logLine(entry.level, entry.text);
    if (!addToStepLog(line)) {
      // Made outside any step the host shows: file it now, on the test.
      try {
        await playwright.info().attach("log", { body: line, contentType: "text/plain" });
      } catch {
        // No test is running.
      }
    }
    return;
  }
  try {
    await playwright.info().attach(event.name ?? event.fileName ?? "attachment", {
      body: bodyOf(event),
      contentType: event.mediaType,
    });
  } catch {
    // No test is running: there is nowhere to file it.
  }
}

/**
 * Starts listening for the events of this worker's scenarios, once. Called when the first feature is registered.
 *
 * `root` is where files in the view are written relative to: the folder Playwright runs from.
 */
export function installScenarioListeners(root: () => string): void {
  // One subscription per worker, whichever copy of this package is installing it.
  if (bridge.installed) {
    return;
  }
  bridge.installed = true;
  installConsoleRedaction();
  registerTestListener({ onAttachment }, { name: "Playwright attachments" });
  registerTestListener(
    createScenarioViews({
      root: root(),
      isFrameworkFile: isFrameworkStackFile,
      redact,
      onScenario: (view) => {
        // A scenario the executor skipped without running it (`attempts: 0`) is reported by the test that ran next, and is not
        // that test's own.
        if (view.outcome?.attempts !== 0) {
          bridge.held = view;
        }
      },
    }),
    { name: "Playwright scenario view" }
  );
}
