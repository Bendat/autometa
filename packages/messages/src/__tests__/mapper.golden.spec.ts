import { describe, expect, it } from "vitest";

import {
  ACTIVITY_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  activityAttachment,
  assertionAttachment,
  type ActivityRecord,
  type AssertionRecord,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  SCENARIO_OUTCOME_SCHEMA,
  type DefinitionCatalogue,
} from "../index.js";
import { assertValidRecord, recordsOf } from "../testing/index.js";
import { expectGolden, kindsOf, mapRun } from "./fixtures.js";
import { Clock, Script, failure, picklesOf } from "./script.js";

const CATALOGUE: DefinitionCatalogue = {
  steps: [
    { id: "def-open", expression: "the coffee bar is open", uri: "src/steps/bar.steps.ts", line: 4 },
    { id: "def-order", expression: "I order {int} {word}", uri: "src/steps/bar.steps.ts", line: 8 },
    { id: "def-total", expression: /^the order total is (.*)$/, uri: "src/steps/bar.steps.ts", line: 12 },
  ],
  hooks: [
    { id: "hook-seed", kind: "beforeScenario", name: "seed the till", uri: "src/hooks.ts", line: 3 },
    { id: "hook-clean", kind: "afterScenario", name: "empty the till", uri: "src/hooks.ts", line: 9 },
  ],
  parameterTypes: [{ name: "price", regularExpressions: ["\\d+\\.\\d{2}"], uri: "src/types.ts", line: 2 }],
};

const PASSING = `Feature: Ordering coffee
  Customers order drinks at the counter.

  Background:
    Given the coffee bar is open

  Scenario: Order a single espresso
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

describe("a passing scenario", () => {
  it("maps to a test case with the background step first", async () => {
    const [pickle] = picklesOf("features/ordering.feature", PASSING);
    const clock = new Clock();
    const script = new Script(pickle!, clock)
      .featureStarted()
      .scenarioStarted()
      .step(0, { durationMs: 3, definitionId: "def-open" })
      .step(1, { durationMs: 12, definitionId: "def-order" })
      .step(2, { durationMs: 1, definitionId: "def-total" })
      .scenarioCompleted({ status: "passed", durationMs: 20 })
      .featureCompleted();

    const envelopes = mapRun({
      sources: { "features/ordering.feature": PASSING },
      events: script.events,
      catalogue: CATALOGUE,
    });

    await expectGolden("passing-scenario", envelopes);
    expect(kindsOf(envelopes)).toEqual([
      "meta",
      "source",
      "gherkinDocument",
      "pickle",
      "stepDefinition",
      "stepDefinition",
      "stepDefinition",
      "hook",
      "hook",
      "parameterType",
      "testRunStarted",
      "testCase",
      "testCaseStarted",
      "testStepStarted",
      "testStepFinished",
      "testStepStarted",
      "testStepFinished",
      "testStepStarted",
      "testStepFinished",
      "testCaseFinished",
      "testRunFinished",
    ]);
  });
});

describe("a failing scenario", () => {
  it("fails the step with its exception and skips the steps after it", async () => {
    const [pickle] = picklesOf("features/ordering.feature", PASSING);
    const failure = new TypeError("The order total is 3.00 EUR, expected 2.50 EUR");
    failure.stack = "TypeError: The order total is 3.00 EUR, expected 2.50 EUR\n    at orderTotal (src/steps/bar.steps.ts:12:9)";
    const script = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0, { durationMs: 3, definitionId: "def-open" })
      .step(1, { status: "failed", durationMs: 8, error: failure, definitionId: "def-order" })
      .skipped(2, "def-total")
      .scenarioCompleted({ status: "failed", durationMs: 14, error: failure })
      .featureCompleted();

    const envelopes = mapRun({
      sources: { "features/ordering.feature": PASSING },
      events: script.events,
      catalogue: CATALOGUE,
      success: false,
    });

    await expectGolden("failing-scenario", envelopes);
    const results = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult] : []));
    expect(results.map((r) => r.status)).toEqual(["PASSED", "FAILED", "SKIPPED"]);
    expect(results[1]?.exception).toMatchObject({ type: "TypeError" });
    expect(envelopes.at(-1)?.testRunFinished?.success).toBe(false);
  });
});

describe("a scenario outline with examples", () => {
  const OUTLINE = `Feature: Sizes
  Scenario Outline: Order a <size> latte
    When I order 1 <size> latte
    Then the order total is <total> EUR

    Examples: Everyday sizes
      | size  | total |
      | small | 3.00  |
      | large | 4.50  |
