import { describe, expect, it } from "vitest";

import { fixtureRun, scenarioNamed } from "../__tests__/helpers.js";
import { attemptsOf, toHistoryPoint } from "./history.js";

/**
 * A scenario run more than once (`test.repeat`) is one test case for each repetition in the Messages stream, all with the
 * scenario's pickle (D-131 item 6). The report shows it once, with how many repetitions passed.
 */
describe("a repeated scenario", () => {
  const run = fixtureRun("repeated-run.ndjson");
  const scenario = scenarioNamed(run, "The order is paid");

  it("is one scenario, not one for each repetition", () => {
    expect(run.scenarios).toHaveLength(1);
    expect(run.totals).toMatchObject({ failed: 1, passed: 0 });
  });

  it("fails when any repetition failed, though the last one passed", () => {
    expect(scenario.status).toBe("failed");
    expect(scenario.done).toBe(true);
  });

  it("says how many repetitions passed and failed, as a mark", () => {
    expect(scenario.marks).toEqual([{ kind: "repeated", of: 3, passed: 2, failed: 1, other: 0, attempts: 3 }]);
  });

  it("shows the steps and the error of the first repetition that failed", () => {
    expect(scenario.steps.map((step) => step.status)).toEqual(["failed", "skipped"]);
    expect(scenario.error?.message).toBe("the till did not answer");
  });

  it("is one point in the history, failed, with the attempts of every repetition", () => {
    const point = toHistoryPoint(run);
    expect(Object.keys(point.scenarios)).toEqual([scenario.key]);
    expect(point.scenarios[scenario.key]?.[0]).toBe("f");
    expect(attemptsOf(scenario)).toBe(3);
    expect(point.scenarios[scenario.key]?.[2]).toBe(3);
    expect(point.totals).toEqual({ failed: 1 });
  });
});

describe("a repeated scenario whose repetitions each needed a retry", () => {
  const run = fixtureRun("repeated-flaky-run.ndjson");
  const scenario = scenarioNamed(run, "The order is paid");

  it("passed, and is one scenario", () => {
    expect(run.scenarios).toHaveLength(1);
    expect(scenario.status).toBe("passed");
  });

  it("counts every attempt of every repetition, and says so on the mark, not as one pass on a retry", () => {
    expect(scenario.marks).toEqual([{ kind: "repeated", of: 3, passed: 3, failed: 0, other: 0, attempts: 6 }]);
    expect(attemptsOf(scenario)).toBe(6);
  });

  it("shows the last repetition, when none failed", () => {
    expect(scenario.steps.map((step) => step.status)).toEqual(["passed", "passed"]);
  });
});
