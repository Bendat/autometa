---
title: "Diagnostics and failures"
sidebar_label: "Diagnostics and failures"
description: "The difference between Autometa being used wrongly and the system under test behaving wrongly."
slug: /concepts/diagnostics-and-failures
---

# Diagnostics and failures

A scenario is red. Is the product wrong, or is the suite?

Autometa keeps the two apart.

| | A **failure** | A **diagnostic** |
| --- | --- | --- |
| Says | the system under test did not do what the scenario expected | Autometa is used or set up wrongly |
| Examples | a failed check, an unexpected response status, a step that ran out of time | an undefined step, a config key with a bad value, a step file that will not load |
| Code | none | `AM` and four digits, at the start of the message |
| What to do | look at the product, or at what the scenario expects | follow the code to its entry and fix the suite or the config |

The code is part of the message, so it reaches the log under every host, and each code has an entry in the [error code registry](../reference/technical/error-codes.md).

## When each one happens

```mermaid
flowchart LR
    Load["Config and files load"] --> Plan["Steps are matched"]
    Plan --> Run["Scenarios run"]
    Load -. "diagnostic: the command stops" .-> Stop["Exit code 2 or 3"]
    Plan -. "diagnostic: printed, run goes on" .-> Run
    Run -. "failure or diagnostic: the scenario fails" .-> One["Exit code 1"]
```

A problem that concerns one feature, such as a feature that cannot be placed on a node, fails that feature and lets the others run. A retry is for failures that might not happen again, so a scenario that failed with a diagnostic is not retried.

`--strict` turns the findings of the preflight into a run that does not start (exit code `4`). The full list is in [Exit codes](../reference/technical/error-codes.md#exit-codes).

## A worked example

```gherkin title="features/till.feature"
Feature: Till

  Scenario: The takings do not add up
    Given the café is open
    Then the till is balanced

  Scenario: Nobody wrote this step
    Given the café is open
    Then the float is counted
```

Both scenarios fail and the exit code is `1`. The first is a failure: `EnsureAggregateError` with the values that differ. The second is a diagnostic: `AM2101: No step definition matched`. The preflight had already listed it before either scenario ran.

## A failure nobody was waiting for

A step's failure reaches its scenario because the step's promise is waited for. A promise the step did not await, or a callback it left behind, has nobody waiting:

```ts title="src/steps/orders.steps.ts"
Given("an order is placed", () => {
  void printReceipt(); // rejects later, on its own
});
```

The run does not pass on it. An assertion left unawaited is caught when the step or hook ends and fails it ([AM5001](../reference/technical/error-codes.md#am5001)). Any other rejection, and an error thrown in a callback, belongs to no scenario that can be named for certain, so it fails the run as a whole: the standalone runtime lists it after the summary ([AM5003](../reference/technical/error-codes.md#am5003)), and Vitest lists it under "Unhandled Errors". Both say which test was running when it surfaced, which is a clue and not a verdict.

A hook has a name of its own to fail under. When `BeforeRun` throws, its error is written once under the hook's name, and each scenario it was setting up says which hook stopped it. When `BeforeAll` throws, each of those scenarios shows the hook as a failed line above its steps:

```text
  ✗ Scenario: an order is taken (1 ms)
    ✗ BeforeAll: open the till  src/suite.ts:7
        Error: the till would not open
    ○ Given an order is placed
```

## Where this shows up

- [Error codes](../reference/technical/error-codes.md): every code, what it means and how to fix it.
- [Statuses and outcomes](../reference/technical/statuses.md).
- [How ensure works](./how-ensure-works.md).
