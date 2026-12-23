---
title: "Statuses and outcomes"
sidebar_label: "Statuses and outcomes"
description: "The seven statuses a scenario can end with, and what each one means."
slug: /reference/technical/statuses
---

# Statuses and outcomes

A scenario ends with one of **seven statuses**. Four are the ones every BDD tool has. Three say **no verdict**, and exist for scenarios whose answer is not a plain yes or no, such as a scenario that asks an AI model to judge a result.

| Status | Means | Green? |
| --- | --- | --- |
| `passed` | Every step passed. | Yes |
| `failed` | A hook or a step threw, or timed out. | No |
| `skipped` | It did not run (`@skip`, a tag filter, skip mode, no steps), or a step ended it with `skip(reason)`. The terminal report counts one the tag filter left out as not selected instead. | Yes |
| `pending` | A step is marked pending (`Pending(...)`, or `skip(reason)` from a step or a `Before` hook). | Yes |
| `inconclusive` | The evidence does not decide: a judge abstained. | No |
| `judge-error` | The grader failed, not the subject: the judge was down, or answered nonsense. | No |
| `budget-exceeded` | A cost, token or time budget ran out before there was an answer. | No |

The last three **fail the run**. A run is not green because a judge was down. Each has its own count in the standalone summary, so a report can tell "the product is wrong" from "we could not find out".

The list is closed for 1.0. A `switch` over `ScenarioEventStatus` with no `default` stops compiling if a status is added, so write `status !== "passed"` when you only care whether a scenario was green, or `statusFailsRun(status)` (below) when you care whether it failed the run.

## Ending a scenario with no verdict: `endScenario`

Core never ends a scenario this way: it is for code that grades a scenario and cannot always say pass or fail, such as an AI judge. A step calls `endScenario` with the status and a reason, from `@autometa/autometa` (or `@autometa/runner`):

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
  },
});
```

```ts title="src/suite.ts"
import { defineSuite, endScenario } from "@autometa/autometa";

export const root = defineSuite({});

root.Given("the answer {string}", (_answer: string) => undefined);
root.When("the judge grades it", () => {
  // The judge abstained: there is no pass and no fail to report.
  endScenario({ status: "inconclusive", reason: "the judge abstained" });
});
root.Then("the judge accepts it", () => undefined);
```

```gherkin title="src/features/answers.feature"
Feature: Answers

  Scenario: The answer is graded
    Given the answer "Paris"
    Then the judge accepts it

  Scenario: The judge cannot decide
    Given the answer "It depends"
    When the judge grades it
    Then the judge accepts it
```

`autometa run --standalone` prints each status under its own name and counts it apart from `Failed`:

```text title="autometa run --standalone"
Feature: Answers
  ✓ Scenario: The answer is graded (1 ms)
  ? Scenario: The judge cannot decide [inconclusive] (2 ms)
    ✓ Given the answer "It depends"
    ✗ When the judge grades it  src/features/answers.feature:9
        ScenarioEndSignal: inconclusive: the judge abstained

        src/suite.ts:8:3
        4 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ○ Then the judge accepts it
