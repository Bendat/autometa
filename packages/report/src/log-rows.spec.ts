// A step's consecutive log and console entries read as one log (D-224).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Envelope } from "@cucumber/messages";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";

const RUN = "all-features";
const NAME = "Order a drink that is out of stock";
const SCENARIO = scenarioNamed(fixtureRun(`${RUN}.ndjson`), NAME);
const PASSED = SCENARIO.steps.findIndex((step) => !step.isBackground && step.status === "passed") + 1;
const FAILED = SCENARIO.steps.findIndex((step) => step.status === "failed") + 1;

const LOG = "text/x.cucumber.log+plain";
const CONSOLE = `${LOG};source=console`;

interface Entry {
  mediaType: string;
  body: string;
  fileName?: string;
}

const log = (body: string, mediaType = LOG): Entry => ({ mediaType, body });

/** The fixture with `entries` attached to the step at `position` of the scenario's test case. */
function withEntries(position: number, entries: readonly Entry[]): Envelope[] {
  const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
  const pickle = envelopes.find((e) => e.pickle?.name === NAME)?.pickle;
  const testCase = envelopes.find((e) => e.testCase?.pickleId === pickle?.id)?.testCase;
  const started = envelopes.find((e) => e.testCaseStarted?.testCaseId === testCase?.id)?.testCaseStarted;
  const testStepId = testCase?.testSteps[position]?.id;
  return envelopes.flatMap((envelope) =>
    envelope.testStepStarted?.testCaseStartedId === started?.id && envelope.testStepStarted?.testStepId === testStepId
      ? [
          envelope,
          ...entries.map(
            (entry) =>
              ({
                attachment: {
                  testCaseStartedId: started?.id,
                  testStepId,
                  contentEncoding: "IDENTITY",
                  ...entry,
                },
              }) as unknown as Envelope
          ),
        ]
      : [envelope]
  );
}

const exchange: Entry = {
  mediaType: "application/vnd.autometa.http-exchange+json",
  body: JSON.stringify({ method: "GET", template: "/orders", status: 200, durationMs: 4, attempts: 1 }),
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-logs-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const open = (envelopes: Envelope[]): Promise<ReportDocument> =>
  openReport(dir, RUN, `#/s/${SCENARIO.key}`, envelopes, {}, manualScheduler());

const inline = (document: ReportDocument): (string | null)[] =>
  [...document.querySelectorAll(".logline")].map((each) => each.textContent);
const merged = (document: ReportDocument): Element[] => [...document.querySelectorAll("details.logs")];
const nameOf = (row: Element | undefined): string | null | undefined =>
  row?.querySelector("summary")?.getAttribute("aria-label");
const linesOf = (row: Element | undefined): (string | null)[] =>
  [...(row?.querySelectorAll(".loglines pre") ?? [])].map((each) => each.textContent);

describe("a step's log", () => {
  it("shows one short line inline, with no toggle", async () => {
    const document = await open(withEntries(PASSED, [log("the app answered 200 true: applied")]));

    expect(inline(document)).toEqual(["Log · the app answered 200 true: applied"]);
    expect(document.querySelector(".logline summary, .logline button, details.logline")).toBeNull();
    expect(document.querySelector(".logline [title]")?.getAttribute("title")).toBe(LOG);
    expect(merged(document)).toHaveLength(0);
  });

  it("calls a single console line Console, and masks what looks like a secret", async () => {
    const document = await open(withEntries(PASSED, [log("sk_live_abc123XYZ", CONSOLE)]));

    expect(inline(document)).toEqual(["Console · •••• redacted"]);
  });

  it.each([
    ["long", "x".repeat(101)],
    ["of two lines", "first\nsecond"],
  ])("folds a single entry that is %s", async (_, body) => {
    const document = await open(withEntries(PASSED, [log(body)]));

    expect(inline(document)).toEqual([]);
    expect(merged(document)).toHaveLength(1);
    expect(merged(document)[0]?.hasAttribute("open")).toBe(false);
  });

  it("merges three entries into one closed row, in order", async () => {
    const document = await open(withEntries(PASSED, [log("one"), log("two"), log("three")]));
    const rows = merged(document);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector("summary")?.textContent).toBe("Log · 3 lines");
    expect(nameOf(rows[0])).toBe("Log, 3 lines");
    expect(rows[0]?.hasAttribute("open")).toBe(false);
    expect(linesOf(rows[0])).toEqual(["one", "two", "three"]);
  });

  it("opens the row on a failing step", async () => {
    const document = await open(withEntries(FAILED, [log("one"), log("two")]));

    expect(merged(document)[0]?.hasAttribute("open")).toBe(true);
  });

  it("keeps an exchange between two runs of log in its place", async () => {
    const document = await open(withEntries(PASSED, [log("before"), exchange, log("after"), log("and after")]));
    const first = document.querySelector(".logline");
    const second = first?.nextElementSibling;
    const third = second?.nextElementSibling;

    expect(first?.textContent).toBe("Log · before");
    expect(second?.querySelector(".method")?.textContent).toBe("GET");
    expect(third?.getAttribute("class")).toContain("logs");
    expect(linesOf(third ?? undefined)).toEqual(["after", "and after"]);
  });

  it("marks the console lines of a mixed log", async () => {
    const document = await open(
      withEntries(PASSED, [log("from log"), log("from console", CONSOLE), log("warned", `${LOG};level=warn`)])
    );
    const rows = [...(merged(document)[0]?.querySelectorAll(".loglines li") ?? [])];

    expect(nameOf(merged(document)[0])).toBe("Log, 3 lines");
    expect(rows.map((each) => each.querySelector(".logsrc")?.textContent)).toEqual([undefined, "console", undefined]);
    expect(rows.map((each) => each.querySelector("pre")?.getAttribute("title"))).toEqual([
      LOG,
      CONSOLE,
      `${LOG};level=warn`,
    ]);
  });

  it("calls a log that is all console Console, with no mark on each line", async () => {
    const document = await open(withEntries(PASSED, [log("one", CONSOLE), log("two", CONSOLE)]));

    expect(nameOf(merged(document)[0])).toBe("Console, 2 lines");
    expect(merged(document)[0]?.querySelector(".logsrc")).toBeNull();
  });

  it("leaves a log entry with a file name as an attachment of its own", async () => {
    const document = await open(withEntries(PASSED, [log("one"), { ...log("two"), fileName: "till.log" }]));

    expect(inline(document)).toEqual(["Log · one"]);
    expect(document.body.textContent).toContain("till.log");
  });
});
