// Scenarios the tag filter left out: counted apart from skipped, not listed unless asked (the terminal's "Not selected").
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun } from "./__tests__/helpers.js";
import { manualScheduler, openReport, type ReportDocument } from "./__tests__/open.js";
import { shardOf, urisOf } from "./__tests__/shards.js";
import { combineRuns } from "./model/combine.js";
import { readRun } from "./model/ingest.js";
import { selectedOnly } from "./model/not-selected.js";

/** A real standalone run with `-t @smoke`: one passed, one `@skip`, two left out by the filter (one is a whole feature). */
const RUN = "not-selected-run";
const fixture = fixtureRun(`${RUN}.ndjson`);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-not-selected-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const text = (document: ReportDocument, selector: string): string =>
  [...document.querySelectorAll(selector)].map((element) => element.textContent ?? "").join(" | ");

describe("a scenario the tag filter left out", () => {
  it("is not a scenario of the run, so it is neither skipped nor in the total", () => {
    expect(fixture.scenarios.map((scenario) => scenario.name).sort()).toEqual(["the drawer is jammed", "the till answers"]);
    expect(fixture.totals.skipped).toBe(1);
  });

  it("is counted as not selected, with the features and rows it leaves empty taken out of the view", () => {
    const { run, notSelected } = selectedOnly(fixture);
    expect(notSelected.map((each) => each.name).sort()).toEqual(["the cellar is stocked", "the till is counted at closing"]);
    expect(run.features.map((feature) => feature.name)).toEqual(["Till"]);
    expect(run.features[0]?.tree.children).toHaveLength(2);
    expect(run.scenarios.every((scenario) => run.features[scenario.featureIdx]?.uri === scenario.uri)).toBe(true);
  });

  it("stays a skip when a step skipped it, or it took time", () => {
    const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
    for (const envelope of envelopes) {
      const finished = envelope.testCaseFinished;
      if (finished) {
        finished.timestamp = { seconds: Number(finished.timestamp.seconds) + 1, nanos: finished.timestamp.nanos };
      }
    }
    expect(selectedOnly(readRun(envelopes)).notSelected).toEqual([]);
  });

  it("is counted when shards of one run are combined, unless another shard ran it", () => {
    const envelopes = fixtureEnvelopes(`${RUN}.ndjson`);
    const [first = "", second = ""] = urisOf(envelopes);
    const shards = [first, second].map((uri, at) => ({
      label: `${at}.ndjson`,
      run: readRun(shardOf(envelopes, { uris: [uri], id: String(at), later: at })),
    }));
    expect(selectedOnly(combineRuns(shards)).notSelected).toHaveLength(2);
  });

  it("is a line on the overview, with the names only when asked", async () => {
    const document = await openReport(dir, RUN);
    expect(text(document, ".hero")).toContain("2 not selected by the tag filter");
    expect(text(document, ".hero")).toContain("1 skipped");
    expect(text(document, ".hero")).not.toContain("the cellar is stocked");
    expect(document.querySelector(".ring")?.getAttribute("aria-label")).toContain("1 passed, 1 skipped");
  });

  it("names them when the line is opened", async () => {
    const scheduler = manualScheduler();
    const document = await openReport(dir, RUN, "", undefined, {}, scheduler);
    (document.querySelector(".hero .leftout button") as unknown as { click: () => void }).click();
    await scheduler.flush();
    expect(text(document, ".hero .leftout li")).toContain("the cellar is stocked features/cellar.feature:3");
  });

  it("is not a row of the tree", async () => {
    const document = await openReport(dir, RUN, "#/features", undefined, {}, manualScheduler());
    expect(text(document, ".tree")).toContain("Till");
    expect(text(document, ".tree")).not.toContain("Cellar");
    expect(text(document, ".tree")).not.toContain("counted at closing");
  });
});