`;

  it("writes one test case per row, tied to the row's pickle", async () => {
    const pickles = picklesOf("features/sizes.feature", OUTLINE);
    expect(pickles).toHaveLength(2);
    const clock = new Clock();
    const events = [
      ...new Script(pickles[0]!, clock).featureStarted().scenarioStarted().step(0).step(1).scenarioCompleted({ status: "passed" }).events,
      ...new Script(pickles[1]!, clock).scenarioStarted().step(0).step(1, { status: "failed", error: failure("boom") }).scenarioCompleted({ status: "failed" }).featureCompleted().events,
    ];

    const envelopes = mapRun({ sources: { "features/sizes.feature": OUTLINE }, events, success: false });

    await expectGolden("scenario-outline", envelopes);
    const cases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    const cucumberPickles = envelopes.flatMap((e) => (e.pickle ? [e.pickle] : []));
    expect(cucumberPickles.map((p) => p.name)).toEqual(["Order a small latte", "Order a large latte"]);
    expect(cases.map((c) => c.pickleId)).toEqual(cucumberPickles.map((p) => p.id));
  });
});

describe("hooks", () => {
  it("maps scenario, step and feature hooks to the matching Messages hook types", async () => {
    const [pickle] = picklesOf("features/ordering.feature", PASSING);
    const script = new Script(pickle!)
      .featureStarted()
      .featureHook("beforeFeature", { hookId: "hook-open-bar", name: "open the bar", durationMs: 4 })
      .scenarioStarted()
      .hook("beforeScenario", { hookId: "hook-seed", name: "seed the till", durationMs: 2 })
      .hook("beforeStep", { hookId: "hook-trace", name: "trace the step", step: 0 })
      .step(0, { durationMs: 3, definitionId: "def-open" })
      .hook("afterStep", { hookId: "hook-trace-end", name: "close the trace", step: 0 })
      .hook("beforeStep", { hookId: "hook-trace", name: "trace the step", step: 1 })
      .step(1, { durationMs: 5, definitionId: "def-order" })
      .hook("afterStep", { hookId: "hook-trace-end", name: "close the trace", step: 1 })
      .step(2, { durationMs: 1, definitionId: "def-total" })
      .hook("afterScenario", { hookId: "hook-clean", name: "empty the till", status: "failed", durationMs: 6, error: failure("the till is locked") })
      .scenarioCompleted({ status: "failed" })
      .featureHook("afterFeature", { hookId: "hook-close-bar", name: "close the bar" })
      .featureCompleted();

    const envelopes = mapRun({
      sources: { "features/ordering.feature": PASSING },
      events: script.events,
      catalogue: CATALOGUE,
      success: false,
    });

    await expectGolden("hooks", envelopes);
    const types = envelopes.flatMap((e) => (e.hook ? [[e.hook.id, e.hook.type]] : []));
    expect(Object.fromEntries(types)).toEqual({
      "hook-seed": "BEFORE_TEST_CASE",
      "hook-clean": "AFTER_TEST_CASE",
      "hook-open-bar": "BEFORE_TEST_RUN",
      "hook-trace": "BEFORE_TEST_STEP",
      "hook-trace-end": "AFTER_TEST_STEP",
      "hook-close-bar": "AFTER_TEST_RUN",
    });
    const testCase = envelopes.find((e) => e.testCase)?.testCase;
    expect(testCase?.testSteps.map((s) => s.hookId ?? "step")).toEqual([
      "hook-seed",
      "hook-trace",
      "step",
      "hook-trace-end",
      "hook-trace",
      "step",
      "hook-trace-end",
      "step",
      "hook-clean",
    ]);
    expect(envelopes.filter((e) => e.testRunHookStarted)).toHaveLength(2);
    const failedHook = envelopes.find(
      (e) => e.testStepFinished?.testStepResult.status === "FAILED"
    )?.testStepFinished;
    expect(failedHook?.testStepResult.exception?.message).toBe("the till is locked");
  });
});

describe("a data table and a doc string", () => {
  const ARGUMENTS = `Feature: Rounds
  Scenario: Order a round for the office
    Given the coffee bar is open
    When the office orders:
      | drink     | quantity |
      | flat white | 4       |
      | espresso  | 2        |
    Then the receipt reads:
      """text/plain
      4 x flat white
      2 x espresso
      """
