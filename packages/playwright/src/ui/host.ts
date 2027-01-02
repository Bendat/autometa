// What the participants fixture reads from Playwright's test runner: the running test's info (its project's video
// setting, its output folder, its attachments) and `test.step`. Outside a Playwright test there is none, and the
// fixture records no video and opens no step.
import { test, type TestInfo } from "@playwright/test";

import { sharedState } from "@autometa/errors";

/** The running Playwright test, or `undefined` outside one. */
export const runningTest = (): TestInfo | undefined => {
  try {
    return test.info();
  } catch {
    return undefined;
  }
};

/** Runs `body` as a nested `test.step` in a Playwright test, and as it is elsewhere. */
export const inStep = async <T>(title: string, body: () => Promise<T>): Promise<T> =>
  runningTest() === undefined ? body() : test.step(title, body);

type VideoMode = "off" | "on" | "retain-on-failure" | "on-first-retry" | "retain-on-first-failure";

/** What the project records: a participant's context is given `recordVideo` when this is not `undefined`. */
export interface VideoSetting {
  readonly dir: string;
  readonly size?: { readonly width: number; readonly height: number };
}

/**
 * The video the Playwright project records for the running test, as Playwright decides it for its own context: `on`,
 * either `retain-` mode, and `on-first-retry` on the first retry.
 */
export const videoSetting = (info: TestInfo | undefined): VideoSetting | undefined => {
  const video = info?.project.use.video as VideoMode | { mode: VideoMode; size?: { width: number; height: number } } | undefined;
  if (info === undefined || video === undefined) {
    return undefined;
  }
  const mode = typeof video === "string" ? video : video.mode;
  const records =
    mode === "on" ||
    mode === "retain-on-failure" ||
    (mode === "retain-on-first-failure" && info.retry === 0) ||
    (mode === "on-first-retry" && info.retry === 1);
  if (!records) {
    return undefined;
  }
  const size = typeof video === "string" ? undefined : video.size;
  return { dir: info.outputPath("participant-videos"), ...(size !== undefined ? { size } : {}) };
};

// `@autometa/env` publishes `redact` for packages that mask text without importing it. A secret is registered only
// where env is loaded, so without it the text is as it was.
const redactApi = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/playwright");

/** Masks every registered secret in `text`. */
export const redact = (text: string): string => redactApi.read()?.redact(text) ?? text;
