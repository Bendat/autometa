---
sidebar_position: 14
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

## Skipped and pending scenarios

```text
Feature: Orders
  ○ Scenario: Tagged out (skipped: tag-filter)
  ◌ Scenario: Waits for the menu (pending: waiting for the menu)
    ✓ Given a till
    ○ When the menu loads
```

A scenario that did not run is one line, with the reason when there is one. A scenario that a step marked pending ran some steps, so it lists them. The summary counts the two apart: `Skipped` is a scenario that did not run (a tag filter, skip mode, no steps), and `Pending` is one that ended pending (a `Pending(...)` step, `skip(reason)`, a `requires` the profile does not meet), a scenario declared pending and every scenario of a dry run. Neither fails the run.

```text
Environment: default | Total: 3 | Passed: 1 | Skipped: 1 | Pending: 1 | Duration: 8 ms
```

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

A log entry is a line a step or a hook wrote with `log(...)` (`log.debug`, `log.info`, `log.warn`, `log.error`) or, in the standalone runtime, with `console.log`, `info`, `debug`, `warn` or `error`. The terminal shows it under the step that wrote it, when the scenario ends: the console is captured while a step or hook of a scenario runs, and is not written at that moment. [Logging from a step](../getting-started/authoring.md#logging-from-a-step) shows a project and its output.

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

## Retries, repeats and quarantine

These are printed from the scenario's `outcome`, so a feature that adds one adds no layout of its own.

```text
Feature: Orders
  ✓ Scenario: Sometimes (flaky: passed on attempt 2 of 3) (3 ms)
    attempt 1 failed: boom
  ✗ Scenario: Steady (2 of 20 failed)
    ✗ Then repetition 2
  ◇ Scenario: Known bad (quarantined: flaky till, till-team, since 2026-12-01)
```

A flaky pass has one dim line for each earlier attempt that did not pass. A repeated scenario says how many repetitions passed (`(5 of 5 passed)`) or how many did not (`(3 of 20 failed)`) on its line, and shows the block of the first repetition that did not pass only, and of that repetition the attempt that ended it: an attempt a retry cleared is not a failure. A repeated scenario that passed and needed a retry in any repetition is marked `(flaky)` before its count, without an attempt number, since each repetition has its own. A repetition that ends a scenario `skipped` or `pending` stops the rest, and the line gives the reason and no count. A quarantined scenario whose failure the quarantine holds is one line.

## Colour

Colour means status, and sits on the mark: `✓` green, `✗` red, `○` and `◌` dim, and the marks that say no verdict (`?`, `!`, `◔`) red. Names and step text are not coloured: a scenario that did not pass is bold, a scenario that passed is plain, a step that did not run is dim. `Feature:`, `Rule:` and the outline's keyword are bold. The first line of an error is red, and durations and locations are dim.

Without a terminal that takes colour (`NO_COLOR` is set, or the output is a pipe) the marks carry the status alone. `createTerminalReport({ color: false })` turns colour off whatever the terminal is.

## One result per scenario

The renderer draws a **scenario view**: plain data (it survives `JSON.stringify`), versioned (`version: 1`), with every string already masked by the redactor. `createScenarioViews` from `@autometa/messages/view` builds one from the events of a run, and calls you when a scenario is over. The page [Events](./events.md#one-result-per-scenario-createscenarioviews) shows the listener.

```ts
import { registerTestListener } from "@autometa/events";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { redact } from "@autometa/env";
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
