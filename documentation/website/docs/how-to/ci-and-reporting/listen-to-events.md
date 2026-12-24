---
title: "Listen to events"
sidebar_label: "Listen to events"
description: "Register a listener that is told as scenarios and steps finish, and write what you need from it."
slug: /how-to/ci-and-reporting/listen-to-events
---

# Listen to events

This page registers a listener that writes a line to a file as each scenario finishes, the starting point for a log or a post to another system.

## Before you start

You have a suite that runs, with an `autometa.config.ts`. The files below are from `examples/events-di-tags/reporting` in the Autometa repository, a checkout suite whose failing scenarios fail on purpose.

## 1. Write the listener

```ts title="support/results.events.ts" file=examples/events-di-tags/reporting/support/results.events.ts
import { appendFileSync } from "node:fs";

import { registerTestListener } from "@autometa/autometa/events";

// Writes a line for each scenario to the file `RESULTS_FILE` names. With the variable unset, it writes nothing. The
// variable is read when a line is written, not as the module loads, which would be AM1102.
const record = (line: string): void => {
  const file = process.env.RESULTS_FILE;
  if (file) appendFileSync(file, line);
};

registerTestListener(
  {
    onStepCompleted({ event }) {
      if (event.metadata?.status === "failed") {
        record(`  step failed: ${event.step.keyword.trim()} ${event.step.text}\n`);
      }
    },
    onScenarioCompleted({ event }) {
      const status = event.metadata?.status ?? "unknown";
      record(`${status}: ${event.pickle.name}\n`);
    },
  },
  { name: "results" }
);
```

`registerTestListener` calls the method named for each event: `onScenarioCompleted`, `onStepCompleted` and so on. `event.metadata` is typed, so it needs no casts. A handler may be `async`; the run waits for it.

The environment variable is this example's switch. A listener that should always run calls `registerTestListener` directly.

## 2. Name it in the config

```ts title="autometa.config.ts" file=examples/events-di-tags/reporting/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["./features"],
      steps: ["./steps/suite.ts", "./steps/checkout.steps.ts"],
    },
    // Left out and `@skip` scenarios are reported as skipped (see features/skipped.feature).
    test: { tagFilter: "not @wip" },
    // Loaded for side effects: the module registers the reporter.
    events: ["./support/step-reporter.events.ts", "./support/results.events.ts"],
  },
  environments: {
    // AUTOMETA_ENV=grouped: indent each step's console output under the step.
    grouped: {
      logging: { groupSteps: true },
    },
  },
  environment: (env) => env.byEnvironmentVariable("AUTOMETA_ENV"),
});
```

The modules in `events` are loaded for their side effect, which is registering a listener. Paths are from the project's folder. This example also has a second listener, a longer step reporter.

## 3. Run the suite

The example runs under Vitest:

```bash
RESULTS_FILE=results.txt pnpm exec autometa run features/failures.feature
```

The command sets the variable for this run only, in a POSIX shell. It exits with `1`, because scenarios in this feature fail.

## Check it worked

`results.txt` holds a line for each scenario, after a line for the step that failed in it. The listener appends, so delete the file before you run again.

```text title="results.txt" file=examples/events-di-tags/reporting/results.expected.txt
  step failed: And the payment provider declines the card
failed: A failing step skips the rest of the scenario
pending: A pending step marks the scenario pending and skips the rest
  step failed: When I add 1 "mocha" at £free
failed: An argument that cannot be converted fails the step before its handler runs
  step failed: When I pay with a voucher
failed: An undefined step fails like any other step
```

A listener that throws does not fail the run: Autometa warns once with [`AM3101`](../../reference/technical/error-codes.md#am3101). Register a listener that must fail the run, such as a time budget, with `{ strict: true }`. A retried scenario completes once for each attempt: read `event.metadata.outcome`, which only the last one has, when you want one result for each scenario.

## Related

- [Events (test listeners)](../../reference/technical/events.md): every event and field, skipped scenarios and listener errors.
- [Write and read a Messages stream](./messages-stream.md): the same run as a file, to read after it ends.
