// A scenario a quarantine entry holds, on every surface of the built report that totals or colours outcomes.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import {
  manualScheduler,
  openReport,
  type ReportDocument,
} from "./__tests__/open.js";
import { QUARANTINE_FIXTURE } from "./__tests__/quarantine.js";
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