Environment: default | Total: 2 | Passed: 1 | Inconclusive: 1 | Duration: 12 ms
```

What happened to the scenario:

- The step that called `endScenario` **failed**, with the signal (a `ScenarioEndSignal`) as its error. Its message starts with the status, then the reason: `inconclusive: the judge abstained`.
- The steps after it were **skipped**, as after any failed step.
- The scenario's status is the one the step gave, not `failed`. Its `After` hooks are told the same: `scenario.status` is `'inconclusive'` and `scenario.error` is the signal.
- The host's test **failed**, with that error, so the run fails and exits with `1`. Under Vitest, Jest and Playwright the report shows the error message, which starts with the status.

| `status` | Say it when |
| --- | --- |
| `"inconclusive"` | The evidence does not decide, so the scenario should neither pass nor fail. |
| `"judge-error"` | The grader itself failed (it timed out, it returned something that is not an answer). The subject was not judged. |
| `"budget-exceeded"` | A cost, token or time budget ran out first. |

Pass any other status and `endScenario` throws a `TypeError`. A reason is part of the message, so write it for the person who reads the report.

The `@autometa/executor` package also exports `ScenarioEndSignal` and `isScenarioEndSignal(error)`, for code that wraps a step and needs to tell the signal from an ordinary error. Re-throw it: a `catch` that swallows it keeps the scenario from ending.

## On each host

One rule: the host's test fails exactly when the scenario's outcome fails the run.

| Outcome | Standalone | Vitest | Playwright | Jest |
| --- | --- | --- | --- | --- |
| `passed` | passed | passed | passed | passed |
| `failed` | failed | failed | failed | failed |
| `skipped` | skipped | skipped | skipped | skipped when it did not run; **passed** when a step ended it (Jest cannot skip a running test) |
| `pending` | pending, counted under `Pending` | skipped | skipped | **passed** (Jest cannot skip a running test) |
| `inconclusive`, `judge-error`, `budget-exceeded` | failed, shown and counted under its own name | failed, the message starts with the status | failed, the same | failed, the same |

A scenario a [quarantine](./quarantine.md) entry holds is the exception, and the only one: its status stays `failed`, and the host's test does not fail. Vitest and Playwright skip the test, Jest passes it with a warning, and the standalone runtime counts it under `Held` (see [what a run does](./quarantine.md#what-a-run-does)).

Only the standalone runtime has a column for each status in its summary: Vitest, Jest and Playwright have two results for a test that ran, passed and failed, and the status is in the message. A host's own exit code passes through as it does for any failure, so there is no exit code of its own for these statuses: `1` for a failed, inconclusive, judge-error or budget-exceeded scenario, `0` when nothing failed.

## An attempt, and the scenario's outcome

Autometa events report the status of **one attempt** of a scenario, with `scenario.completed`. What the run **concludes** about the scenario is its **outcome**: the status and the qualifiers that do not fit in one. The outcome is on the scenario's last `scenario.completed` (and `example.completed`), as `metadata.outcome`, and on no other event.

```ts
interface ScenarioOutcome {
  /** The scenario's status over every attempt of it in this run. */
  readonly status: ScenarioEventStatus;
  /** How many attempts it made in all. */
  readonly attempts: number;
  /** It passed, and an earlier attempt of it failed (`test.retries`). */
  readonly flaky?: true;
  /** The quarantine entry that matched: `held` (the failure did not fail the run) or `passed` (the entry holds nothing, AM7005). */
  readonly quarantine?: QuarantineUse;
  readonly repeat?: { of: number; passed: number; failed: number; other: number };
}
```

A scenario that is not retried makes one attempt, so `outcome.status` equals the event's `status` and `outcome.attempts` is `1` (`0` for a scenario Autometa skipped without running it, see [Skipped scenarios](./events.md#skipped-scenarios)). With [retries](#flaky-scenarios) the scenario reports every attempt, and `outcome` is on the last one. A listener that wants one result for each scenario reads the `scenario.completed` that has `outcome`:

```ts title="src/support/outcomes.events.ts"
import { outcomeFailsRun, registerTestListener } from "@autometa/events";

