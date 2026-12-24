// What a log entry is called in a scenario's view: "Log" or "Console", not its media type, which shows on hover alone.
// A load's example draws the same way (load-examples.spec.ts).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fixtureEnvelopes } from "./__tests__/helpers.js";
import { openReport } from "./__tests__/open.js";
import { readRun } from "./model/ingest.js";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-logs-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const TYPES = [
  "text/x.cucumber.log+plain",
  "text/x.cucumber.log+plain;level=warn;source=console",
];

/** The café's run with two log entries on the first Gherkin step that finished (a hook's row is folded). */
const withLogs = (): Envelope[] => {
  const envelopes = fixtureEnvelopes("cafe-run.ndjson");
  const written = new Set(
    envelopes.flatMap((each) => each.testCase?.testSteps.filter((step) => step.pickleStepId !== undefined).map((step) => step.id) ?? [])
  );
  const at = envelopes.findIndex((each) => written.has(each.testStepFinished?.testStepId ?? ""));
  const { testCaseStartedId, testStepId } = envelopes[at]?.testStepFinished as { testCaseStartedId: string; testStepId: string };
  const logs = TYPES.map((mediaType, n) => ({
    attachment: { testCaseStartedId, testStepId, mediaType, body: `line ${n}`, contentEncoding: "IDENTITY" },
  })) as unknown as Envelope[];
  return [...envelopes.slice(0, at), ...logs, ...envelopes.slice(at)];
};

describe("a log entry in a scenario's view", () => {
  it('is titled "Log" or "Console" with its level, and names its media type on hover alone', async () => {
    const envelopes = withLogs();
    const run = readRun(envelopes);
    const isLog = (id: string): boolean => run.attachments[id]?.mediaType.startsWith("text/x.cucumber.log") === true;
    const logged = run.scenarios.find((scenario) => [...scenario.steps, ...scenario.hooks].some((item) => item.attachments.some(isLog)));
    expect(logged).toBeDefined();
    const document = await openReport(dir, "logs", `#/s/${logged?.key}`, envelopes);
    const summaries = [...document.querySelectorAll("details.att > summary")];
    const titled = summaries
      .map((summary) => [summary.textContent, summary.querySelector("[title]")?.getAttribute("title")])
      .filter(([, title]) => title?.startsWith("text/x.cucumber.log"));
    expect(titled).toEqual([
      ["Log", TYPES[0]],
      ["Console · warn", TYPES[1]],
    ]);
    expect(document.getElementById("app")?.textContent).not.toContain("x.cucumber.log");
  });
});
