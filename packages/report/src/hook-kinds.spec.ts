/**
 * A hook's keyword in a scenario's steps is its kind (`BeforeStep`, `Before`), read from what the run recorded: the
 * Cucumber hook's type here, as an exemplar's is its view's `hook`.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";

const RUN = "all-features";
const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), "Order a drink that is out of stock");

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-hook-kinds-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The fixture, its `seed the till` hook of this type. */
const seedAs = (type: string): Envelope[] =>
  fixtureEnvelopes(`${RUN}.ndjson`).map((envelope) =>
    envelope.hook?.id === "hook-seed" ? { hook: { ...envelope.hook, type: type as NonNullable<Envelope["hook"]>["type"] } } : envelope
  );

const hookLines = async (envelopes: Envelope[]): Promise<{ group: string; line: string; label: string }[]> => {
  const scheduler = manualScheduler();
  const document: ReportDocument = await openReport(dir, RUN, `#/s/${SCENARIO.key}`, envelopes, {}, scheduler);
  for (const button of document.querySelectorAll<HTMLElement>(".disc-btn")) if (button.textContent?.includes("hooks")) button.click();
  await scheduler.flush();
  return [...document.querySelectorAll<HTMLElement>(".step.hook")].map((hook) => ({
    group: hook.closest(".grp")?.querySelector(".disc-btn")?.textContent?.replace(/[0-9].*$/s, "").trim() ?? "",
    line: hook.querySelector(".step-line")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
    label: hook.getAttribute("aria-label") ?? "",
  }));
};

describe("a hook's keyword", () => {
  it("is Before for a scenario's set-up hook", async () => {
    const [seed] = await hookLines(seedAs("BEFORE_TEST_CASE"));
    expect(seed).toMatchObject({ group: "Before hooks", label: "Passed: Before hook seed the till" });
    expect(seed?.line).toMatch(/^Before seed the till/);
  });

  it("is BeforeStep for a step's set-up hook, which is shown with the set-up hooks", async () => {
    const [seed] = await hookLines(seedAs("BEFORE_TEST_STEP"));
    expect(seed).toMatchObject({ group: "Before hooks", label: "Passed: BeforeStep hook seed the till" });
    expect(seed?.line).toMatch(/^BeforeStep seed the till/);
  });
});
