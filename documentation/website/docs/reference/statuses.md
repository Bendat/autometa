---
sidebar_position: 5
---

# Statuses and outcomes

A scenario ends with one of **seven statuses**. Four are the ones every BDD tool has. Three say **no verdict**, and exist for scenarios whose answer is not a plain yes or no, such as a scenario that asks an AI model to judge a result.

| Status | Means | Green? |
| --- | --- | --- |
| `passed` | Every step passed. | Yes |
| `failed` | A hook or a step threw, or timed out. | No |
| `skipped` | It did not run (a tag filter, skip mode, no steps), or a step ended it with `skip(reason)`. | Yes |
| `pending` | A step is marked pending (`Pending(...)`, or `skip(reason)` from a step or a `Before` hook). | Yes |
| `inconclusive` | The evidence does not decide: a judge abstained. | No |
| `judge-error` | The grader failed, not the subject: the judge was down, or answered nonsense. | No |
| `budget-exceeded` | A cost, token or time budget ran out before there was an answer. | No |

The last three **fail the run**. A run is not green because a judge was down. Each has its own count in the standalone summary, so a report can tell "the product is wrong" from "we could not find out".

The list is closed for 1.0. A `switch` over `ScenarioEventStatus` with no `default` stops compiling if a status is added, so write `status !== "passed"` when you only care whether a scenario was green, or `statusFailsRun(status)` (below) when you care whether it failed the run.

## Ending a scenario with no verdict: `endScenario`

Core never ends a scenario this way: it is for code that grades a scenario and cannot always say pass or fail, such as an AI judge. A step calls `endScenario` with the status and a reason, from `@autometa/core` (or `@autometa/runner`):

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
  },
});
```

```ts title="src/suite.ts"
import { defineSuite, endScenario } from "@autometa/core";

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
    ScenarioEndSignal: inconclusive: the judge abstained
    ✓ Given the answer "It depends" (src/features/answers.feature:8:5)
    ✗ When the judge grades it (src/features/answers.feature:9:5)
    ○ Then the judge accepts it (src/features/answers.feature:10:5)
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
| `skipped`, `pending` | skipped | skipped | skipped | skipped when it did not run; **passed** when a step ended it (Jest cannot skip a running test) |
| `inconclusive`, `judge-error`, `budget-exceeded` | failed, shown and counted under its own name | failed, the message starts with the status | failed, the same | failed, the same |

Only the standalone runtime has a column for each status in its summary: Vitest, Jest and Playwright have two results for a test that ran, passed and failed, and the status is in the message. A host's own exit code passes through as it does for any failure, so there is no exit code of its own for these statuses: `1` for a failed, inconclusive, judge-error or budget-exceeded scenario, `0` when nothing failed.

## An attempt, and the scenario's outcome

Autometa events report the status of **one attempt** of a scenario, with `scenario.completed`. What the run **concludes** about the scenario is its **outcome**: the status and the qualifiers that do not fit in one. The outcome is on the scenario's last `scenario.completed` (and `example.completed`), as `metadata.outcome`, and on no other event.

```ts
interface ScenarioOutcome {
  /** The scenario's status over every attempt of it in this run. */
  readonly status: ScenarioEventStatus;
  /** How many attempts it made in all. */
  readonly attempts: number;
  /** Reserved: set when retries and repeat runs arrive. */
  readonly flaky?: true;
  readonly quarantine?: QuarantineUse;
  readonly repeat?: { of: number; passed: number; failed: number; other: number };
}
```

Today a scenario makes one attempt, so `outcome.status` equals the event's `status` and `outcome.attempts` is `1` (`0` for a scenario Autometa skipped without running it, see [Skipped scenarios](./events.md#skipped-scenarios)). A listener that wants one result for each scenario reads the `scenario.completed` that has `outcome`:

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

`status.changed` reports a scenario that ended with no verdict as `failed`: its `TestStatus` has the values it always had, and the scenario's own status is in `metadata.status`.

## In the Messages stream

[Cucumber Messages](./messages.md) has no status for "no verdict" (its test step statuses are fixed), so a scenario that ended with one is written like this:

- the step that called `endScenario` is `FAILED`, with the signal's message (`inconclusive: the judge abstained`), and the steps after it are `SKIPPED`;
- Autometa's own status is in the **scenario-outcome record** attached to the scenario's `testCaseStarted`: `{ "version": 1, "status": "inconclusive", "reason": "the judge abstained" }`;
- `testRunFinished.success` is `false`.

A reader that only counts `FAILED` steps sees a failure, which is the right answer for a run that did not pass. A reader that wants to tell the three statuses apart reads the record, and treats a status it does not know as not passed. See [Autometa media types](./messages.md#autometa-media-types).
