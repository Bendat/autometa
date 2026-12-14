import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it } from "vitest";
import type { Envelope } from "@cucumber/messages";

import { FEATURE_UNREADABLE_WARNING_CODE, FINISH_FAILED_WARNING_CODE, parseNdjson, MemorySink, startMessagesFormatter } from "../index.js";
import { META, mapRun } from "./fixtures.js";
import { Clock, Script, failure, picklesOf } from "./script.js";

const URI = "features/ordering.feature";
const SOURCE = `Feature: Ordering coffee
  Scenario: Order a single espresso
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

const statuses = (envelopes: readonly Envelope[]) =>
  envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult.status] : []));

describe("pending scenarios", () => {
  it("marks only the step that raised Pending, and keeps the steps after it skipped", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .step(1, { status: "skipped" })
      .step(2, { status: "skipped" })
      .scenarioCompleted({ status: "pending", result: { status: "pending", reason: "waiting for the menu" } }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    expect(statuses(envelopes)).toEqual(["PASSED", "PENDING", "SKIPPED"]);
    const pending = envelopes.find((e) => e.testStepFinished?.testStepResult.status === "PENDING");
    expect(pending?.testStepFinished?.testStepResult.message).toBe("waiting for the menu");
  });

  afterEach(() => clearSecrets());

  it("redacts the pending reason in the outcome attachment", () => {
    registerSecrets({ SERVICE_TOKEN: "SECRET-TOKEN" });
    const [pickle] = picklesOf(URI, SOURCE);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .step(1, { status: "skipped" })
      .step(2, { status: "skipped" })
      .scenarioCompleted({ status: "pending", error: Object.assign(new Error("pending"), { reason: "needs SECRET-TOKEN" }) }).events;

    const envelopes = mapRun({
      sources: { [URI]: SOURCE },
      events,
    });

    const outcome = envelopes.find((e) => e.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json");
    expect(outcome?.attachment?.body).not.toContain("SECRET-TOKEN");
    expect(JSON.parse(outcome?.attachment?.body ?? "{}")).toEqual({ version: 1, status: "pending", reason: "needs ‹SERVICE_TOKEN›" });
    expect(JSON.stringify(envelopes)).not.toContain("SECRET-TOKEN");
  });
});

describe("hooks that first run on a later attempt", () => {
  it("writes a revised test case that includes them", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const clock = new Clock();
    const first = new Script(pickle!, clock)
      .featureStarted()
      .scenarioStarted()
      .step(0, { status: "failed", error: failure("closed") })
      .scenarioCompleted({ status: "failed" }).events;
    const second = new Script(pickle!, clock)
      .scenarioStarted()
      .step(0)
      .step(1)
      .hook("afterStep", { hookId: "h-after", step: 1, status: "failed", error: failure("audit failed") })
      .scenarioCompleted({ status: "failed" }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events: [...first, ...second] });

    const cases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    expect(cases).toHaveLength(2);
    expect(cases[0]?.testSteps.some((step) => step.hookId === "h-after")).toBe(false);
    expect(cases[1]?.testSteps.some((step) => step.hookId === "h-after")).toBe(true);
    const started = envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted] : []));
    expect(started.map((s) => s.testCaseId)).toEqual([cases[0]?.id, cases[1]?.id]);
    const failed = envelopes.filter((e) => e.testStepFinished?.testStepResult.status === "FAILED");
    expect(failed).toHaveLength(2);
  });
});

describe("an ordinary retry", () => {
  it("reuses the test step ids of the test case it refers to", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const clock = new Clock();
    const attempt = (script: Script) =>
      script.scenarioStarted().step(0).step(1, { status: "failed", error: failure("x") }).scenarioCompleted({ status: "failed" }).events;
    const events = [
      ...attempt(new Script(pickle!, clock).featureStarted()),
      ...attempt(new Script(pickle!, clock)),
    ];

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    const cases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    expect(cases).toHaveLength(1);
    const known = new Set(cases[0]?.testSteps.map((step) => step.id));
    const referenced = envelopes.flatMap((e) =>
      e.testStepStarted ? [e.testStepStarted.testStepId] : e.testStepFinished ? [e.testStepFinished.testStepId] : []
    );
    expect(referenced.length).toBeGreaterThan(0);
    expect(referenced.every((id) => known.has(id))).toBe(true);
  });
});

describe("failures outside steps and hooks", () => {
  it("reports a disposal error after passing steps on a synthetic failing hook", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .step(1)
      .step(2)
      .scenarioCompleted({ status: "passed", error: failure("world dispose failed") }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    expect(statuses(envelopes)).toEqual(["PASSED", "PASSED", "PASSED", "FAILED"]);
    const last = envelopes.filter((e) => e.testStepFinished).at(-1);
    expect(last?.testStepFinished?.testStepResult.message).toContain("world dispose failed");
  });

  it("reports a world that would not build, with every step skipped", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .scenarioCompleted({ status: "failed", error: failure("world factory threw") }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    expect(statuses(envelopes)).toEqual(["SKIPPED", "SKIPPED", "SKIPPED", "FAILED"]);
  });

  it("does not add a failing step when a step already failed", () => {
    const [pickle] = picklesOf(URI, SOURCE);
    const error = failure("boom");
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0, { status: "failed", error })
      .scenarioCompleted({ status: "failed", error }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    expect(statuses(envelopes)).toEqual(["FAILED", "SKIPPED", "SKIPPED"]);
  });
});

describe("outline rows that differ only in a data table", () => {
  const OUTLINE = `Feature: Rounds
  Scenario Outline: Order a round
    When I order the round:
      | drink   | count |
      | <drink> | 1     |

    Examples:
      | drink    |
      | espresso |
      | latte    |
