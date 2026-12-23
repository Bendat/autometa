// A scenario a quarantine entry holds, on every surface of the built report that totals or colours outcomes.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  fixtureEnvelopes,
  fixtureRun,
  scenarioNamed,
} from "./__tests__/helpers.js";
import {
  manualScheduler,
  openReport,
  type ReportDocument,
} from "./__tests__/open.js";
import {
  held,
  QUARANTINE_FIXTURE,
  recordedAs,
} from "./__tests__/quarantine.js";
import { toHistoryPoint } from "./model/history.js";
import type { FeatureInfo } from "./model/types.js";

const RUN = QUARANTINE_FIXTURE.replace(".ndjson", "");
const fixture = fixtureRun(QUARANTINE_FIXTURE);
const SCENARIO = scenarioNamed(fixture, "the till drops a sale");

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-quarantine-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const text = (document: ReportDocument, selector: string): string =>
  [...document.querySelectorAll(selector)]
    .map((element) => element.textContent ?? "")
    .join(" | ");

describe("a held scenario in the report", () => {
  it("does not count as failed on the overview, and the run is passed", async () => {
    const document = await openReport(dir, RUN);
    expect(text(document, ".hero .eyebrow")).toContain("Run passed");
    expect(text(document, "#hero-title")).toBe("0 of 1 scenario passed");
    expect(document.querySelector(".ring")?.getAttribute("aria-label")).toBe(
      "0% passed. 1 held"
    );
    expect(document.querySelector(".ring .c-held")).not.toBeNull();
    expect(document.querySelector(".ring .c-failed")).toBeNull();
    expect(text(document, ".hero")).toContain("1 held: it does not fail the run.");
    expect(text(document, ".hero")).toContain("Review held scenarios");
  });

  it("colours no total red: not the steps, not the line beside the tree", async () => {
    const overview = await openReport(dir, RUN);
    expect(text(overview, ".about")).toContain("0 failed, 1 held");
    const features = await openReport(dir, RUN, "#/features");
    expect(features.querySelector(".detail-empty .m-held")).not.toBeNull();
    expect(features.querySelector(".detail-empty .m-failed")).toBeNull();
  });

  it("is held in the tree and its filter, with no failed count", async () => {
    const document = await openReport(dir, RUN, "#/features");
    const chips = text(document, "[aria-label='Filter by status'] button");
    expect(document.querySelector("[role=treeitem] .m-failed")).toBeNull();
    expect(document.querySelector("[role=treeitem] .m-held")).not.toBeNull();
    expect(
      document.querySelector("[role=treeitem] [aria-label='quarantined']")
    ).not.toBeNull();
    expect(chips).not.toContain("Failed");
  });

  it("is held on its own page, which says why the run did not fail", async () => {
    const document = await openReport(dir, RUN, `#/s/${SCENARIO.key}`);
    expect(text(document, ".scn .meta .stat")).toContain("Held");
    expect(document.querySelector(".scn .meta .t-held")).not.toBeNull();
    expect(document.querySelector(".why.w-held")).not.toBeNull();
    expect(text(document, ".why h3")).toContain("Held by quarantine");
    expect(text(document, ".why")).toContain("The run did not fail for it");
    expect(text(document, ".why")).toContain("the till dropped the sale");
  });

  it("is not told as failed on its feature's page", async () => {
    const document = await openReport(
      dir,
      RUN,
      `#/f/${(fixture.features[0] as FeatureInfo).tree.id}`
    );
    expect(text(document, ".scn .meta")).toContain("1 of 1 scenarios held");
    expect(document.querySelector(".scn .meta .t-failed")).toBeNull();
  });

  it("is held in the history, in the file, the cell and the run's words", async () => {
    const history = join(dir, "history.jsonl");
    const earlier = { ...toHistoryPoint(fixture), id: "earlier", at: 1 };
    await writeFile(history, `${JSON.stringify(earlier)}\n`);
    const document = await openReport(dir, RUN, "#/history", undefined, {
      history,
    });
    expect(document.querySelector(".hrow .m-held")).not.toBeNull();
    expect(document.querySelector(".hrow .spark .s-held")).not.toBeNull();
    expect(document.querySelector(".hrow .spark .s-failed")).toBeNull();
    expect(text(document, ".runs")).not.toContain("1 failed");
    expect(
      document.querySelector(".runs [aria-label]")?.getAttribute("aria-label")
    ).toContain("0 failed, 1 held");
  });
});

