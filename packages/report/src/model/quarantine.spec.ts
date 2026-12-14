import { describe, expect, it } from "vitest";

import { fixtureRun, scenarioNamed } from "../__tests__/helpers.js";

/**
 * A scenario the quarantine file holds (`autometa.quarantine.json`) fails its step and the run does not fail for it. The stream is
 * a real standalone run of one: its step is FAILED, its scenario-outcome record carries the entry, and the run succeeded.
 */
describe("a scenario a quarantine entry holds", () => {
  const run = fixtureRun("quarantine-held-run.ndjson");
  const scenario = scenarioNamed(run, "the till drops a sale");

  it("keeps the failed step failed, and carries the entry's facts in its outcome", () => {
    expect(scenario.steps.map((step) => step.status)).toContain("failed");
    expect(scenario.outcome?.quarantine).toEqual({
      state: "held",
      reason: "The till drops the second sale",
      owner: "till-team",
      since: "2026-01-02",
      issue: "TILL-9",
    });
  });

  it("marks it quarantined, so every view that shows marks can say the run did not fail for it", () => {
    expect(scenario.marks).toEqual([
      {
        kind: "quarantined",
        state: "held",
        reason: "The till drops the second sale",
        owner: "till-team",
        since: "2026-01-02",
        issue: "TILL-9",
      },
    ]);
  });
});
