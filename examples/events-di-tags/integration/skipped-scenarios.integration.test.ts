/**
 * Playbook: skipped scenarios and feature events.
 *
 * `reporting/autometa.config.ts` sets `test.tagFilter` to `not @wip`, and
 * `test.skipTag` has its default, `@skip`. `features/skipped.feature` mixes
 * scenarios that run with scenarios that do not (left out by the filter, tagged
 * `@skip`, an Examples table, one inside a Rule). `features/parked.feature` is excluded entirely, so vitest never runs its
 * hooks. The project runs through the real vitest runner and the assertions are
 * on what the reporter in `reporting/support/step-reporter.events.ts` received.
 */
import { beforeAll, describe, expect, it } from "vitest";

import type {
  FeatureReportRecord,
  StepReportRecord,
} from "../reporting/support/step-reporter.events";
import { runReportingProject, type ReportingRun } from "./run-reporting-project";

const MIXED = "Skipped scenarios";
const PARKED = "Parked scenarios";

const MIXED_SCENARIOS = [
  "Runs first",
  "Excluded by the tag filter",
  "Marked with the skip tag",
  "Brewing Flat White",
  "Brewing Cold Brew",
  "Excluded inside a rule",
  "Runs inside a rule",
  "Runs last",
];
const PARKED_SCENARIOS = ["Parked one", "Parked two"];

let run: ReportingRun;

beforeAll(async () => {
  run = await runReportingProject({
    features: ["features/skipped.feature", "features/parked.feature"],
  });
}, 120_000);

/**
 * What the reporter saw for one feature, in order: its own events plus its
 * scenarios' (matched by name, since vitest runs feature files in parallel and
 * their records interleave in the file).
 */
function timelineOf(
  feature: string,
  scenarios: readonly string[]
): Array<StepReportRecord | FeatureReportRecord> {
  return run.allRecords.filter((record) => {
    switch (record.kind) {
      case "feature.started":
      case "feature.completed":
        return record.feature === feature;
      case "scenario.started":
      case "scenario.completed":
      case "example.completed":
        return scenarios.includes(record.scenario);
      default:
        return false;
    }
  });
}

/** `scenario: status (reason)` for each completed scenario, in order. */
function outcomes(records: ReadonlyArray<StepReportRecord | FeatureReportRecord>): string[] {
  return records.flatMap((record) =>
    record.kind === "scenario.completed"
      ? [`${record.scenario}: ${record.status}${record.reason ? ` (${record.reason})` : ""}`]
      : []
  );
}

describe("host runner reporting is unchanged", () => {
  it("still counts the excluded scenarios as skipped", () => {
    expect(run.exitCode, run.output).toBe(0);
    // 4 run (first, Flat White, inside a rule, last). 6 are skipped: the tag-filtered
    // and @skip ones, Cold Brew, the one inside the rule, and the 2 parked scenarios.
    expect(run.output).toMatch(/Tests\s+4 passed \| 6 skipped \(10\)/);
  });
});

describe("a feature that mixes scenarios that run with skipped ones", () => {
  it("reports every scenario, in file order, between feature.started and feature.completed", () => {
    const records = timelineOf(MIXED, MIXED_SCENARIOS);
    const sequence = records
      .filter((record) => record.kind !== "example.completed")
      .map((record) =>
        record.kind === "scenario.started" || record.kind === "scenario.completed"
          ? `${record.kind} ${record.scenario}`
          : record.kind
      );

    expect(sequence).toEqual([
      "feature.started",
      "scenario.started Runs first",
      "scenario.completed Runs first",
      "scenario.started Excluded by the tag filter",
      "scenario.completed Excluded by the tag filter",
      "scenario.started Marked with the skip tag",
      "scenario.completed Marked with the skip tag",
      "scenario.started Brewing Flat White",
      "scenario.completed Brewing Flat White",
      "scenario.started Brewing Cold Brew",
      "scenario.completed Brewing Cold Brew",
      "scenario.started Excluded inside a rule",
      "scenario.completed Excluded inside a rule",
      "scenario.started Runs inside a rule",
      "scenario.completed Runs inside a rule",
      "scenario.started Runs last",
      "scenario.completed Runs last",
      "feature.completed",
    ]);
  });

  it("names the reason on each skipped scenario and leaves the others without one", () => {
    expect(outcomes(timelineOf(MIXED, MIXED_SCENARIOS))).toEqual([
      "Runs first: passed",
      "Excluded by the tag filter: skipped (tag-filter)",
      "Marked with the skip tag: skipped (skip-tag)",
      "Brewing Flat White: passed",
      "Brewing Cold Brew: skipped (tag-filter)",
      "Excluded inside a rule: skipped (tag-filter)",
      "Runs inside a rule: passed",
      "Runs last: passed",
    ]);
  });

  it("reports a skipped Examples row as example.completed too, with the same status and reason", () => {
    const example = timelineOf(MIXED, MIXED_SCENARIOS).filter(
      (record) => record.kind === "example.completed" && record.scenario === "Brewing Cold Brew"
    );

    expect(example).toHaveLength(1);
    expect(example[0]).toMatchObject({ status: "skipped", reason: "tag-filter", durationMs: 0 });
  });

  it("carries the feature file path on its feature events", () => {
    const started = run.allRecords.find(
      (record) => record.kind === "feature.started" && record.feature === MIXED
    );

    expect(started).toMatchObject({ uri: expect.stringMatching(/skipped\.feature$/) });
  });

  it("emits no step events for a skipped scenario", () => {
    const skippedSteps = run.records.filter(
      (record) =>
        (record.kind === "step.started" || record.kind === "step.completed") &&
        ["Excluded by the tag filter", "Marked with the skip tag", "Brewing Cold Brew"].includes(
          record.scenario
        )
    );

    expect(skippedSteps).toEqual([]);
  });
});

describe("a feature where every scenario is skipped", () => {
  it("still reports feature.started, each skipped scenario and feature.completed", () => {
    const sequence = timelineOf(PARKED, PARKED_SCENARIOS).map((record) =>
      record.kind === "scenario.started" || record.kind === "scenario.completed"
        ? `${record.kind} ${record.scenario}`
        : record.kind
    );

    expect(sequence).toEqual([
      "feature.started",
      "scenario.started Parked one",
      "scenario.completed Parked one",
      "scenario.started Parked two",
      "scenario.completed Parked two",
      "feature.completed",
    ]);
  });

  it("names the reasons", () => {
    expect(outcomes(timelineOf(PARKED, PARKED_SCENARIOS))).toEqual([
      "Parked one: skipped (tag-filter)",
      "Parked two: skipped (skip-tag)",
    ]);
  });
});
