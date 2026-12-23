---
title: "Write and read a Messages stream"
sidebar_label: "Messages stream"
description: "Write a run as Cucumber Messages and read it with a script of your own."
slug: /how-to/ci-and-reporting/write-and-read-a-messages-stream
---

# Write and read a Messages stream

This page writes a run as a file of [Cucumber Messages](https://github.com/cucumber/messages), one JSON object on each line, and reads it with a script that lists the scenarios that did not pass.

## Before you start

You have a suite that runs under `pnpm exec autometa run --standalone`, on Node 22.19 or newer. The output on this page is from `examples/cafe-guide` in the Autometa repository.

## 1. Write the stream

```bash
pnpm exec autometa run --standalone --format messages:reports/run.ndjson
```

The path is relative to the folder you run from. `--format messages` with no path writes the same file. Only the standalone runtime writes the stream: under Vitest, Jest or Playwright nothing is written.

## 2. Add the message types

```bash
pnpm add -D @cucumber/messages
```

The stream is standard Cucumber Messages, so its types come from Cucumber's package. The script only uses them for type checking.

## 3. Write the reader

```ts title="scripts/read-run.ts" file=examples/cafe-guide/integration/how-to/read-run.ts
import { readFileSync } from "node:fs";
import type { Envelope, Pickle, TestCase } from "@cucumber/messages";

// Lists the scenarios of a run that did not pass: `node scripts/read-run.ts reports/run.ndjson`.
const file = process.argv[2] ?? "reports/run.ndjson";
const envelopes = readFileSync(file, "utf8")
  .split("\n")
  .filter((line) => line !== "")
  .map((line) => JSON.parse(line) as Envelope);

// Messages point at each other by id: step result, attempt, test case, pickle (the scenario).
const pickles = new Map<string, Pickle>();
const testCases = new Map<string, TestCase>();
const attempts = new Map<string, string>(); // attempt id to test case id
const lastAttempts = new Set<string>();
for (const { pickle, testCase, testCaseStarted, testCaseFinished } of envelopes) {
  if (pickle) pickles.set(pickle.id, pickle);
  if (testCase) testCases.set(testCase.id, testCase);
  if (testCaseStarted) attempts.set(testCaseStarted.id, testCaseStarted.testCaseId);
  // A retried attempt is not the scenario's result.
  if (testCaseFinished && !testCaseFinished.willBeRetried) lastAttempts.add(testCaseFinished.testCaseStartedId);
}

for (const { testStepFinished } of envelopes) {
  if (!testStepFinished || !lastAttempts.has(testStepFinished.testCaseStartedId)) continue;
  const { status } = testStepFinished.testStepResult;
  if (status !== "FAILED" && status !== "PENDING") continue;
  const testCase = testCases.get(attempts.get(testStepFinished.testCaseStartedId) ?? "");
  const pickle = pickles.get(testCase?.pickleId ?? "");
  console.log(`${status} ${pickle?.uri}: ${pickle?.name}`);
}
```

A line holds one message under one key, such as `pickle` or `testStepFinished`. A scenario's result is spread over several of them, joined by id, and a scenario that was retried has one attempt for each try.

## 4. Run it

```bash
node scripts/read-run.ts reports/run.ndjson
```

## Check it worked

```text title="output" output=howto-read-run
PENDING src/features/payment.feature: Paying with a gift card
FAILED src/features/vouchers.feature: Paying with a voucher
```

The first is the café's scenario that is pending on purpose. The second is the one its [quarantine file](../running/quarantine-a-scenario.md) holds: the stream records it as failed, although the run passes. Skipped scenarios are not listed, and neither is a feature that failed before its scenarios ran, which is [written as a failed hook](../../reference/technical/messages.md#a-feature-that-fails-before-its-scenarios-run).

## Related

- [Cucumber Messages (run.ndjson)](../../reference/technical/messages.md): every message, attachment and status, and writing the stream from code.
- [Build a report](./build-a-report.md): the report reads the same file.
