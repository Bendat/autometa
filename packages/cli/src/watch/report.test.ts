import { describe, expect, it } from "vitest";

import type { RuntimeSummary } from "../runtime/types";

import { collectFailedFeatures, reportOf } from "./report";

const summary = (overrides: Partial<RuntimeSummary> = {}): RuntimeSummary => ({
  total: 3,
  passed: 2,
  failed: 1,
  skipped: 0,
  pending: 0,
  inconclusive: 0,
  judgeError: 0,
  budgetExceeded: 0,
  flaky: 0,
  held: 0,
  durationMs: 1,
  success: false,
  scenarios: [],
  ...overrides,
});

const view = (uri: string, status: string) => ({ feature: { uri }, outcome: { status } }) as never;

describe("collectFailedFeatures", () => {
  it("records the feature of a scenario view that failed, and not one that passed", () => {
    const watched = collectFailedFeatures("/project");
    watched.record(view("features/tabs.feature", "failed"));
    watched.record(view("features/bills.feature", "passed"));
    watched.stop();

    expect([...watched.failed]).toEqual(["features/tabs.feature"]);
  });
});

describe("reportOf", () => {
  const ran = ["features/bills.feature", "features/ghost.feature", "features/tabs.feature"];
  const ghost = { uri: "features/ghost.feature", message: "AM2108" } as never;

  it("is the union of the features that failed to load and the ones that failed in a worker", () => {
    const report = reportOf({ ran, failed: new Set(["features/tabs.feature"]), failures: [ghost], summary: summary({ failed: 2, total: 3 }) });
    expect(report.failed).toEqual(["features/ghost.feature", "features/tabs.feature"]);
  });

  it("adds the feature a worker ended on", () => {
    const report = reportOf({
      ran,
      failed: new Set(),
      failures: [ghost],
      summary: summary({ workerFailures: [{ worker: 1, file: "features/tabs.feature", ended: "signal SIGSEGV", error: new Error("ended") }] }),
    });
    expect(report.failed).toEqual(["features/ghost.feature", "features/tabs.feature"]);
  });

  it("blames every feature that ran when a worker ended with no file, or an After hook threw, as far as a rerun can say", () => {
    const ended = reportOf({
      ran,
      failed: new Set(["features/tabs.feature"]),
      failures: [],
      summary: summary({ workerFailures: [{ worker: 1, ended: "exit code 1", error: new Error("ended") }] }),
    });
    expect(ended.failed).toEqual(ran);

    const hook = reportOf({
      ran,
      failed: new Set(["features/tabs.feature"]),
      failures: [],
      summary: summary({ hookFailures: [{ kind: "AfterAll", error: new Error("closed") }] }),
    });
    expect(hook.failed).toEqual(ran);
  });

  it("blames every feature that ran for a failed run with nothing to blame", () => {
    expect(reportOf({ ran, failed: new Set(), failures: [], summary: summary() }).failed).toEqual(ran);
  });

  it("names none for a run that passed", () => {
    expect(reportOf({ ran, failed: new Set(), failures: [], summary: summary({ success: true, failed: 0, passed: 3 }) }).failed).toEqual([]);
  });
});