`;

  it("carries both arguments on the Cucumber pickle, from the source", async () => {
    const [pickle] = picklesOf("features/rounds.feature", ARGUMENTS);
    expect(pickle?.steps[1]?.dataTable).toBeDefined();
    expect(pickle?.steps[2]?.docString).toBeDefined();
    const script = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .step(1)
      .step(2)
      .scenarioCompleted({ status: "passed" })
      .featureCompleted();

    const envelopes = mapRun({ sources: { "features/rounds.feature": ARGUMENTS }, events: script.events });

    await expectGolden("table-and-docstring", envelopes);
    const cucumberPickle = envelopes.find((e) => e.pickle)?.pickle;
    expect(cucumberPickle?.steps[1]?.argument?.dataTable?.rows).toHaveLength(3);
    expect(cucumberPickle?.steps[2]?.argument?.docString).toMatchObject({
      mediaType: "text/plain",
      content: "4 x flat white\n2 x espresso",
    });
  });
});

describe("skipped and pending scenarios", () => {
  const SKIPPING = `Feature: Closing time
  Scenario: Excluded by the tag filter
    Given the coffee bar is open

  @skip
  Scenario: Parked for later
    Given the coffee bar is open

  Scenario: Marked skip in code
    Given the coffee bar is open

  Scenario: Not decided yet
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

  it("writes every step as skipped, with the reason as an Autometa record", async () => {
    const pickles = picklesOf("features/closing.feature", SKIPPING);
    const clock = new Clock();
    const reasons = ["tag-filter", "skip-tag", "skip-mode"] as const;
    const events = [
      ...new Script(pickles[0]!, clock).featureStarted().events,
      ...pickles.slice(0, 3).flatMap((pickle, index) =>
        new Script(pickle, clock)
          .scenarioStarted()
          .scenarioCompleted({ status: "skipped", reason: reasons[index]!, durationMs: 0 }).events
      ),
      ...new Script(pickles[3]!, clock)
        .scenarioStarted()
        .step(0)
        .step(1, { status: "skipped" })
        // The executor also reports the steps after the pending one, as skipped.
        .step(2, { status: "skipped" })
        // `Pending(reason)` is recorded on the execution result, not as an error.
        .scenarioCompleted({ status: "pending", result: { status: "pending", reason: "waiting for the new menu" } }).events,
      ...new Script(pickles[3]!, clock).featureCompleted().events,
    ];

    const envelopes = mapRun({ sources: { "features/closing.feature": SKIPPING }, events });

    await expectGolden("skipped-and-pending", envelopes);
    const outcomes = envelopes.flatMap((e) =>
      e.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json"
        ? [JSON.parse(e.attachment.body)]
        : []
    );
    expect(outcomes).toEqual([
      { version: 1, status: "skipped", reason: "tag-filter" },
      { version: 1, status: "skipped", reason: "skip-tag" },
      { version: 1, status: "skipped", reason: "skip-mode" },
      { version: 1, status: "pending", reason: "waiting for the new menu" },
    ]);
    // What the mapper writes is what the schema it publishes describes (D-55 item 4).
    const written = recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written).toHaveLength(4);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
    const statuses = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult.status] : []));
    expect(statuses).toEqual([
      "SKIPPED",
      "SKIPPED",
      "SKIPPED",
      "PASSED",
      "PENDING",
      "SKIPPED",
    ]);
  });
});

