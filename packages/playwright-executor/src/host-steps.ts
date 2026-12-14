import { AsyncLocalStorage } from "node:async_hooks";
import { isAbsolute, resolve } from "node:path";

import type { ExecutorRuntime, HostStep } from "@autometa/executor";
import { isScenarioPendingError } from "@autometa/executor";
import { test as playwright } from "@playwright/test";

/** What a step or hook of the host's report has gathered while it runs: the lines of its log entries. */
interface StepLog {
  readonly lines: string[];
}

const current = new AsyncLocalStorage<StepLog>();

/**
 * Whether a test (or one of its hooks) is running. `test.step` is only allowed there: the end of the worker, where
 * `afterWorker` hooks run, is not, and a hook that runs there is not shown as a step.
 */
const insideTest = (): boolean => {
  try {
    playwright.info();
    return true;
  } catch {
    return false;
  }
};

/** The file of a location as the host needs it: absolute. A feature's uri is relative to the project root. */
const locationOf = (host: HostStep, root: string): { file: string; line: number; column: number } | undefined => {
  if (host.location === undefined) {
    return undefined;
  }
  const { file, line, column } = host.location;
  return { file: isAbsolute(file) ? file : resolve(root, file), line, column };
};

/** The line a log entry has in a step's `log` attachment: an `info` entry is its text, any other starts with its level. */
export const logLine = (level: string, text: string): string => (level === "info" ? text : `${level.padEnd(6)}${text}`);

/** Adds a line to the log of the step that is running. Answers whether there was one to add it to. */
export function addToStepLog(line: string): boolean {
  const open = current.getStore();
  if (open === undefined) {
    return false;
  }
  open.lines.push(line);
  return true;
}

/** Attaches what a step logged, as one attachment named `log`: the HTML report and the trace show it beside the step. */
async function attachLog(log: StepLog): Promise<void> {
  if (log.lines.length === 0) {
    return;
  }
  try {
    await playwright.info().attach("log", { body: log.lines.join("\n"), contentType: "text/plain" });
  } catch {
    // The test is over, or there is none: a log that cannot be filed is not worth failing the step for.
  }
}

/**
 * The two members a runtime needs to show Gherkin in Playwright's report (D-135): a step is a `test.step` at its line in the
 * feature, a hook is a `test.step` at its source, and a step that was not run is a skipped one. Steps are not boxed, so a
 * failure keeps its own stack and Playwright's code frame is the failing line in the step file.
 *
 * `root` is where a feature's relative uri starts: the folder Playwright runs from.
 */
export function createHostSteps(root: () => string): Required<Pick<ExecutorRuntime, "step" | "skippedStep">> {
  return {
    async step<T>(host: HostStep, body: () => Promise<T>): Promise<T> {
      if (!insideTest()) {
        return body();
      }
      const location = locationOf(host, root());
      const log: StepLog = { lines: [] };
      // The pending signal is thrown again outside the step (measured, D-135 item 4): inside it, `info.skip` tells Playwright the
      // step is skipped, which is what a step that ended the scenario pending is, and not failed. Playwright then ends the step
      // normally, so the signal is let go of here and thrown once `test.step` has returned.
      let pending: unknown;
      let result: T;
      try {
        result = await playwright.step(
          host.title,
          async (info) => {
            try {
              return await current.run(log, body);
            } catch (error) {
              if (isScenarioPendingError(error)) {
                pending = error;
                info.skip(true, error.reason);
              }
              throw error;
            } finally {
              await attachLog(log);
            }
          },
          location ? { location } : {}
        );
      } catch (error) {
        throw pending ?? error;
      }
      if (pending !== undefined) {
        throw pending;
      }
      return result;
    },

    async skippedStep(host: HostStep): Promise<void> {
      if (!insideTest()) {
        return;
      }
      const location = locationOf(host, root());
      await playwright.step.skip(host.title, () => undefined, location ? { location } : {});
    },
  };
}
