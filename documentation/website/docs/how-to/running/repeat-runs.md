---
title: "Repeat scenarios"
sidebar_label: "Repeat scenarios"
description: "Run a scenario many times to find out how often it fails."
slug: /how-to/running/repeat-runs
---

# Repeat scenarios

Some questions are only answered by running a scenario again and again: does this fail one time in twenty, or only on a busy morning? Does the model give the same answer to the same question twenty times running? Autometa can run each scenario `n` times in one run, tell you how many of the repetitions passed, and fail the scenario if any of them did not.

This page shows how to turn repeating on for a whole suite or for a selection, what a repetition is, how to read the result, and how it differs from [retries](./flaky-scenarios.md).

## Before you start

A suite that runs with `pnpm exec autometa run`. It needs a `test.timeout` to repeat.

## Repeat from the command line

The quickest way to hunt for a flaky scenario is a flag and a tag filter:

```bash
pnpm exec autometa run --tags @flaky-suspect --repeat 20
```

`--repeat 20` runs every scenario the run selects twenty times, and `--tags` selects which ones: here only the scenarios tagged `@flaky-suspect`. Nothing else in the feature files changes. A tag does not carry a number: the count is the run's, not the scenario's, so the same feature file serves an ordinary run and a hunt.

Repeating needs a `test.timeout` once the count is above `1`, for the reason retries do (below). Without one the run stops before anything starts with [AM1022](../../reference/technical/error-codes.md#am1022) and exit code `2`.

## Repeat in the config

`test.repeat` does the same from the config, and a [profile](../../reference/technical/cli.md#environments-profiles) turns it on for one kind of run. An evaluation profile that runs every scenario twenty times, beside the ordinary one that runs each once:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
    test: { timeout: "30s" },
  },
  environments: {
    eval: { test: { repeat: 20 } },
  },
});
```

```bash
pnpm exec autometa run --environment eval --tags @eval
```

The setting is `test.repeat` (a whole number, `1` by default), `--repeat <n>` overrides it, and so does the environment variable `AUTOMETA_REPEAT`, below the flag. `autometa run` sets that variable for the Vitest, Jest or Playwright process it starts, so every worker sees one number, and a host you start directly reads it as well (`AUTOMETA_REPEAT=5 pnpm exec vitest run`).

## What a repetition is

Take a scenario whose step fails the second time it is asked:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});

let calls = 0;
root.Given("the till is asked to total the order", () => {
  calls += 1;
  if (calls === 2) {
    throw new Error("the till did not answer");
  }
});
root.Then("the order is paid", () => undefined);
```

```gherkin title="src/features/payment.feature"
Feature: Payment

  Scenario: The order is paid
    Given the till is asked to total the order
    Then the order is paid
```

With `--repeat 3` the scenario **fails**, after running three times:

- Repetition 0 passed.
- Repetition 1 failed at the `Given` step.
- Repetition 2 passed. A repetition that fails does not stop the others: the count is the point.

Each repetition is a whole run of the scenario: a **new world**, new scenario fixtures, its own cleanup and its own `Before` and `After` hooks. Feature, worker and run scope are shared between repetitions as they are between two scenarios, so a `BeforeFeature` or `BeforeAll` hook runs once. Each example row of a `Scenario Outline` is repeated by itself.

The repetitions run one after another **inside the host's one test**. Vitest, Jest, Playwright and the standalone runtime each see one test with one title and one result, so nothing that keys on test names (a test-management mapping, the host's own report) changes with the count, and `--repeat 1` and `--repeat 20` are the same list of tests. The host's test fails when the scenario does, with the error of the first repetition that failed.

**Every repetition must pass.** The scenario's status is `failed` when any repetition failed (after its retries), and `passed` when all of them passed. A repetition that ends `skipped` or `pending` ends the scenario with that status, since the reason will not change, and the repetitions after it do not run. The rule is stated in full in [Statuses and outcomes](../../reference/technical/statuses.md#repeated-scenarios).

## Read the result

In the standalone terminal a repeated scenario is one line, with the count after its name, and the block of the first repetition that failed:

```text
Feature: Payment
  ✗ Scenario: The order is paid (1 of 3 failed) (15 ms)
    ✗ Given the till is asked to total the order  features/payment.feature:4
        Error: the till did not answer

        suite.ts:9:11
           7 |   calls += 1;
           8 |   if (calls === 2) {
        >  9 |     throw new Error("the till did not answer");
             |           ^
          10 |   }
        4 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ○ Then the order is paid
Environment: default | Total: 1 | Failed: 1 | Duration: 28 ms
```

A scenario in which every repetition passed says so, and the summary counts it as one scenario:

```text
Feature: Payment
  ✓ Scenario: The order is paid (5 of 5 passed) (1 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 14 ms
```

**In events.** Every `scenario.started` and `scenario.completed` of a repeated scenario carries `repeat: { index, of }` (`index` is zero-based) and its `attempt`, which starts at `0` again in each repetition. The last one has the scenario's `outcome`:

```ts title="src/support/repeat.events.ts"
import { registerTestListener } from "@autometa/autometa/events";

registerTestListener({
  onScenarioCompleted({ event }) {
    const repeat = event.metadata?.outcome?.repeat;
    if (repeat) {
      console.log(`${event.scenario.name}: ${repeat.passed} of ${repeat.of} passed`);
    }
  },
});
```

```text title="what the listener prints for the scenario above"
The order is paid: 2 of 3 passed
```

**In the Messages stream** (`autometa run --standalone --format messages`). A repeated scenario is one `testCase` for each repetition, all with the scenario's pickle, and a scenario-outcome record on each that says which repetition it is. See [Repeated scenarios in Messages](../../reference/technical/messages.md#repeated-scenarios), which also says what Cucumber's own viewers show for it.

**In Autometa Report.** The report shows a repeated scenario once, with its repetition counts, and not as twenty copies.

## Repeating and retrying

[Retries](./flaky-scenarios.md) and repeating are different questions. A retry asks "did it pass once?" and a repetition asks "does it pass every time?". They combine: a scenario with `repeat: 5` and `retries: 2` makes five repetitions of up to three attempts each. The attempt number starts again at `0` in each repetition, and a repetition that fails all its attempts is a failed repetition. A scenario that needed a retry in any repetition and still passed is [flaky](./flaky-scenarios.md#see-which-scenarios-were-flaky).

Both need a `test.timeout`, which holds each attempt. The host's own test gets that timeout for every attempt it may make, over every repetition, and for every wait between them (`test: { repeat: 3, timeout: "30s" }` gives the host `150s`: three attempts and two waits of `30s`).

## Limits

Repeating counts; it does not weigh. A scenario fails when one repetition does, and there is no pass rate ("at least 18 of 20"). Repetitions run one after another, not at the same time, and no tag carries a number.

## Related

- [Retry failed scenarios](./flaky-scenarios.md)
- [Statuses and outcomes](../../reference/technical/statuses.md#repeated-scenarios)
