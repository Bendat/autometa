import { describe, expect, it } from "vitest";

import { fixtureEnvelopes, fixtureRun, scenarioNamed } from "../__tests__/helpers.js";
import { readRun } from "./ingest.js";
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
    expect(scenario.marks).toEqual([{ kind: "repeated", of: 3, passed: 2, failed: 1, other: 0, attempts: 3, incomplete: false }]);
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
    expect(scenario.marks).toEqual([{ kind: "repeated", of: 3, passed: 3, failed: 0, other: 0, attempts: 6, incomplete: false }]);
    expect(attemptsOf(scenario)).toBe(6);
  });

  it("shows the last repetition, when none failed", () => {
    expect(scenario.steps.map((step) => step.status)).toEqual(["passed", "passed"]);
  });
});

/** The run's envelopes up to and including the nth `testCaseFinished`: a run interrupted between repetitions. */
const interruptedAfter = (name: string, finished: number) => {
  const envelopes = fixtureEnvelopes(name);
  let seen = 0;
  const cut = envelopes.findIndex((envelope) => envelope.testCaseFinished && ++seen === finished);
  return readRun(envelopes.slice(0, cut + 1));
};

describe("a repeated scenario whose run was interrupted between repetitions", () => {
  const run = interruptedAfter("repeated-run.ndjson", 1);
  const scenario = scenarioNamed(run, "The order is paid");

  it("is not passed and not done, though the one repetition that ran passed", () => {
    expect(scenario.done).toBe(false);
    expect(scenario.status).toBe("unknown");
    expect(run.totals.passed).toBe(0);
  });

  it("says how many repetitions ran, as incomplete", () => {
    expect(scenario.marks).toEqual([
      { kind: "repeated", of: 3, passed: 1, failed: 0, other: 0, attempts: 1, incomplete: true },
    ]);
  });

  it("is left out of the history, which records only scenarios that finished", () => {
    expect(toHistoryPoint(run).scenarios).toEqual({});
  });

  it("is still failed when a repetition that ran had failed: that verdict cannot change, but it is not done", () => {
    const failedFirst = interruptedAfter("repeated-run.ndjson", 2);
    const failed = scenarioNamed(failedFirst, "The order is paid");
    expect(failed.status).toBe("failed");
    expect(failed.done).toBe(false);
    expect(failed.marks).toMatchObject([{ kind: "repeated", of: 3, failed: 1, incomplete: true }]);
    expect(toHistoryPoint(failedFirst).scenarios).toEqual({});
  });
});

describe("a complete repeated stream", () => {
  it("is done, and not marked incomplete", () => {
    const run = fixtureRun("repeated-run.ndjson");
    expect(scenarioNamed(run, "The order is paid").done).toBe(true);
    expect(scenarioNamed(run, "The order is paid").marks).toMatchObject([{ kind: "repeated", incomplete: false }]);
  });
});

describe("a repeated scenario that a skipped repetition ended early", () => {
  // The first repetition's record says skipped, as the executor writes when a step skips the scenario, and the rest never ran.
  const envelopes = fixtureEnvelopes("repeated-run.ndjson");
  let seen = 0;
  const cut = envelopes.findIndex((envelope) => envelope.testCaseFinished && ++seen === 1);
  const skipped = readRun(
    envelopes.slice(0, cut + 1).map((envelope) =>
      envelope.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json"
        ? {
            attachment: {
              ...envelope.attachment,
              body: envelope.attachment.body.replace('"passed"', '"skipped"'),
            },
          }
        : envelope
    )
  );
  const scenario = scenarioNamed(skipped, "The order is paid");

  it("is done and skipped, not incomplete: the early stop is intended", () => {
    expect(scenario.done).toBe(true);
    expect(scenario.status).toBe("skipped");
    expect(scenario.marks).toMatchObject([{ kind: "repeated", of: 3, other: 1, incomplete: false }]);
  });
});

/** The run's envelopes up to and including the nth `testCaseStarted`: a run that stopped inside that repetition. */
const stoppedInside = (name: string, started: number) => {
  const envelopes = fixtureEnvelopes(name);
  let seen = 0;
  const cut = envelopes.findIndex((envelope) => envelope.testCaseStarted && ++seen === started);
  return readRun(envelopes.slice(0, cut + 1));
};

describe("a repeated scenario whose run stopped inside a repetition", () => {
  it("is not done when it stopped inside the last planned one, though an earlier one failed", () => {
    const run = stoppedInside("repeated-run.ndjson", 3);
    const scenario = scenarioNamed(run, "The order is paid");
    expect(scenario.status).toBe("failed");
    expect(scenario.done).toBe(false);
    expect(scenario.marks).toEqual([
      { kind: "repeated", of: 3, passed: 1, failed: 1, other: 0, attempts: 3, incomplete: true },
    ]);
    expect(toHistoryPoint(run).scenarios).toEqual({});
  });

  it("is not passed, nor done, when the repetitions that finished all passed", () => {
    const run = stoppedInside("repeated-run.ndjson", 2);
    const scenario = scenarioNamed(run, "The order is paid");
    expect(scenario.status).toBe("unknown");
    expect(scenario.done).toBe(false);
    expect(scenario.marks).toMatchObject([{ kind: "repeated", of: 3, passed: 1, failed: 0, incomplete: true }]);
  });

  it("is not done when it stopped inside a retry of a repetition (the earlier attempt will be retried)", () => {
    const run = stoppedInside("repeated-flaky-run.ndjson", 3);
    const scenario = scenarioNamed(run, "The order is paid");
    expect(scenario.done).toBe(false);
    expect(scenario.status).toBe("unknown");
    expect(scenario.marks).toMatchObject([{ kind: "repeated", of: 3, incomplete: true }]);
    expect(toHistoryPoint(run).scenarios).toEqual({});
  });

  it("is not done when it stopped between an attempt that will be retried and its retry", () => {
    const envelopes = fixtureEnvelopes("repeated-flaky-run.ndjson");
    let seen = 0;
    const cut = envelopes.findIndex((envelope) => envelope.testCaseFinished && ++seen === 3);
    const scenario = scenarioNamed(readRun(envelopes.slice(0, cut + 1)), "The order is paid");
    expect(scenario.done).toBe(false);
    expect(scenario.status).toBe("unknown");
  });
});
