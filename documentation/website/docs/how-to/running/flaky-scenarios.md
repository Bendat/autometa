---
title: "Retry failed scenarios"
sidebar_label: "Retry failed scenarios"
description: "Retry a scenario that fails now and then, and see each attempt in the output."
slug: /how-to/running/flaky-scenarios
---

# Retry failed scenarios

Some scenarios fail one run in twenty: a service that is slow to wake, a queue that has not drained, an AI model that answers a little differently each time. Autometa can run such a scenario again before it calls the run failed, and it tells you which scenarios needed the second try, so a flaky scenario is a thing you can find and fix and not a thing you stop seeing.

This page shows how to turn retries on, what a retry does, how to see which scenarios were flaky, and what retries do not do.

## Before you start

A suite that runs with `pnpm exec autometa run`. It needs a `test.timeout`, which the first section sets.

## Turn retries on

Set `test.retries` in the config, and a `test.timeout` beside it:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
    test: { retries: 2, timeout: "30s" },
  },
});
```

`retries: 2` means a scenario that fails is run again, up to two more times, so up to three attempts in all. The first attempt that does not fail ends it.

The timeout is not optional. Each attempt is held to the scenario's timeout, and the host's own test gets that timeout for every attempt it may make and for every wait for an abandoned attempt to clean up (`150s` here: three attempts and two waits of `30s`). Without a `test.timeout` the host's default (5 seconds on Vitest and Jest) would cut the loop off with an error that names neither the retries nor the timeout, so Autometa refuses the config instead with [AM1022](../../reference/technical/error-codes.md#am1022) and exit code `2`.

For one run, without editing the config, ask on the command line:

```bash
pnpm exec autometa run --retries 1
```

`--retries` overrides `test.retries`; the environment variable `AUTOMETA_RETRIES` does too, below the flag. `autometa run` sets that variable for the Vitest, Jest or Playwright process it starts, so every worker sees one number, and a host you start directly reads it as well (`AUTOMETA_RETRIES=1 pnpm exec vitest run`). `--retries 0` turns retries off for a config that has them.

## What a retry does

Take a scenario whose step fails the first time it is asked and passes the second:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});

let calls = 0;
root.Before(() => {
  console.log("a fresh attempt starts");
});
root.Given("the till is asked to total the order", () => {
  calls += 1;
  if (calls === 1) {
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

With `retries: 2` this scenario **passes**. It ran twice:

- Attempt 0 failed at the `Given` step. The `Then` step was skipped, as it is after any failed step.
- Attempt 1 ran everything again and passed.

Each attempt is a whole run of the scenario. It has a **new world**, new scenario fixtures, its own cleanup, and its own `Before` and `After` hooks (the `Before` above ran twice: the standalone terminal shows the entries of the attempt that ended the scenario, here one `a fresh attempt starts` under `Before`, and writes both at once with `test.console: "inherit"`). Feature, worker and run scope are not touched: a `BeforeFeature` or `BeforeAll` hook runs once, and a feature fixture is the same one for every attempt. So a retry can recover from a scenario that left a bad world behind, and it cannot recover from a feature fixture that is broken.

A retry only repeats **a failure**. These are never run again:

- a scenario that was skipped or ended pending;
- a scenario that a step ended with no verdict (`inconclusive`, `judge-error`, `budget-exceeded`: see [Statuses and outcomes](../../reference/technical/statuses.md));
- a failure that is a diagnostic, one with an `AM` code: an undefined step ([AM2101](../../reference/technical/error-codes.md#am2101)), a missing fixture. These say Autometa is set up wrongly and fail the same way every time.

A timeout counts as a failure, so an attempt that hangs is cut off at the scenario's timeout and the next one starts.

Cutting an attempt off does not stop its code: a step that hangs keeps running. So the attempt is closed to the run, and the step it is in ends at once: its step-end finalizers run at the timeout (an `ensure.eventually` poll stops there), not when the step finally settles. When the step finally settles, nothing it does is recorded, no event of it is reported, and no further step or `Before` hook of that attempt starts. Its `After` hooks and the disposal of its world still run, silently, so what it opened is released. The next attempt waits for that clean-up, but for no more than one more timeout: if the abandoned attempt has not finished by then, the next one starts anyway and [AM3107](../../reference/technical/error-codes.md#am3107) warns, naming the scenario and the attempt.

## See which scenarios were flaky

A scenario that passed on a retry is **flaky**. It is not a new status: the scenario passed, and the run is green. Flaky is a qualifier of the scenario's outcome, which says how many attempts it took:

| Attempts | Outcome | The run |
| --- | --- | --- |
| passed | `{ status: "passed", attempts: 1 }` | passes |
| failed, passed | `{ status: "passed", attempts: 2, flaky: true }` | **passes**: a flaky scenario never fails the run, and `--strict` does not change that |
| failed, failed, failed | `{ status: "failed", attempts: 3 }` | fails, with the last attempt's error |

You can read that in four places.

**In the terminal.** The scenario's line says so: `(flaky: passed on attempt 2 of 3)`.

**In events.** A listener sees every attempt as its own `scenario.completed`, with `attempt` and `willBeRetried`, and the scenario's `outcome` on the last one:

```ts title="src/support/flaky.events.ts"
import { registerTestListener } from "@autometa/autometa/events";