`;
  it("matches each executed row to the Cucumber pickle with the same table, whatever the order", () => {
    const uri = "features/rounds.feature";
    const pickles = picklesOf(uri, OUTLINE);
    const clock = new Clock();
    const events = [pickles[1]!, pickles[0]!].flatMap((pickle, index) => {
      const script = new Script(pickle, clock);
      if (index === 0) script.featureStarted();
      return script.scenarioStarted().step(0).scenarioCompleted({ status: "passed" }).events;
    });

    const envelopes = mapRun({ sources: { [uri]: OUTLINE }, events });

    const cucumberPickles = envelopes.flatMap((e) => (e.pickle ? [e.pickle] : []));
    const latte = cucumberPickles.find((p) => p.steps[0]?.argument?.dataTable?.rows[1]?.cells[0]?.value === "latte");
    const cases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    expect(cases[0]?.pickleId).toBe(latte?.id);
    expect(cucumberPickles).toHaveLength(2);
  });
});

describe("an unreadable feature file", () => {
  it("warns with a stable code", () => {
    const warnings: string[] = [];
    const [pickle] = picklesOf(URI, SOURCE);
    mapRun({
      sources: {},
      events: new Script(pickle!).featureStarted().scenarioStarted().scenarioCompleted({ status: "passed" }).events,
      mapper: { readSource: () => undefined, onWarning: (message) => warnings.push(message) },
    });
    expect(FEATURE_UNREADABLE_WARNING_CODE).toBe("AM3105");
    expect(warnings[0]?.startsWith("AM3105: Could not read the feature file ")).toBe(true);
  });
});

describe("finishing the stream", () => {
  it("warns instead of throwing when the final write fails, and still closes the sink", () => {
    const warnings: string[] = [];
    let closed = 0;
    let writes = 0;
    const sink = {
      path: "reports/run.ndjson",
      write() {
        writes += 1;
        if (writes > 1) throw new Error("no space left on device");
      },
      close() {
        closed += 1;
      },
    };
    const formatter = startMessagesFormatter({
      sink,
      meta: META,
      readSource: () => undefined,
      onWarning: (message) => warnings.push(message),
    });

    expect(() => formatter.finish({ success: true })).not.toThrow();
    formatter.finish({ success: true });

    expect(closed).toBe(1);
    expect(warnings.join("\n")).toContain("no space left on device");
    expect(FINISH_FAILED_WARNING_CODE).toBe("AM3106");
    expect(warnings.every((warning) => warning.startsWith("AM3106: Could not write the end of the Messages stream "))).toBe(true);
    expect(warnings[0]).toContain('"reports/run.ndjson"');
  });

  it("still writes the end of the stream when nothing fails", () => {
    const sink = new MemorySink();
    const formatter = startMessagesFormatter({ sink, meta: META, readSource: () => undefined });
    formatter.finish({ success: true });
    expect(parseNdjson(sink.envelopes.map((e) => JSON.stringify(e)).join("\n")).at(-1)?.testRunFinished?.success).toBe(true);
  });
  it("redacts a quarantine entry's free text in the outcome attachment", () => {
    registerSecrets({ SERVICE_TOKEN: "SECRET-TOKEN" });
    const [pickle] = picklesOf(URI, SOURCE);
    const events = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .step(1)
      .step(2)
      .scenarioCompleted({
        status: "passed",
        outcome: {
          status: "passed",
          attempts: 1,
          quarantine: {
            state: "passed",
            reason: "retry with SECRET-TOKEN first",
            owner: "till-team",
            since: "2026-12-01",
            issue: "https://tracker.example/TILL-9?key=SECRET-TOKEN",
          },
        },
      }).events;

    const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });

    const outcome = envelopes.find((e) => e.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json");
    expect(JSON.parse(outcome?.attachment?.body ?? "{}").quarantine).toEqual({
      state: "passed",
      reason: "retry with ‹SERVICE_TOKEN› first",
      owner: "till-team",
      since: "2026-12-01",
      issue: "https://tracker.example/TILL-9?key=‹SERVICE_TOKEN›",
    });
    expect(JSON.stringify(envelopes)).not.toContain("SECRET-TOKEN");
  });
});
