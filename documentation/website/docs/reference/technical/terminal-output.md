---
title: "Terminal output"
sidebar_label: "Terminal output"
description: "What each host prints to the terminal while a run goes."
slug: /reference/technical/terminal-output
---

# Terminal output

A run prints one block for each scenario, **when the scenario ends**. A scenario that passed is one line. A scenario that did not pass lists its steps in order, and the error is printed **under the step that failed**, so the message, the step and the code are read as one thing.

The layout is the work of one renderer, `createTerminalReport` from `@autometa/messages/terminal`. It draws a [scenario view](#one-result-per-scenario), which is plain data, so the same layout can be drawn by any runtime that has the scenario's events.

The standalone runtime (`autometa run --standalone`) prints through this renderer. It prints **as the run goes**: a scenario's block is written the moment the scenario ends, and nothing is held back to the end of the run except the summary line, so a run that hangs has already shown what finished. The blocks below are what the renderer writes: each is produced by a test (`packages/messages/src/terminal/__tests__/docs-output.test.ts`), so they are never out of date.

## A scenario that passed

```text
Feature: Orders share what a scenario created
  ✓ Scenario: A later step adds to what an earlier one stored (4 ms)
  ✓ Scenario: A refused order is kept whole, status and all (2 ms)
```

One line each: the mark, the keyword and name, and how long it took. No steps, no hooks, no locations. Nothing is shown for a scenario that passed unless a [log entry](#log-entries) asks to be.

## A scenario that failed

```text
Feature: Orders share what a scenario created
  ✗ Scenario: Steps share the order an earlier step placed (48 ms)
    ✓ Given the customer is Maya
    ✓ When the customer orders 2 latte
    ✗ Then the order was accepted  src/groups/api/orders/orders.feature:6
        placed order 201

        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: 200
        Received: 201

        src/groups/api/orders/orders.steps.ts:43:31
          41 | Then("the order was accepted", ({ state, ensure }) => {
          42 |   console.log("placed order", state.placed.status);
        > 43 |   ensure(state.placed.status).toBe(200);
             |                               ^
          44 | });
        4 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ○ And the order total is 8
    ○ And the bill is 8
    ○ And the customer is still "Maya"
```

Under the step that failed, indented, in this order:

1. Its [log entries](#log-entries) and attachments (`placed order 201`).
2. A blank line, then the error: its name and the first line of its message in red, then the rest of the message exactly as it was thrown.
3. A blank line, then the place the error was thrown from, with a code frame (two lines above, one below).
4. The project's other frames, if any, and a line saying how many frames were hidden.

The steps after the failure are `○` and dim: not run. Steps that came from a `Background` are listed with the scenario's own. The step that failed shows the line of the feature it is on; no other step does, because the steps of a scenario are in the feature in order.

### Whose frame is whose

The code frame is at **the first frame of the stack that is your project's**. A frame is not yours when it is Node's, when it is in a dependency (anything under a `node_modules` folder: commander's `parseAsync`, a client library), or when it is in an installed Autometa package or in one of the packages of the Autometa workspace. A package whose `package.json` says `"private": true` is never the framework: the examples of this repository are private packages, so their step files are projects, like yours.

When the stack has no frame of yours (a step that timed out, an error thrown from a callback Node made, a failure that surfaced inside a dependency) the code frame is at the step definition, under the heading `Step definition`, or is left out when there is no definition to point at (a step that nothing matched). A code frame never points into a dependency.

```text
Feature: Orders
  ✗ Scenario: Times out
    ✗ Then it answers  orders.feature:7
        ExecutionTimeoutError: step timed out

        Step definition src/groups/api/orders/orders.steps.ts:41
          39 | // line 39
          40 | // line 40
        > 41 | Then("the order was accepted", ({ state, ensure }) => {
             | ^
          42 |   console.log("placed order", state.placed.status);
        1 frame inside Autometa hidden (AUTOMETA_STACK=full shows them)
```

The frames of Node, of Autometa and of dependencies are not printed; one dim line says how many were hidden. The frames of yours after the first are printed as `at ...` lines, up to eight, then `… n more`.

Set `AUTOMETA_STACK=full` to print every frame, in order, and no hidden-frames line. It is an environment variable, and not a flag of one command, so it means the same under every host.

### Where the line numbers come from

Autometa's packages ship built files, and a step file is TypeScript, so every `file:line` in a frame, a code frame or a `Step definition` line is a position in a built file that a source map turns back into a position in the source. Each package publishes its maps next to its built files, and each map is checked against the source it came from: for every package the repository's `scripts/source-maps.spec.ts` takes functions, classes and constants it declares, finds them in the built `.js` and `.cjs` files, follows them through the map, and expects the line they are declared on. A map that is off by even one line fails it.

`AUTOMETA_STACK=full` shows the frames inside Autometa, and each of them names the line of the package's source that ran. This is the same failure as above, a step that compared a total of 13 with the 12 it got, with the hidden frames shown:

```text
        src/groups/api/bills/bills.steps.ts:22:41
          20 |
          21 | Then("the bills client reads a total of {int} at {string}", async (total: number, path: string, { app, ensure }) => {
        > 22 |   ensure(await app.billsClient.total()).toEqual({ total: total + 1, path });
             |                                         ^
          23 | });
        at _EnsureChainImpl.fail (packages/assertions/src/ensure.ts:1711:11)
        at assertToEqual (packages/assertions/src/matchers/equality.ts:31:9)
        at _EnsureChainImpl.toEqual (packages/assertions/src/ensure.ts:1232:5)
        at Object.<anonymous> (src/groups/api/bills/bills.steps.ts:22:41)
        at withStep (packages/suite-tree/src/executor.ts:706:12)
```

Line 1711 of `ensure.ts` is the `throw new EnsureError(...)`, line 31 of `equality.ts` is the `ctx.fail("toEqual", ...)` call and line 706 of `executor.ts` is the `return await (where.timeout === undefined ? ...)` that runs the step.

## Hooks

A hook appears only when it failed or has something to show: a line like a step's, with the hook's label, and the same block under it. A hook that passed and wrote nothing is not printed.

```text
Feature: Orders
  ✗ Scenario: Slow
    ✗ After: close the till
        ExecutionTimeoutError: till stuck
    ExecutionTimeoutError: Scenario timed out after 5000 ms
```

A failure that no step or hook owns (the scenario timed out) is printed after the steps.

A `BeforeRun` hook that threw is written once, under its name and its node, above the features; each scenario it reaches says which hook stopped it. The output is the same with and without `--workers`:

```text
✗ BeforeRun "open the till" of "root"
  Error: the till would not open
Feature: Orders
  ✗ Scenario: an order is taken (1 ms)
    ○ Given an order is placed
    Error: BeforeRun "open the till" of "root" failed, so this scenario did not run. Its error is reported once, under that hook.
```

A `BeforeAll` hook that threw is printed in each scenario it was setting up, above the steps that did not run:

```text
  ✗ Scenario: an order is taken (1 ms)
    ✗ BeforeAll: open the till  src/suite.ts:7
        Error: the till would not open
    ○ Given an order is placed
```

A rejection or an error nothing handled belongs to no scenario. The summary line counts them as `Errors`, and each is written after it ([AM5003](./error-codes.md#am5003)):

```text
Environment: default | Total: 2 | Passed: 2 | Duration: 32 ms | Errors: 1
✗ AM5003: A promise rejected and nothing handled it: Error: the receipt was lost
```

## Skipped, pending and not selected scenarios

```text
Feature: Orders
  ○ Scenario: Gift cards (skipped: skip-tag)
  ◌ Scenario: Waits for the menu (pending: waiting for the menu)
    ✓ Given a till
    ○ When the menu loads
```

A scenario that did not run is one line, with the reason when there is one. A scenario that a step marked pending ran some steps, so it lists them. The summary counts the two apart: `Skipped` is a scenario the run selected and did not run (`test.skipTag`, which is `@skip` by default, skip mode, no steps), and `Pending` is one that ended pending (a `Pending(...)` step, `skip(reason)`, a `requires` the profile does not meet), a scenario declared pending and every scenario of a dry run. Neither fails the run.

```text
Environment: default | Total: 3 | Passed: 1 | Skipped: 1 | Pending: 1 | Duration: 8 ms
```

**A scenario the tag filter leaves out is not selected**, which is not skipped: `--tags`, `test.tagFilter` or `test.exclude` chose the run without it. The run does not list it and does not count it in `Total`; the summary says how many there were.

```text
Environment: default | Total: 3 | Passed: 1 | Skipped: 1 | Pending: 1 | Not selected: 312 | Duration: 8 ms
```

`autometa run --verbose` lists each one:

```text
Feature: Orders
  ○ Scenario: Refunds (not selected)
```

`-g`, `-m` and feature paths leave whole files unloaded, so their scenarios are in neither list nor count. Vitest, Jest and Playwright's own reporters show a scenario the filter left out as a skipped test.

## A feature that could not load

A feature that cannot be placed or whose files fail to load has no scenario to hang its error on. It is printed under its own name, in red, with the error's message under it, and the run goes on with the other features. Its stack is the command's own, so only the message and its code are shown.

```text
Feature: Orders share what a scenario created
  ✓ Scenario: The root steps run (3 ms)
✗ src/groups/ghost/ghost.feature
  ProjectError: AM2108: Feature "src/groups/ghost/ghost.feature" is under "src/groups" and implies group "ghost", but "ghost" is not declared in config.modules.groups.
```

## Rows of a Scenario Outline

An outline's heading is written once, above its rows. Every row has the outline's name, so a row says its values: a row that passed, in brackets after its name, and a row that did not pass on one dim line under it, above its steps.

```text
Feature: Orders
  Rule: Cards
    Scenario Outline: Paying by <method>
      ✓ Example: Paying by voucher [method: voucher]
      ✗ Example: Paying by cash
        method: cash · amount: 5
        ✗ Given a till
```

When scenarios of two features finish in turn (several workers, say), each switch writes the feature's heading again, so a line is never far from the heading it belongs to.

## Log entries

A log entry is a line a step or a hook wrote with `log(...)` (`log.debug`, `log.info`, `log.warn`, `log.error`) or, in the standalone runtime, with `console.log`, `info`, `debug`, `warn` or `error`. The terminal shows it under the step that wrote it, when the scenario ends: the console is captured while a step or hook of a scenario runs, and is not written at that moment. [Logging from a step](../../guide/authoring.md#logging-from-a-step) shows a project and its output.

- A scenario that **did not pass** shows every entry of every step, in order.
- A scenario that **passed** shows the entries from the console, and the entries at `warn` or `error`, each under a dim line naming its step. The entries `log` wrote at `info` or `debug` are for the report and for a failure: they are breadcrumbs.

```text
Feature: Orders
  ✓ Scenario: Logs
    Given a loud step
        seen now
        warn  slow
        error broke
```

`warn` and `error` entries start with the word, in yellow and red. A `debug` entry is dim. Attachments of a scenario that did not pass are one dim line each, after the entries: `attached order payload (application/json, 1.2 kB)`. Autometa's own records (`application/vnd.autometa.*`) are not listed, and a body is never printed.

The option `logs` of `createTerminalReport` changes this: `"auto"` is the rule above, `"all"` shows every entry of every scenario, `"failed"` shows entries only for scenarios that did not pass.

## CI log groups

In GitHub Actions, GitLab CI and Azure Pipelines, `autometa run` on the built-in runtime folds each scenario that passed into a collapsed group. [`reporting.ciGroups`](./configuration.md#reportingcigroups) and `--ci-groups` choose the syntax or turn it off.

- One group holds one scenario: its line and the entries under it. The headings of its feature, rule and outline stay outside, so they are always visible. Groups are not nested.
- The group's title is `✓ <feature> › <scenario> (<duration>)`. A row of a Scenario Outline has its values after its name.
- A scenario that did not pass is never folded. Skipped and pending scenarios are written as they are.
- With `--workers`, a scenario is written in one piece, so its group holds its own lines only.
- The lines inside a group are the masked lines the report writes anywhere else, and the titles and annotations are masked too.

On GitHub, a failed scenario is followed by an [error annotation](https://docs.github.com/en/actions/reference/workflow-commands-for-github-actions#setting-an-error-message) at the failing step's line in the feature file, with the error's name and message. The file is named from `GITHUB_WORKSPACE`, so a project in a folder of the repository is annotated too. GitLab and Azure get no annotation.

### Limits

- Under Vitest, Jest and Playwright the runner owns the output, and nothing is folded.
- What a scenario writes straight to the terminal (`test.console: "inherit"`, `process.stdout.write`) appears as it is written, outside the group.

## Retries, repeats and quarantine

These are printed from the scenario's `outcome`, so a feature that adds one adds no layout of its own.

```text
Feature: Orders
  ✓ Scenario: Sometimes (flaky: passed on attempt 2 of 3) (3 ms)
    attempt 1 failed: boom
  ✗ Scenario: Steady (2 of 20 failed)
    ✗ Then repetition 2
  ◇ Scenario: Known bad (quarantined: flaky till, till-team, since 2026-12-01)
    ✗ Given the till drops the sale
        Error: drawer jammed
```

A flaky pass has one dim line for each earlier attempt that did not pass. A repeated scenario says how many repetitions passed (`(5 of 5 passed)`) or how many did not (`(3 of 20 failed)`) on its line, and shows the block of the first repetition that did not pass only, and of that repetition the attempt that ended it: an attempt a retry cleared is not a failure. A repeated scenario that passed and needed a retry in any repetition is marked `(flaky)` before its count, without an attempt number, since each repetition has its own. A repetition that ends a scenario `skipped` or `pending` stops the rest, and the line gives the reason and no count. A quarantined scenario whose failure the quarantine holds has the `◇` mark in place of `✗`, and under it the same block as a failure: its steps, and the last error under the step that failed. The standalone runtime and the Playwright reporter both write it.

## Under Playwright

`@autometa/playwright-loader/reporter` ([set up in Runners & loaders](../../how-to/running/runners.md)) prints through the same renderer, as each test ends, so everything above holds. What differs is where its facts come from, and the few it adds because Playwright knows more than the scenario does.

**The project.** When a run has more than one Playwright project, the project's name is written dim after the scenario's name. A run with one project says nothing.

```text
Feature: Orders
  ✓ Scenario: Pays by card [chromium] (4 ms)
  ✓ Scenario: Pays by card [firefox] (4 ms)
```

**Retries are Playwright's.** A test that failed and has retries left prints nothing yet: its retry's block says what happened to it. A retry that passes is a flaky pass, with one dim line for each attempt that did not; a retry that fails again is a block of its own, with the earlier attempts as dim lines.

```text
Feature: Orders share what a scenario created
  ✓ Scenario: Steps share the order an earlier step placed (flaky: passed on attempt 2 of 2) (3 ms)
    attempt 1 failed: ensure(received).toBe(expected)
```

If the run is stopped before a retry comes, the attempt that was held is printed when the run ends. Autometa's own retries (`test.retries` in `autometa.config.ts`) and Playwright's count together in these lines.

**The console.** Under the standalone runtime the console is captured while a step runs (see [Log entries](#log-entries)). Under Playwright nothing is captured by Autometa (the worker only masks secrets in what a step prints, before Playwright sees it): Playwright captures the test's standard output and standard error, and the reporter puts each line under the step that was open when it arrived, as a `console` entry, `info` from standard output and `warn` from standard error. The colour Playwright's workers give a console line (`console.log("a", 1)` has the `1` in yellow) is dropped, as it is in the standalone runtime. `log(...)` entries come with the scenario's view and keep their level. The rule for which entries a scenario that passed shows is the one above.

**Playwright's status wins where it knows more.** A scenario that timed out is failed, with Playwright's message when no step owns an error. A scenario that ended `inconclusive`, `judge-error` or `budget-exceeded` keeps that status (the executor fails the Playwright test to carry it): it shows its marker and has its own counter in the summary; a timeout overrides it. An interrupted test is not a failure. A test marked `test.fail()` that failed is a pass, and one that passed is a failure that says `Expected to fail, but passed.`.

**A test with no view.** A plain `*.spec.ts` test, a scenario that timed out before it ended and a scenario Playwright skipped without running it carry no scenario view. They are drawn from the steps Playwright recorded, in the same layout, with the `describe`s as headings and no keywords. A step's error is under it, with its code frame taken from the first frame of the stack that is in your project.

```text
Till
  ✗ takes cash (12 ms)
    ✓ open the till
    ✗ take the cash  specs/plain.spec.ts:6
        Error: no cash

        Expected: 2
        Received: 1

        specs/plain.spec.ts:7:9
```

**The summary line** is the standalone one, without the environment (Playwright has none), with Playwright's counts and its duration: `Total: 48 | Passed: 47 | Skipped: 1 | Duration: 5.81 s`. A scenario that ended pending is counted as `Pending`, though Playwright calls the test skipped, and a scenario a quarantine entry holds is counted as `Held` (the executor ends its Playwright test skipped), so the run does not fail for it.

**Every failure a test has prints.** A test with one failure shows it under its step, or under the test when no step owns it. A test with several (`expect.soft` assertions outside any `test.step`, or a teardown that failed after the body did) shows each as its own failed row, named by Playwright's own title for the assertion where it has one. A value thrown that is no `Error` (`throw "connection refused"`) is shown as what it says.

## With workers

With `--workers` above `1` ([Workers](./cli.md#workers)) the report is the one a single process writes. Only the CLI's main process draws it, and a worker sends it what it ran: the feature files print in the order they were handed out to the workers (file order), whichever finishes first. The [serial files](./cli.md#serial-files) are handed out last, so they print last. A feature file that is done while an earlier one is still running is held, and is drawn the moment the earlier one is done; the earliest unfinished file prints live. The summary line is written once and ends with the number of workers:

```text
Environment: default | Total: 48 | Passed: 47 | Pending: 1 | Duration: 693 ms | Workers: 3
```

A line a worker itself writes to stdout or stderr (a `console.log` outside a step, a server's banner) is passed through at once, with the worker's number in dim in front. A worker masks its own output with the secrets it registered, before it sends a line, and the main process masks it again with its own, so a secret is masked wherever it was registered:

```text
[2] listening on 4010
```

On a terminal, the run keeps one status line below the report while it runs, redrawn in place and cleared before anything else is written:

```text
Running 3 of 5 features on 2 workers · 2 passed · 1 failed · ledger.feature
```

The failed count is red and is left out while it is `0`. The line is not written when the output is not a terminal (CI, a pipe, a file). [The status line](./cli.md#the-status-line) says what each part counts.

A worker that dies fails the scenario it was running with [AM3501](./error-codes.md#am3501) and shows the scenarios of its file that had not started as skipped (`skipped: worker-ended`); one line for each dead worker follows the summary:

```text
  ○ Scenario: a scenario after the crash (skipped: worker-ended)
Environment: default | Total: 5 | Passed: 3 | Failed: 1 | Skipped: 1 | Duration: 2.57 s | Workers: 2
✗ AM3501: worker 1 ended (signal SIGKILL) while it had features/3-crash.feature
```

After Ctrl-C the report ends with `Interrupted: the run was stopped with Ctrl-C; what had run is reported above.` and the exit code is `130`.

## Colour

Colour means status, and sits on the mark: `✓` green, `✗` red, `○` and `◌` dim, and the marks that say no verdict (`?`, `!`, `◔`) red. Names and step text are not coloured: a scenario that did not pass is bold, a scenario that passed is plain, a step that did not run is dim. `Feature:`, `Rule:` and the outline's keyword are bold. The first line of an error is red, and durations and locations are dim.

Without a terminal that takes colour (`NO_COLOR` is set, or the output is a pipe) the marks carry the status alone. `createTerminalReport({ color: false })` turns colour off whatever the terminal is.

## One result per scenario

The renderer draws a **scenario view**: plain data (it survives `JSON.stringify`), versioned (`version: 1`), with every string already masked by the redactor. `createScenarioViews` from `@autometa/messages/view` builds one from the events of a run, and calls you when a scenario is over. The page [Events](./events.md#one-result-per-scenario-createscenarioviews) shows the listener.

```ts
import { registerTestListener } from "@autometa/autometa/events";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { redact } from "@autometa/autometa/env";
import { createScenarioViews } from "@autometa/messages/view";
import { createTerminalReport } from "@autometa/messages/terminal";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const report = createTerminalReport({
  write: (line) => process.stdout.write(`${line}\n`),
  readSource: (file) => {
    try {
      return readFileSync(join(root, file), "utf8");
    } catch {
      return undefined;
    }
  },
});

registerTestListener(
  createScenarioViews({ root, redact, isFrameworkFile: isFrameworkStackFile, onScenario: (view) => report.scenario(view) })
);
```

`write` is called once for each line, without a line end. `readSource` gets a file as the view names it (relative to the project root, with forward slashes) and answers its text; without it no code frame is printed.

## Environment variables

| Variable | Effect |
| --- | --- |
| `AUTOMETA_STACK` | `full` prints every frame of a stack, including the frames of Node and of Autometa. Anything else hides them. `createTerminalReport({ stack })` overrides it. |
| `AUTOMETA_CONSOLE` | `inherit` leaves the console alone for one run: a step's `console.log` is written at once and is no log entry. Anything else, and no value, captures it. It overrides `test.console`. |
| `NO_COLOR` | A non-empty value turns colour off. `FORCE_COLOR` turns it on. |