describe("a held scenario that ended with no verdict", () => {
  const openHeld = (status: string, hash: string, reason?: string) =>
    openReport(
      dir,
      RUN,
      hash,
      recordedAs(fixtureEnvelopes(QUARANTINE_FIXTURE), {
        status,
        quarantine: held,
        ...(reason === undefined ? {} : { reason }),
      })
    );

  it.each([
    ["inconclusive", "Ended with no verdict: inconclusive", "a judge abstained"],
    ["judge-error", "Ended with no verdict: the judge failed", "The grader failed"],
    ["budget-exceeded", "Ended with no verdict: out of budget", "budget ran out"],
  ])(
    "says it is held, and still why it ended %s",
    async (status, head, explanation) => {
      const document = await openHeld(
        status,
        `#/s/${SCENARIO.key}`,
        "two judges disagreed"
      );
      const why = text(document, ".why.w-held");
      expect(text(document, ".why h3")).toBe("Held by quarantine");
      expect(why).toContain("The run did not fail for it");
      expect(why).not.toContain("It failed");
      expect(why).not.toContain("The run fails for it");
      expect(why).toContain(head);
      expect(why).toContain(explanation);
      expect(why).toContain("two judges disagreed");
      expect(why).toContain("The step ");
      expect(text(document, ".why button")).not.toContain("Copy the failure");
    }
  );

  it("totals the step that ended it as held", async () => {
    const document = await openHeld("inconclusive", "");
    expect(text(document, ".about")).toContain("0 failed, 1 held");
    expect(document.querySelector(".about .t-inconclusive")).toBeNull();
  });
});

describe("a held no-verdict scenario with no reason, among failures", () => {
  it("is listed as a cause under its verdict, not only as held", async () => {
    const envelopes = fixtureEnvelopes("all-features.ndjson");
    const failing = fixtureRun("all-features.ndjson").scenarios.filter(
      (scenario) => scenario.status === "failed"
    );
    expect(failing.length).toBeGreaterThan(1);
    const [first] = failing as [(typeof failing)[number]];
    const at = envelopes.findIndex(
      (envelope) => envelope.testCaseStarted?.id === first.id
    );
    envelopes.splice(at + 1, 0, {
      attachment: {
        testCaseStartedId: first.id,
        mediaType: "application/vnd.autometa.scenario-outcome+json",
        contentEncoding: "IDENTITY" as never,
        body: JSON.stringify({
          version: 1,
          status: "inconclusive",
          quarantine: held,
        }),
      },
    });
    const document = await openReport(dir, "all-features", "", envelopes);
    expect(text(document, ".attention .cause-msg")).toContain("Inconclusive");
  });
});

// Last in the file: the scheduler it gives the page stays on the window the DOM shares between pages.
describe("a held scenario on a phone", () => {
  it("is held on a phone too: in the list, then on the detail it opens", async () => {
    const scheduler = manualScheduler();
    const document = await openReport(
      dir,
      RUN,
      "#/features",
      undefined,
      {},
      scheduler
    );
    const window = document.defaultView as unknown as {
      location: { hash: string };
      matchMedia: (query: string) => { matches: boolean };
      dispatchEvent: (event: Event) => boolean;
      Event: typeof Event;
    };
    window.matchMedia = () => ({ matches: true });
    expect(document.querySelector("[role=treeitem] .m-held")).not.toBeNull();
    window.location.hash = `#/s/${SCENARIO.key}`;
    window.dispatchEvent(new window.Event("hashchange"));
    await scheduler.flush();
    expect(document.querySelector(".split .t-held")).not.toBeNull();
    expect(document.querySelector(".split .t-failed")).toBeNull();
  });
});
