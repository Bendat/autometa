---
title: "Read a Playwright run"
sidebar_label: "Playwright reports"
description: "See each step of a scenario in Playwright's reports, and print a run as autometa run does."
slug: /how-to/running/playwright-reports
---

# Read a Playwright run

Playwright's HTML report, UI mode and trace viewer show each step of a scenario, and Autometa's reporter prints a run in the terminal as `autometa run` does.

## Before you start

A suite that [runs on Playwright](./playwright.md).

## What a scenario looks like in the reports

Playwright's HTML report, UI mode and trace viewer are organised by `test.step`, so each part of a scenario is one. Titles do not change: a test is still named for its scenario and its suites are the feature, rule and outline, so `--grep` and anything else that keys on a title keeps working.

| In Autometa | In Playwright |
| --- | --- |
| A step, with its `BeforeStep` and `AfterStep` hooks | A `test.step` titled with the keyword and text (`Given the customer is Maya`), located at the step's line in the `.feature` file. The HTML report's data and the trace carry that place, and the trace includes the feature's text as a source |
| A hook of any kind | A `test.step` titled `<Kind>: <name>` (`Before: open the till`), or just `<Kind>`, located at the hook's source |
| A step that did not run because an earlier one failed | A skipped step, listed in order after the one that failed |
| A step that ends the scenario pending (`skip(reason)`) | A skipped step with the reason, and the test skipped. It is not shown as failed |
| A retry (`test.retries`) | The first attempt's steps are children of the test; each later attempt is a parent step named `Retry 1`, `Retry 2` and so on |
| `attach(name, data)` | A Playwright attachment made inside the step, so it is filed under that step |
| `log(...)`, `log.warn(...)` and the other levels | One attachment named `log` on the step that made them, one line per entry: the text of an `info` entry, and the level then the text for the others |

Steps are not boxed (`box: true`), so a failure keeps its own stack and Playwright's code frame is the failing line in your step file, not the step's line in the feature.

For this scenario, and a `Before` hook named `open the till` in `suite.ts`

```gherkin title="features/orders.feature" file=none reason="the project of the loader's own test"
Feature: Orders share what a scenario created

  Scenario: Steps share the order an earlier step placed
    Given the customer is Maya
    When the customer orders 2 latte
    Then the order was accepted
    And the order total is 8
    And the bill is 8
    And the customer is still Maya
```

with `Then the order was accepted` failing, a reporter that reads Playwright's `TestStep`s sees these steps, each with the place Playwright links it to and how it ended (the rows Playwright adds itself, such as `Before Hooks`, are left out):

```text
Before: open the till             suite.ts:6:1  passed
Given the customer is Maya        features/orders.feature:4:5  passed
When the customer orders 2 latte  features/orders.feature:5:5  passed
Then the order was accepted       features/orders.feature:6:5  failed
And the order total is 8          features/orders.feature:7:5  skipped
And the bill is 8                 features/orders.feature:8:5  skipped
And the customer is still Maya    features/orders.feature:9:5  skipped
```

The `list` reporter prints the same titles when it is asked for steps (`reporter: [["list", { printSteps: true }]]`), without the places. The HTML report and the trace hold the same rows in the same order: the failed step carries the error, and a skipped step is marked `skipped` (with the reason, for a step that ended the scenario pending).

The scenario's whole view (levels, hooks, the example's row, the keywords in the feature's language, the error's own location) travels with the test as an attachment named `_autometa-scenario`, of content type `application/vnd.autometa.scenario-view+json`. Playwright's terminal reporters, its HTML report and its trace viewer leave out an attachment whose name starts with an underscore, so you do not see it there; Autometa's reporter (below) reads it. Autometa's own records (`application/vnd.autometa.*`) are not otherwise attached.

This needs `@playwright/test` 1.51 or later, which `@autometa/playwright-executor` and `@autometa/playwright-loader` declare as their peer range.

## Autometa's reporter

Playwright's own terminal reporters print a scenario as one row, and a failure as a block that does not mention the feature. Autometa's reporter prints what `autometa run --standalone` prints, through the same renderer, so a run reads the same under either:

```ts title="playwright.config.ts" file=none reason="the example has no html reporter beside Autometa's"
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./src",
  testMatch: "**/*.spec.ts",
  reporter: [["@autometa/playwright-loader/reporter"], ["html", { open: "never" }]],
});
```

