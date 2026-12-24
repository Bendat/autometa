// A step lists what it asserted, in order, behind a quiet count; a failed step shows its rows open (AC7).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ASSERTION_MEDIA_TYPE } from "@autometa/messages";
import type { Envelope } from "@cucumber/messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";
import { countOf, phraseOf, sentenceOf, type AssertionRow } from "./app/assertions.js";

const RUN = "all-features";
const NAME = "Order a drink that is out of stock";
const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);

/** A step of the scenario itself: the Background's steps and the hooks are folded away until opened. */
const PASSED = SCENARIO.steps.findIndex((step) => !step.isBackground && step.status === "passed") + 1;

const row = (extra: Partial<AssertionRow>): AssertionRow => ({ matcher: "toBe", mode: "hard", passed: true, ...extra });

/** The fixture with `records` attached to the step or hook at `position` of the scenario's test case. */
function withRecords(places: readonly { position: number; records: readonly AssertionRow[] }[]): Envelope[] {
  const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
  const pickle = envelopes.find((e) => e.pickle?.name === NAME)?.pickle;
  const testCase = envelopes.find((e) => e.testCase?.pickleId === pickle?.id)?.testCase;
  const started = envelopes.find((e) => e.testCaseStarted?.testCaseId === testCase?.id)?.testCaseStarted;
  return envelopes.flatMap((envelope) => {
    const stepId = envelope.testStepStarted?.testCaseStartedId === started?.id ? envelope.testStepStarted?.testStepId : undefined;
    const found = places.find(({ position }) => stepId !== undefined && testCase?.testSteps[position]?.id === stepId);
    return [
      envelope,
      ...(found?.records ?? []).map((record) => ({
        attachment: {
          testCaseStartedId: started?.id,
          testStepId: stepId,
          mediaType: ASSERTION_MEDIA_TYPE,
          contentEncoding: "IDENTITY",
          body: JSON.stringify({ version: 1, ...record }),
        },
      }) as unknown as Envelope),
    ];
  });
}

describe("the sentence of an assertion", () => {
  it.each([
    [row({ label: "status", expected: "201" }), "status is 201"],
    [row({ matcher: "not.toEqual", expected: "1" }), "value does not equal 1"],
    [row({ matcher: "toBeGreaterThan", label: "total", expected: "4" }), "total is greater than 4"],
    [row({ matcher: "toHaveStatus", expected: "200" }), "value has status 200"],
    [row({ matcher: "not.toMatch", expected: "/a/" }), "value does not match /a/"],
    [row({ label: "total", expected: "'10.00'", passed: false, failure: { message: "m", actual: "9.5" } }), "total is '10.00' (got '9.5')"],
    [row({ matcher: "toMatchTable", label: "lines", compared: { rows: 2, columns: ["drink", "price"] } }), "lines matches the table (2 rows: drink, price)"],
    [row({ matcher: "each", folded: { checked: 50, failed: 2, total: 50 } }), "each element: 48 of 50 passed"],
    [row({ matcher: "each", label: "prices", folded: { checked: 2, failed: 1, total: 5 } }), "prices: 1 of 2 passed, stopped before the other 3"],
    [row({ matcher: "omitted", omitted: { passed: 50 } }), "and 50 more passed"],
  ])("%o reads %s", (record, sentence) => {
    expect(sentenceOf(record)).toBe(sentence);
  });

  it("words a matcher it does not know as it is written, and counts what was left out", () => {
    expect(phraseOf("resolves.toBe")).toBe("resolves, and is");
    expect(phraseOf("conforms")).toBe("conforms");
    expect(countOf([row({}), row({ matcher: "omitted", omitted: { passed: 50 } })])).toBe(51);
  });
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-assertions-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("a scenario's steps", () => {
  let scheduler: ReturnType<typeof manualScheduler>;
  const open = async (envelopes: Envelope[]): Promise<ReportDocument> => {
    scheduler = manualScheduler();
    return openReport(dir, RUN, `#/s/${SCENARIO.key}`, envelopes, {}, scheduler);
  };
  const counts = (document: ReportDocument): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".as-count")];
  const texts = (document: ReportDocument): (string | null)[] =>
    [...document.querySelectorAll(".as-text")].map((each) => each.textContent);

  it("counts a passed step's assertions, and lists them when opened", async () => {
    const document = await open(
      withRecords([{ position: PASSED, records: [row({ label: "status", expected: "201" }), row({ label: "total", expected: "4" })] }])
    );
    const count = counts(document).find((each) => each.textContent?.trim() === "2 assertions");
    expect(count?.getAttribute("aria-expanded")).toBe("false");
    expect(texts(document)).not.toContain("status is 201");

    count?.click();
    await scheduler.flush();

    expect(texts(document).slice(0, 2)).toEqual(["status is 201", "total is 4"]);
  });

  it("lists a failed step's soft failures open and in order", async () => {
    const position = SCENARIO.steps.findIndex((step) => step.status === "failed") + 1;
    const failed = (label: string): AssertionRow =>
      row({ label, mode: "soft", passed: false, expected: "1", failure: { message: `${label} differs`, expected: 1, actual: 2 } });
    const document = await open(withRecords([{ position, records: [failed("first"), row({ label: "second" }), failed("third")] }]));

    expect(counts(document)[0]?.getAttribute("aria-expanded")).toBe("true");
    // The fixture's own record of the step's failure comes last.
    expect(texts(document)).toEqual(["first is 1 (got 2)", "second is", "third is 1 (got 2)", "the total is 4.10 (got '0.00')"]);
    expect([...document.querySelectorAll(".as")].map((each) => each.getAttribute("class"))).toEqual(["as no", "as ok", "as no", "as no"]);
    expect(document.querySelector(".as-note")?.textContent).toBe("soft");
  });

  it("shows a hook's assertions the same way", async () => {
    const document = await open(withRecords([{ position: 0, records: [row({ label: "till", expected: "'open'" })] }]));
    [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("Before hooks"))?.click();
    await scheduler.flush();
    const hook = document.querySelector(".step.hook");
    expect(hook?.querySelector(".as-count")?.textContent?.trim()).toBe("1 assertion");
  });

  it("keeps a space between a hook group's tally and its time, for text readers", async () => {
    const document = await open(withRecords([]));
    const group = [...document.querySelectorAll<HTMLElement>(".disc-btn")].find((each) => each.textContent?.includes("Before hooks"));
    expect(group?.querySelector(".disc-sum")?.textContent).toMatch(/passed \S/u);
  });
});