registerTestListener({
  onScenarioCompleted({ event }) {
    const outcome = event.metadata?.outcome;
    if (outcome && outcomeFailsRun(outcome)) {
      console.log(`${event.scenario.name}: ${outcome.status}`);
    }
  },
});
```

`@autometa/events` exports the helpers behind that:

| Helper | Answers |
| --- | --- |
| `statusFailsRun(status)` | Does a scenario that ended with this status fail the run? Every status but `passed`, `skipped` and `pending`. |
| `outcomeFailsRun(outcome)` | The same for an outcome: its status fails the run, unless a quarantine entry holds it. |
| `isNoVerdictStatus(status)`, `NO_VERDICT_STATUSES` | Is it one of `inconclusive`, `judge-error` and `budget-exceeded`? |

## Flaky scenarios

A scenario is **flaky** when it passed, and an earlier attempt of it failed. Flaky is not a status: the scenario passed, so its status is `passed`, and `flaky` is a qualifier of the outcome, with the number of attempts it took.

Only `test.retries` produces attempts. With `test: { retries: 2, timeout: "30s" }` a scenario that fails is run again, up to two more times, inside the host's one test. Each attempt is a whole run of the scenario: a new world, new scenario fixtures, its own `Before` and `After` hooks and its own events. Feature, worker and run scope are not touched, so a `BeforeFeature` hook runs once. The first attempt that does not fail ends it:

| Attempts | Outcome | The run |
| --- | --- | --- |
| passed | `{ status: "passed", attempts: 1 }` | Passes |
| failed, passed | `{ status: "passed", attempts: 2, flaky: true }` | **Passes.** Flaky never changes the exit code, and `--strict` does not change that. |
| failed, failed, failed (`retries: 2`) | `{ status: "failed", attempts: 3 }` | Fails, with the last attempt's error |

Only a failure is retried. A scenario that is `skipped`, `pending` or has ended with no verdict (`inconclusive`, `judge-error`, `budget-exceeded`) is not run again, and neither is a failure that is a diagnostic: an undefined step ([AM2101](./error-codes.md#am2101)) or a missing fixture fails the same way every time, so a retry only repeats it.

A listener sees each attempt as its own `scenario.started` and `scenario.completed`, with `attempt` (zero-based) and `willBeRetried` on the completed event:

```ts title="src/support/flaky.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onScenarioCompleted({ event }) {
    const metadata = event.metadata;
    if (metadata?.willBeRetried) {
      console.log(`${event.scenario.name}: attempt ${metadata.attempt} failed, retrying`);
    }
    if (metadata?.outcome?.flaky) {
      console.log(`${event.scenario.name}: flaky, passed on attempt ${metadata.outcome.attempts}`);
    }
  },
});
```

The standalone runtime counts them: `RuntimeSummary.flaky` is how many scenarios passed on a retry. They are counted in `passed` as well, so `passed` still says how many scenarios were green. Each `ScenarioReport` of a retried scenario has `attempts`, and `flaky: true` when it passed on a retry. The setting, the command line and the reasoning are in [A scenario that fails now and then](../../how-to/running/flaky-scenarios.md).

## Repeated scenarios

With `test.repeat` above `1` (see [Run a scenario many times](../../how-to/running/repeat-runs.md)) a scenario is run that many times, one repetition after another, inside the host's one test. Each repetition is a whole run of the scenario: a new world, new scenario fixtures, its own `Before` and `After` hooks and its own events, with `repeat: { index, of }` on each. Retries apply inside each repetition, and `attempt` starts at `0` again in each one.

**Every repetition must pass.** The scenario's status is reached by one rule over how each repetition ended:

| The repetitions | The scenario |
| --- | --- |
| every one `passed` | `passed` |
| any one `failed` (after its retries) | `failed`, even if the others passed |
| none `failed`, and one ended another way (`inconclusive`, `judge-error`, `budget-exceeded`) | the first of those statuses |
| one ended `skipped` or `pending` | that status, and the repetitions after it do not run: the reason will not change |

Every repetition runs even after one fails, because the count is the point (`3 of 20 failed`). The scenario's `outcome` is on its last event, and says how many attempts there were over all the repetitions, `flaky: true` when it passed and any repetition needed a retry, and `repeat` with the counts:

```ts
{ status: "failed", attempts: 20, repeat: { of: 20, passed: 17, failed: 3, other: 0 } }
```

`passed`, `failed` and `other` add up to `of`, unless a repetition that ended `skipped` or `pending` stopped the rest. A [quarantine](./quarantine.md#what-a-run-does) holds the scenario's outcome, not one repetition's: the entry holds a scenario that fails in any repetition, and holds nothing for one that passes first time in all of them. In the standalone runtime a repeated scenario is **one** scenario in the summary, with the status of its outcome; `ScenarioReport.repeat` has the counts. The terminal writes `(17 of 20 passed)` or `(3 of 20 failed)` after the scenario's name and the block of the first repetition that failed ([Terminal output](./terminal-output.md#retries-repeats-and-quarantine)).

The rule is one function, `reduceRepetitions` in `@autometa/executor`, and it is "all must pass" in 1.0. A pass-rate rule is not part of 1.0: when it arrives it replaces that function for a scenario, and nothing in the events, the Messages stream or the hosts changes, because the verdict is reached inside the host's one test.

`status.changed` reports a scenario that ended with no verdict as `failed`: its `TestStatus` has the values it always had, and the scenario's own status is in `metadata.status`.

## In the Messages stream

[Cucumber Messages](./messages.md) has no status for "no verdict" (its test step statuses are fixed), so a scenario that ended with one is written like this:

- the step that called `endScenario` is `FAILED`, with the signal's message (`inconclusive: the judge abstained`), and the steps after it are `SKIPPED`;
- Autometa's own status is in the **scenario-outcome record** attached to the scenario's `testCaseStarted`: `{ "version": 1, "status": "inconclusive", "reason": "the judge abstained" }`;
- `testRunFinished.success` is `false`.

A repeated scenario is one `testCase` for each repetition, all with the scenario's pickle, and a scenario-outcome record on each, `{ "version": 1, "status": "failed", "repeat": { "index": 1, "of": 3 } }` (see [Messages](./messages.md#repeated-scenarios)). A scenario that [passed on a retry](#flaky-scenarios) is Cucumber's own shape for a retry: the first attempt's steps are `FAILED` and its `testCaseFinished` has `willBeRetried: true`, and the second attempt's are `PASSED`. The scenario-outcome record of the second attempt is `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`, so a reader can tell a flaky pass from a plain one.

A reader that only counts `FAILED` steps sees a failure, which is the right answer for a run that did not pass. A reader that wants to tell the three statuses apart reads the record, and treats a status it does not know as not passed. See [Autometa media types](./messages.md#autometa-media-types).