registerTestListener({
  onScenarioCompleted({ event }) {
    const metadata = event.metadata;
    if (metadata?.willBeRetried) {
      console.log(`${event.scenario.name}: attempt ${metadata.attempt} failed, trying again`);
    }
    if (metadata?.outcome?.flaky) {
      console.log(`${event.scenario.name}: flaky, it took ${metadata.outcome.attempts} attempts`);
    }
  },
});
```

```text title="what the listener prints for the scenario above"
The order is paid: attempt 0 failed, trying again
The order is paid: flaky, it took 2 attempts
```

**In the standalone runtime's summary.** `RuntimeSummary.flaky` counts the scenarios that passed on a retry. They are counted in `passed` too, so `passed` still says how many scenarios were green:

```ts
const summary = await runFeatures({ mode: "standalone" });
// { total: 1, passed: 1, failed: 0, flaky: 1, ... }
// summary.scenarios[0]: { name: "The order is paid", status: "passed", flaky: true, attempts: 2 }
```

**In the Messages stream** (`autometa run --standalone --format messages`). A retry is Cucumber's own shape: the first attempt's `testCaseStarted` has `attempt: 0` and its `testCaseFinished` has `willBeRetried: true`, the second is `attempt: 1` and `willBeRetried: false`. The attempt that passed also has a scenario-outcome record, `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`, so a tool can tell a flaky pass from a plain one without counting. See [Messages](../../reference/technical/messages.md#autometa-media-types).

The terminal's summary line does not count flaky scenarios. To list them in CI, use the summary object, the events or the stream.

## Retries and Playwright

Retries here are Autometa's, inside the host's one test. That is what makes a flaky scenario mean the same thing on Vitest, Jest, Playwright and the standalone runtime: Jest cannot say which attempt is running, and Playwright retries in a new worker process, so the host's own retries cannot give you an attempt number or a fresh world in the same way.

The cost is that **the host does not know a retry happened**. Playwright's own flaky mark in its report, and settings such as `trace: "on-first-retry"`, do not see Autometa's retries: Playwright sees one test that passed. If you want Playwright's trace on the failing attempt, set Playwright's own `retries` and leave `test.retries` at `0`. A host's own retries (Vitest's `retry`, Playwright's `retries`, `jest.retryTimes`) still work as the host defines them. Autometa does not number those attempts, and a scenario that passes on one is not marked flaky.

## What retries are not for

Retries find nothing: they hide a failure the first time it happens, and show it only in the attempt counts. Use them to keep a run green while you fix the cause, and watch the flaky list. A scenario that is flaky every night is a failing scenario with a good excuse.

## Related

- [Repeat scenarios](./repeat-runs.md), to find out how often a scenario fails.
- [Quarantine a scenario](./quarantine-a-scenario.md), for a failure you know about.
- [Statuses and outcomes](../../reference/technical/statuses.md)
