---
title: "Run on the standalone runtime"
sidebar_label: "Standalone"
description: "Run feature files with Autometa's own runtime, with no test runner."
slug: /how-to/running/standalone
---

# Run on the standalone runtime

The standalone runtime is Autometa's own: `autometa run` runs the features itself, so you install no test runner, no loader and no spec file.

## Before you start

A project with a feature, a step and a config file, such as the [quick start](../../guide/quick-start.md) builds, with `@autometa/autometa` and TypeScript installed.

## 1. Leave the runner out of the config

With no `runner` in the config, `autometa run` uses the built-in runtime. `runner: "standalone"` is the same thing, written down.

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/starter/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts"],
    },
  },
});
```

## 2. Run

```bash
pnpm exec autometa run
pnpm exec autometa run --standalone     # even when the config names another host
```

The CLI bundles your step files with esbuild, using the `builder` settings of the config, then, for each feature, asks the project which step files it can see. Every host asks the same question of the same function, so a feature runs the same steps here as anywhere else.

## 3. Add what only the standalone runtime has

- [Run feature files in parallel](./parallel-feature-files.md) with `--workers`.
- [Share set-up data with every worker](./share-set-up-data.md): a `run` fixture, `BeforeRun` and `AfterRun` happen once for the whole run, which no process of another host can promise.
- [Rerun on save](./rerun-on-save.md) with `--watch`.
- [Write a Messages stream](../../reference/technical/messages.md) with `--format messages:reports/run.ndjson`, which [Autometa Report](../../reference/technical/report.md) reads.

## Check it worked

```text title="Output" output=run-menu
Feature: The menu
  Scenario Outline: A drink is priced
    ✓ Example: A drink is priced [drink: espresso · price: 3] (5 ms)
    ✓ Example: A drink is priced [drink: latte · price: 4] (5 ms)
    ✓ Example: A drink is priced [drink: cortado · price: 4] (5 ms)
Environment: default | Total: 3 | Passed: 3 | Duration: 300 ms
```

The exit code is `1` when a scenario fails, and also when a feature or run hook (`BeforeAll`, `AfterAll` and the rest) throws, or a worker fixture's teardown does. A failed set-up hook fails the scenarios that need it. A failed tear-down hook leaves them passed and adds a line under the summary. A promise nobody awaited that rejects, or an error thrown in a callback, also adds a line there and makes the exit code `1` ([AM5003](../../reference/technical/error-codes.md#am5003)).

## Limits

- **A step left waiting is not timed out by default.** If a callback throws instead of settling the promise a step waits for, the step waits. Set `test.timeout` so that it fails. Without one, the run ends with the error and exit code `1`, and no summary, once nothing else keeps the process alive; with `--workers`, the worker ends and its file fails ([AM3501](../../reference/technical/error-codes.md#am3501)). A server or a timer the suite left open keeps the run waiting until you stop it. Vitest fails such a test with its own default timeout.
- **What rejects after the summary is not counted.** The command still writes it and exits `1`, and the summary line and a Messages stream already written do not include it. Vitest ends its worker when the tests are over, so it does not usually see one that late. With `--workers`, a worker is stopped two seconds after its teardown, and a rejection due later never happens.
- **A program that calls `runFeatures` itself** gets its process back when the call returns: a rejection after that is Node's to handle.

## Related

- [Exit codes](../../reference/technical/cli.md#exit-codes)
- [Terminal output](../../reference/technical/terminal-output.md)
- [Running without the CLI](../../concepts/for-tool-authors/running-without-the-cli.md): run the same runtime from your own program.
