import type { Attachment, Envelope } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import {
  fixtureEnvelopes,
  fixtureRun,
  scenarioNamed,
} from "../__tests__/helpers.js";
import {
  held,
  QUARANTINE_FIXTURE,
  recordedAs,
} from "../__tests__/quarantine.js";
import {
  buildSeries,
  flakiness,
  readHistoryPoint,
  toHistoryPoint,
  type Series,
} from "./history.js";
import { readRun } from "./ingest.js";
import { isProblem, summarizeNode } from "./summary.js";
import {
  failsRun,
  STATUSES,
  type FeatureInfo,
  type Scenario,
} from "./types.js";

/**
 * A scenario the quarantine file holds (`autometa.quarantine.json`) fails its step and the run does not fail for it. The stream is
 * a real standalone run of one: its step is FAILED, its scenario-outcome record carries the entry, and the run succeeded.
 */
describe("a scenario a quarantine entry holds", () => {
  const run = fixtureRun(QUARANTINE_FIXTURE);
  const scenario = scenarioNamed(run, "the till drops a sale");

  it("keeps the failed step failed, and carries the entry's facts in its outcome", () => {
    expect(scenario.steps.map((step) => step.status)).toContain("failed");
    expect(scenario.outcome?.quarantine).toEqual(held);
  });

  it("marks it quarantined, so every view that shows marks can say the run did not fail for it", () => {
    expect(scenario.marks).toEqual([{ kind: "quarantined", ...held }]);
  });

  it("is held, not failed, as the run's summary counts it", () => {
    expect(scenario.status).toBe("held");
    expect(run.totals.held).toBe(1);
    expect(run.totals.failed).toBe(0);
    expect(STATUSES).toContain("held");
  });

  it("totals its failed step as held, though the step itself stays failed", () => {
    expect(run.stepTotals.failed).toBe(0);
    expect(run.stepTotals.held).toBe(1);
  });

  it("does not fail the run, and is still something to look at", () => {
    expect(run.success).toBe(true);
    expect(failsRun(scenario.status)).toBe(false);
    expect(isProblem(scenario)).toBe(true);
    const feature = run.features[scenario.featureIdx] as FeatureInfo;
    expect(summarizeNode(run, feature, feature.tree).green).toBe(false);
  });

  it("is stored in the history as held, with its own letter", () => {
    const point = toHistoryPoint(run);
    expect(point.scenarios[scenario.key]?.[0]).toBe("h");
    expect(point.totals.held).toBe(1);
    expect(point.totals.failed).toBeUndefined();
    expect(readHistoryPoint(JSON.parse(JSON.stringify(point)))).toEqual(point);
  });

  it("is still a failed run of the scenario when the history looks for flakiness", () => {
    const point = toHistoryPoint(run);
    const passed = {
      ...point,
      id: "earlier",
      at: point.at - 1,
      scenarios: { [scenario.key]: ["p", 1] as const },
    };
    const series = buildSeries([passed, point]).get(scenario.key) as Series;
    expect(flakiness(series)).toMatchObject({ failures: 1, failingFor: 1 });
  });
});

describe("what a quarantine entry does not hold", () => {
  const read = (envelopes: Envelope[]) =>
    scenarioNamed(readRun(envelopes), "the till drops a sale");

  it("leaves a scenario that passed as passed, flagged as one whose entry can go", () => {
    const scenario = read(
      recordedAs(fixtureEnvelopes(QUARANTINE_FIXTURE), {
        status: "passed",
        quarantine: { ...held, state: "passed" },
      })
    );
    expect(scenario.status).toBe("passed");
    expect(scenario.marks).toEqual([
      { kind: "quarantined", ...held, state: "passed" },
    ]);
  });

  it("leaves a held scenario that passed on a retry as passed", () => {
    const scenario = read(
      recordedAs(fixtureEnvelopes(QUARANTINE_FIXTURE), {
        status: "passed",
        quarantine: held,
      })
    );
    expect(scenario.status).toBe("passed");
  });

  it("leaves a scenario with no entry as failed", () => {
    const scenario = read(
      recordedAs(fixtureEnvelopes(QUARANTINE_FIXTURE), { status: "failed" })
    );
    expect(scenario.status).toBe("failed");
  });

  it("holds a scenario that ended with no verdict, which would have failed the run", () => {
    const scenario = read(
      recordedAs(fixtureEnvelopes(QUARANTINE_FIXTURE), {
        status: "inconclusive",
        quarantine: held,
      })
    );
    expect(scenario.status).toBe("held");
    expect(scenario.outcome?.status).toBe("inconclusive");
  });
});

describe("a repeated scenario a quarantine entry holds", () => {
  it("is held when the entry is on a repetition other than the one shown", () => {
    const envelopes = fixtureEnvelopes("repeated-run.ndjson");
    const failing = readRun(envelopes).scenarios.find(
      (scenario) => scenario.status === "failed"
    ) as Scenario;
    const before = readRun(envelopes);
    expect(failing).toBeDefined();
    // The record of the last repetition carries the entry, whichever repetition failed.
    const outcomes = envelopes.filter((envelope) =>
      envelope.attachment?.mediaType.includes("scenario-outcome")
    );
    const last = outcomes
      .filter((envelope) => {
        const id = envelope.attachment?.testCaseStartedId;
        const started = envelopes.find(
          (e) => e.testCaseStarted?.id === id
        )?.testCaseStarted;
        const testCase = envelopes.find(
          (e) => e.testCase?.id === started?.testCaseId
        )?.testCase;
        const pickle = envelopes.find(
          (e) => e.pickle?.id === testCase?.pickleId
        )?.pickle;
        return pickle?.name === failing.name;
      })
      .at(-1) as Envelope;
    const record = JSON.parse((last.attachment as Attachment).body) as Record<string, unknown>;
    (last.attachment as Attachment).body = JSON.stringify({ ...record, quarantine: held });
    const run = readRun(envelopes);
    expect(scenarioNamed(run, failing.name).status).toBe("held");
    expect(run.totals.failed).toBe(before.totals.failed - 1);
    expect(run.totals.held).toBe(1);
  });
});