describe("a scenario that ended with no verdict", () => {
  const GRADED = `Feature: Grading answers
  Scenario: The judge abstains
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR

  Scenario: The judge is down
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR

  Scenario: The token budget runs out
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

  it("fails the step that ended it and skips the rest, and says the status in the Autometa record", async () => {
    const pickles = picklesOf("features/grading.feature", GRADED);
    const clock = new Clock();
    const ended = [
      ["inconclusive", "the judge abstained"],
      ["judge-error", "the judge returned no verdict"],
      ["budget-exceeded", "the token budget ran out"],
    ] as const;
    const events = [
      ...new Script(pickles[0]!, clock).featureStarted().events,
      ...pickles.flatMap((pickle, index) => {
        const [status, reason] = ended[index]!;
        const signal = failure(`${status}: ${reason}`, "ScenarioEndSignal");
        return new Script(pickle, clock)
          .scenarioStarted()
          .step(0, { durationMs: 2, definitionId: "def-open" })
          .step(1, { status: "failed", durationMs: 5, error: signal, definitionId: "def-order" })
          .skipped(2, "def-total")
          .scenarioCompleted({
            status,
            durationMs: 9,
            error: signal,
            result: { status, reason },
            outcome: { status, attempts: 1 },
          }).events;
      }),
      ...new Script(pickles[0]!, clock).featureCompleted().events,
    ];

    const envelopes = mapRun({
      sources: { "features/grading.feature": GRADED },
      events,
      catalogue: CATALOGUE,
      success: false,
    });

    await expectGolden("no-verdict-statuses", envelopes);
    const results = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult] : []));
    // Cucumber has no such status: the step that ended the scenario is FAILED, the steps after it are SKIPPED.
    expect(results.map((result) => result.status)).toEqual([
      "PASSED",
      "FAILED",
      "SKIPPED",
      "PASSED",
      "FAILED",
      "SKIPPED",
      "PASSED",
      "FAILED",
      "SKIPPED",
    ]);
    expect(results[1]?.message).toContain("inconclusive: the judge abstained");
    const written = recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([
      { version: 1, status: "inconclusive", reason: "the judge abstained" },
      { version: 1, status: "judge-error", reason: "the judge returned no verdict" },
      { version: 1, status: "budget-exceeded", reason: "the token budget ran out" },
    ]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
    // Each scenario's attempt is told from the record, not from a status Cucumber lacks.
    expect(envelopes.flatMap((e) => (e.testRunFinished ? [e.testRunFinished.success] : []))).toEqual([false]);
  });
});

describe("a scenario a quarantine entry holds", () => {
  const HELD = `Feature: Ordering coffee
  Scenario: The till drops the second sale
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

  const entry = { reason: "The till drops the second sale", owner: "till-team", since: "2026-12-01", issue: "TILL-9" };

  const run = (outcome: { readonly status: "failed" | "passed"; readonly state: "held" | "passed"; readonly flaky?: true }) => {
    const [pickle] = picklesOf("features/held.feature", HELD);
    const clock = new Clock();
    const failed = failure("the till dropped the sale");
    const script = new Script(pickle!, clock)
      .featureStarted()
      .scenarioStarted()
      .step(0, { durationMs: 2, definitionId: "def-open" });
    if (outcome.status === "failed" && outcome.state === "held") {
      script
        .step(1, { status: "failed", durationMs: 5, error: failed, definitionId: "def-order" })
        .skipped(2, "def-total")
        .scenarioCompleted({
          status: "failed",
          durationMs: 9,
          error: failed,
          outcome: { status: "failed", attempts: 1, quarantine: { state: "held", ...entry } },
        });
    } else {
      script
        .step(1, { durationMs: 5, definitionId: "def-order" })
        .step(2, { durationMs: 1, definitionId: "def-total" })
        .scenarioCompleted({
          status: "passed",
          durationMs: 8,
          outcome: {
            status: "passed",
            attempts: outcome.flaky ? 2 : 1,
            ...(outcome.flaky ? { flaky: true as const } : {}),
            quarantine: { state: outcome.state, ...entry },
          },
        });
    }
    script.featureCompleted();
    return mapRun({
      sources: { "features/held.feature": HELD },
      events: script.events,
      catalogue: CATALOGUE,
      // The run's verdict is the exit code's, and a held scenario does not fail it.
      success: true,
    });
  };

  it("keeps the failed step FAILED, and the run succeeded", async () => {
    const envelopes = run({ status: "failed", state: "held" });

    await expectGolden("quarantine-held", envelopes);
    const results = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult.status] : []));
    expect(results).toEqual(["PASSED", "FAILED", "SKIPPED"]);
    expect(envelopes.flatMap((e) => (e.testRunFinished ? [e.testRunFinished.success] : []))).toEqual([true]);
  });

  it("says in the Autometa record that the entry held it, with the entry's facts", () => {
    const written = recordsOf(run({ status: "failed", state: "held" }), SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([
      { version: 1, status: "failed", quarantine: { state: "held", ...entry } },
    ]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
  });

  it("says in the record that an entry holds nothing when the scenario passed (AM7005)", () => {
    const written = recordsOf(run({ status: "passed", state: "passed" }), SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([
      { version: 1, status: "passed", quarantine: { state: "passed", ...entry } },
    ]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
  });

  it("keeps flaky and the entry together when the scenario passed only after a retry", () => {
    const written = recordsOf(run({ status: "passed", state: "held", flaky: true }), SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([
      { version: 1, status: "passed", attempts: 2, flaky: true, quarantine: { state: "held", ...entry } },
    ]);
  });
});

describe("a scenario that passed on a retry", () => {
  const FLAKY = `Feature: Ordering coffee
  Scenario: The till is slow now and then
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

  const run = (options: { readonly passOnRetry: boolean }) => {
    const [pickle] = picklesOf("features/flaky.feature", FLAKY);
    const clock = new Clock();
    const failed = failure("the till did not answer");
    const script = new Script(pickle!, clock)
      .featureStarted()
      .scenarioStarted()
      .step(0, { durationMs: 2, definitionId: "def-open" })
      .step(1, { status: "failed", durationMs: 5, error: failed, definitionId: "def-order" })
      .skipped(2, "def-total")
      .scenarioCompleted({ status: "failed", durationMs: 9, error: failed, attempt: 0, willBeRetried: true })
      .scenarioStarted()
      .step(0, { durationMs: 2, definitionId: "def-open" })
      .step(1, options.passOnRetry ? { durationMs: 5, definitionId: "def-order" } : { status: "failed", durationMs: 5, error: failed, definitionId: "def-order" });
    if (options.passOnRetry) {
      script
        .step(2, { durationMs: 1, definitionId: "def-total" })
        .scenarioCompleted({
          status: "passed",
          durationMs: 8,
          attempt: 1,
          willBeRetried: false,
          outcome: { status: "passed", attempts: 2, flaky: true },
        });
    } else {
      script.skipped(2, "def-total").scenarioCompleted({
        status: "failed",
        durationMs: 9,
        error: failed,
        attempt: 1,
        willBeRetried: false,
        outcome: { status: "failed", attempts: 2 },
      });
    }
    script.featureCompleted();
    return mapRun({
      sources: { "features/flaky.feature": FLAKY },
      events: script.events,
      catalogue: CATALOGUE,
      success: options.passOnRetry,
    });
  };

  it("is one test case with two attempts: the first FAILED and to be retried, the second PASSED", async () => {
    const envelopes = run({ passOnRetry: true });

    await expectGolden("flaky-scenario", envelopes);
    expect(envelopes.filter((e) => e.testCase)).toHaveLength(1);
    expect(envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted.attempt] : []))).toEqual([0, 1]);
    expect(envelopes.flatMap((e) => (e.testCaseFinished ? [e.testCaseFinished.willBeRetried] : []))).toEqual([
      true,
      false,
    ]);
    const results = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult.status] : []));
    expect(results).toEqual(["PASSED", "FAILED", "SKIPPED", "PASSED", "PASSED", "PASSED"]);
  });

  it("says in the Autometa record that the scenario is flaky, once, on the passing attempt", () => {
    const envelopes = run({ passOnRetry: true });
    const written = recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([{ version: 1, status: "passed", attempts: 2, flaky: true }]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
    // The record is on the second attempt's `testCaseStarted`, the one whose event carries the outcome.
    const starts = envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted] : []));
    const attachment = envelopes.find((e) => e.attachment?.mediaType === SCENARIO_OUTCOME_MEDIA_TYPE)?.attachment;
    expect(attachment?.testCaseStartedId).toBe(starts[1]?.id);
  });

  it("is not flaky, and has no record, when every attempt fails: willBeRetried is true, then false", () => {
    const envelopes = run({ passOnRetry: false });
    expect(recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE)).toEqual([]);
    expect(envelopes.flatMap((e) => (e.testCaseFinished ? [e.testCaseFinished.willBeRetried] : []))).toEqual([
      true,
      false,
    ]);
    expect(envelopes.flatMap((e) => (e.testRunFinished ? [e.testRunFinished.success] : []))).toEqual([false]);
  });

  it("numbers the attempts from the events when they say, and counts them when they do not", () => {
    const [pickle] = picklesOf("features/flaky.feature", FLAKY);
    const clock = new Clock();
    const events = [
      ...new Script(pickle!, clock).featureStarted().events,
      // A host process that only saw the second attempt: the executor numbered it, so the stream says 1.
      ...new Script(pickle!, clock)
        .scenarioStarted()
        .step(0)
        .step(1)
        .step(2)
        .scenarioCompleted({ status: "passed", attempt: 1, willBeRetried: false }).events,
      ...new Script(pickle!, clock).featureCompleted().events,
    ];
    const envelopes = mapRun({ sources: { "features/flaky.feature": FLAKY }, events, catalogue: CATALOGUE });
    expect(envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted.attempt] : []))).toEqual([1]);
  });
});

describe("a scenario repeated three times", () => {
  const REPEATED = `Feature: Ordering coffee
  Scenario: The till rings up a sale
    Given the coffee bar is open
    When I order 1 espresso
    Then the order total is 2.50 EUR
`;

  /** Each repetition's attempts, as `passed`/`failed` lists: `[["failed", "passed"], ["passed"]]` is a retry, then a clean pass. */
  const run = (repetitions: ReadonlyArray<ReadonlyArray<"passed" | "failed">>, options: { readonly startedSaysRepeat?: boolean } = {}) => {
    const [pickle] = picklesOf("features/repeated.feature", REPEATED);
    const clock = new Clock();
    const failed = failure("the till did not answer");
    const script = new Script(pickle!, clock).featureStarted();
    const of = repetitions.length;
    const retries = repetitions.some((attempts) => attempts.length > 1);
    const ended: Array<"passed" | "failed"> = [];
    let attemptsInAll = 0;
    repetitions.forEach((attempts, index) => {
      attempts.forEach((status, attempt) => {
        const last = attempt === attempts.length - 1;
        const position = { ...(retries ? { attempt } : {}), repeat: { index, of } };
        script
          .scenarioStarted(options.startedSaysRepeat === false ? undefined : position)
          .step(0, { durationMs: 2, definitionId: "def-open" })
          .step(1, status === "passed" ? { durationMs: 5, definitionId: "def-order" } : { status: "failed", durationMs: 5, error: failed, definitionId: "def-order" });
        if (status === "passed") {
          script.step(2, { durationMs: 1, definitionId: "def-total" });
        } else {
          script.skipped(2, "def-total");
        }
        attemptsInAll += 1;
        if (last) {
          ended.push(status);
        }
        const final = last && index === of - 1;
        const passed = ended.filter((result) => result === "passed").length;
        const failedCount = ended.length - passed;
        script.scenarioCompleted({
          status,
          durationMs: 8,
          ...(status === "failed" ? { error: failed } : {}),
          ...position,
          ...(retries ? { willBeRetried: !last && status === "failed" } : {}),
          ...(final
            ? {
                outcome: {
                  status: failedCount > 0 ? "failed" : "passed",
                  attempts: attemptsInAll,
                  ...(failedCount === 0 && attemptsInAll > of ? { flaky: true as const } : {}),
                  repeat: { of, passed, failed: failedCount, other: 0 },
                },
              }
            : {}),
        });
      });
    });
    script.featureCompleted();
    return mapRun({
      sources: { "features/repeated.feature": REPEATED },
      events: script.events,
      catalogue: CATALOGUE,
      success: !ended.includes("failed"),
    });
  };

  it("is one test case for each repetition, all with the scenario's pickle", async () => {
    const envelopes = run([["passed"], ["failed"], ["passed"]]);

    await expectGolden("repeated-scenario", envelopes);
    const cases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));
    expect(cases).toHaveLength(3);
    expect(new Set(cases.map((testCase) => testCase.pickleId)).size).toBe(1);
    expect(new Set(cases.map((testCase) => testCase.id)).size).toBe(3);
    // The test steps of one repetition are not the test steps of another.
    expect(new Set(cases.flatMap((testCase) => testCase.testSteps.map((step) => step.id))).size).toBe(9);
    expect(envelopes.filter((e) => e.pickle)).toHaveLength(1);
    const starts = envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted] : []));
    expect(starts.map((started) => started.testCaseId)).toEqual(cases.map((testCase) => testCase.id));
    // A repetition is not an attempt: each is the first attempt of its own test case, and none is retried.
    expect(starts.map((started) => started.attempt)).toEqual([0, 0, 0]);
    expect(envelopes.flatMap((e) => (e.testCaseFinished ? [e.testCaseFinished.willBeRetried] : []))).toEqual([
      false,
      false,
      false,
    ]);
    const results = envelopes.flatMap((e) => (e.testStepFinished ? [e.testStepFinished.testStepResult.status] : []));
    expect(results).toEqual(["PASSED", "PASSED", "PASSED", "PASSED", "FAILED", "SKIPPED", "PASSED", "PASSED", "PASSED"]);
    expect(envelopes.flatMap((e) => (e.testRunFinished ? [e.testRunFinished.success] : []))).toEqual([false]);
  });

  it("says in the Autometa record which repetition each test case is, and the counts on the last", () => {
    const envelopes = run([["passed"], ["failed"], ["passed"]]);
    const written = recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([
      { version: 1, status: "passed", repeat: { index: 0, of: 3 } },
      { version: 1, status: "failed", repeat: { index: 1, of: 3 } },
      { version: 1, status: "passed", repeat: { index: 2, of: 3, passed: 2, failed: 1, other: 0 } },
    ]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
    const starts = envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted] : []));
    const attached = envelopes.flatMap((e) => (e.attachment?.mediaType === SCENARIO_OUTCOME_MEDIA_TYPE ? [e.attachment.testCaseStartedId] : []));
    expect(attached).toEqual(starts.map((started) => started.id));
  });

  it("keeps a retry inside its repetition: one test case with two attempts, and the record says flaky", () => {
    const envelopes = run([["failed", "passed"], ["passed"]]);

    expect(envelopes.filter((e) => e.testCase)).toHaveLength(2);
    expect(envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted.attempt] : []))).toEqual([0, 1, 0]);
    expect(envelopes.flatMap((e) => (e.testCaseFinished ? [e.testCaseFinished.willBeRetried] : []))).toEqual([
      true,
      false,
      false,
    ]);
    // The failed attempt that was retried has no record; the repetition's last attempt does.
    const written = recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([
      { version: 1, status: "passed", attempts: 2, flaky: true, repeat: { index: 0, of: 2 } },
      { version: 1, status: "passed", repeat: { index: 1, of: 2, passed: 2, failed: 0, other: 0 } },
    ]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
  });

  it("writes the counts on a failing last repetition too", () => {
    const envelopes = run([["passed"], ["failed"]]);
    expect(recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE).map(({ record }) => record)).toEqual([
      { version: 1, status: "passed", repeat: { index: 0, of: 2 } },
      { version: 1, status: "failed", repeat: { index: 1, of: 2, passed: 1, failed: 1, other: 0 } },
    ]);
  });

  it("reads the repetition from the started event, so a stream that does not say has one test case", () => {
    const envelopes = run([["passed"], ["passed"]], { startedSaysRepeat: false });
    expect(envelopes.filter((e) => e.testCase)).toHaveLength(1);
    expect(envelopes.filter((e) => e.testCaseStarted)).toHaveLength(2);
  });
});

describe("a scenario with no steps", () => {
  const DRAFT = `Feature: Closing time
  Background:
    Given the coffee bar is open

  Scenario: Not written yet
`;

  it("maps to a test case with no steps, skipped with the reason no-steps, and the Background not added", () => {
    const [pickle] = picklesOf("features/closing.feature", DRAFT);
    expect(pickle?.steps).toEqual([]);
    const clock = new Clock();
    const script = new Script(pickle!, clock)
      .featureStarted()
      .scenarioStarted()
      .scenarioCompleted({ status: "skipped", reason: "no-steps", durationMs: 0 })
      .featureCompleted();

    const envelopes = mapRun({ sources: { "features/closing.feature": DRAFT }, events: script.events });

    const pickles = envelopes.flatMap((e) => (e.pickle ? [e.pickle] : []));
    expect(pickles[0]?.steps).toEqual([]);
    const testCase = envelopes.find((e) => e.testCase)?.testCase;
    expect(testCase?.testSteps ?? []).toEqual([]);
    const written = recordsOf(envelopes, SCENARIO_OUTCOME_MEDIA_TYPE);
    expect(written.map(({ record }) => record)).toEqual([{ version: 1, status: "skipped", reason: "no-steps" }]);
    for (const { record } of written) {
      assertValidRecord(SCENARIO_OUTCOME_SCHEMA, record);
    }
  });
});

describe("attachments", () => {
  const ACTIVITY: ActivityRecord = {
    version: 1,
    id: "act-1",
    kind: "db",
    name: "orders.findByStatus",
    startedAt: 1_700_000_000_005,
    durationMs: 12,
    status: "passed",
    summary: { rows: 3 },
  };
  const ASSERTION: AssertionRecord = {
    version: 1,
    matcher: "toBe",
    label: "order status",
    mode: "hard",
    passed: true,
    source: "src/steps/bar.steps.ts:14",
    expected: "paid",
    activityId: "act-1",
  };

  it("belong to the step, hook, scenario or run hook that was running", async () => {
    const [pickle] = picklesOf("features/ordering.feature", PASSING);
    const activity = activityAttachment(ACTIVITY);
    const assertion = assertionAttachment(ASSERTION);
    const script: Script = new Script(pickle!);
    script
      .featureStarted()
      .featureHook("beforeFeature", {
        hookId: "hook-open-bar",
        name: "open the bar",
        during: () => void script.attach("opened at 07:00", "text/plain", { name: "opening log", runLevelHook: true, hook: { kind: "beforeFeature", hookId: "hook-open-bar" } }),
      })
      .scenarioStarted()
      .hook("beforeScenario", {
        hookId: "hook-seed",
        name: "seed the till",
        during: () => void script.attach("seeded 3 orders", "text/plain", { name: "seed log", hook: { kind: "beforeScenario", hookId: "hook-seed" } }),
      })
      .step(0, { definitionId: "def-open" })
      .step(1, { definitionId: "def-order" }, () => {
        script.attach('{"id":42,"status":"paid"}', "application/json", { name: "order", step: 1 });
        script.attach("iVBORw0KGgo=", "image/png", { fileName: "till.png", encoding: "base64", step: 1 });
        script.attach(activity.body, activity.mediaType, { step: 1 });
        script.attach(assertion.body, assertion.mediaType, { step: 1 });
      })
      .attach("order placed by the office", "text/plain", { name: "scenario note" })
      .step(2, { definitionId: "def-total" })
      .scenarioCompleted({ status: "passed" })
      .featureCompleted();

    const envelopes = mapRun({
      sources: { "features/ordering.feature": PASSING },
      events: script.events,
      catalogue: CATALOGUE,
    });

    await expectGolden("attachments", envelopes);
    const attachments = envelopes.flatMap((e) => (e.attachment ? [e.attachment] : []));
    expect(attachments.map((a) => a.mediaType)).toEqual([
      "text/plain",
      "text/plain",
      "application/json",
      "image/png",
      ACTIVITY_MEDIA_TYPE,
      ASSERTION_MEDIA_TYPE,
      "text/plain",
    ]);
    expect(attachments[0]).toMatchObject({ testRunHookStartedId: expect.any(String) });
    expect(attachments[1]?.testStepId).toBeDefined();
    expect(attachments[3]).toMatchObject({ contentEncoding: "BASE64", fileName: "till.png" });
    expect(attachments[6]).toMatchObject({ testCaseStartedId: expect.any(String) });
    expect(attachments[6]?.testStepId).toBeUndefined();
  });
});

describe("a soft assertion failure", () => {
  const SOFT = `Feature: Receipts
  Scenario: The receipt lists every line
    Given the coffee bar is open
    Then the order total is 2.50 EUR
`;

  it("fails the step with the aggregate error, all failures in its message", async () => {
    const [pickle] = picklesOf("features/receipts.feature", SOFT);
    const aggregate = Object.assign(
      new Error(
        [
          "2 assertions failed",
          "",
          "1) toBe [order total]",
          "   Expected: 2.5",
          "   Received: 3",
          "",
          "2) toBe [currency]",
          "   Expected: 'EUR'",
          "   Received: 'GBP'",
        ].join("\n")
      ),
      { name: "EnsureAggregateError" }
    );
    aggregate.stack = `${aggregate.name}: ${aggregate.message}\n    at src/steps/bar.steps.ts:12:3`;
    const script = new Script(pickle!)
      .featureStarted()
      .scenarioStarted()
      .step(0)
      .step(1, { status: "failed", durationMs: 4, error: aggregate })
      .scenarioCompleted({ status: "failed", error: aggregate })
      .featureCompleted();

    const envelopes = mapRun({ sources: { "features/receipts.feature": SOFT }, events: script.events, success: false });

    await expectGolden("soft-assertion-failure", envelopes);
    const failed = envelopes.find((e) => e.testStepFinished?.testStepResult.status === "FAILED")?.testStepFinished;
    expect(failed?.testStepResult.exception).toMatchObject({ type: "EnsureAggregateError" });
    expect(failed?.testStepResult.exception?.message).toContain("2 assertions failed");
  });
});