For the scenario above, with `Then the order was accepted` failing after it wrote `placed order 201` to the console, a run prints this (the block is the reporter's own output, checked by a test):

```text
Feature: Orders share what a scenario created
  ✗ Scenario: Steps share the order an earlier step placed (31 ms)
    ✓ Given the customer is Maya
    ✓ When the customer orders 2 latte
    ✗ Then the order was accepted  features/orders.feature:6
        placed order 201

        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: 200
        Received: 201

        suite.ts:11:15
           9 | Then("the order was accepted", ({ ensure }) => {
          10 |   console.log("placed order", 201);
        > 11 |   ensure(201).toBe(200);
             |               ^
          12 | });
        7 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ○ And the order total is 8
    ○ And the bill is 8
    ○ And the customer is still Maya
Total: 1 | Failed: 1 | Duration: 1.73 s
```

A scenario that passed is one line, a scenario that did not pass lists its steps, and the error is under the step that failed, with its code frame. The layout, the colours and what a step's log entries look like are described on [Terminal output](../../reference/technical/terminal-output.md); [Under Playwright](../../reference/technical/terminal-output.md#under-playwright) says what differs.

- **Beside Playwright's other reporters.** It prints to the terminal, so Playwright adds no terminal reporter of its own: it takes the place of `list`, `line` and `dot`. Pick one of them. `html`, `junit`, `json`, `blob` and trace recording need nothing from it, run beside it and gain the steps above, so `reporter: [[...], ["html", { open: "never" }]]` prints the run once and writes the report as well. Listing `list` as well prints every scenario twice.
- **The console.** What a step writes with `console.log` and `console.error` is under that step (secrets in it are masked: see the next point). Playwright captures a test's output; the reporter puts each line under the step that was open when it arrived (standard output as `info`, standard error as `warn`). Nothing is patched, and a line that arrives with no test (a global setup, a web server) is written as it comes.
- **Secrets are masked at the source.** A secret the run knows (a variable declared `.secret()` in an env, a variable whose name looks like one, a name in `reporting.redact`) is masked in what a step prints, as `‹RELAY_TOKEN›`. The Playwright worker wraps `console.log`, `info`, `debug`, `warn` and `error` once and masks the text **before Playwright captures it**, so the secret is in none of Autometa's reporter's output, Playwright's raw standard output, its HTML report (the test's stdout and stderr), its JSON report and its trace. A call whose text holds no secret reaches Playwright untouched. What is not masked: other console methods (`dir`, `table`, `group`, `trace`), direct writes to `process.stdout` and `process.stderr`, and output of a process other than the worker. The strings of the scenario's view (errors, `log(...)` entries) are masked by the redactor as in the standalone runtime, so the reporter shows them masked; Playwright's own HTML report shows an error's message as it was thrown, so keep a secret out of an error message. Playwright's own run metadata is not touched either: on CI it puts the repository's diff in its reports (`config.metadata.gitDiff`), which holds a secret as a source file writes it, if you wrote one there.
- **As the run goes.** A scenario's block is written when its test ends. With several workers the blocks arrive in the order the tests finish, never mixed line by line, and a feature's heading is written again when another feature's scenario came between.
- **Tests that are not scenarios.** A plain `*.spec.ts` test in the same run, a scenario that timed out before it ended and a scenario Playwright skipped are drawn from the steps Playwright records, in the same layout and with no keywords.
- **Hooks.** Only hooks you wrote are listed: a named hook (`Before: open the till`) or one in your own files. The hooks Autometa registers itself are not, unless one failed. Playwright's own HTML report and trace still show every row.

The options go in the config, after the reporter's name:

```ts title="playwright.config.ts" file=none reason="one line of the config, with the reporter's options"
reporter: [["@autometa/playwright-loader/reporter", { logs: "all", stack: "full" }]],
```

| Option | Default | What it does |
| --- | --- | --- |
| `logs` | `"auto"` | Which log entries a scenario that passed shows: `"auto"` (the console's and `warn` and `error`), `"all"`, or `"failed"` (only for scenarios that did not pass). A scenario that did not pass always shows all. |
| `stack` | `"project"` | `"full"` prints every frame of an error's stack. The environment variable `AUTOMETA_STACK=full` does the same. |
| `color` | what the terminal supports | `false` turns colour off. `NO_COLOR` and a pipe do too. |
| `notSelected` | `false` | `true` lists each scenario the tag filter left out, `(not selected)`. The summary line counts them either way, as `Not selected`. |
| `root` | the folder of the Playwright config | The folder the feature and step files in a scenario's view are relative to, which the reporter reads to print a code frame. Set it when the Autometa project's root is not the Playwright config's folder. |

The reporter reads the scenario's view from the `_autometa-scenario` attachment above, which `@autometa/playwright-executor` attaches to each test. A test that has none is drawn from Playwright's steps instead.

## Related

- [Run on Playwright](./playwright.md)
- [Terminal output](../../reference/technical/terminal-output.md)
