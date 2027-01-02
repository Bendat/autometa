---
title: "Verify your project"
sidebar_label: "Verify your project"
description: "Check that a project is wired correctly before you run it."
slug: /how-to/checking/verify-your-project
---

# Verify your project

`autometa verify` answers one question: **is this project right yet?** It checks the project in stages, cheapest first, runs no scenario and starts no service, and stops at the first stage that fails, so a failure points at the next thing to fix. It is the command an agent runs after editing a feature or a step file, and the command a pull request runs before the test suite.

| Stage | What it proves | Costs |
| --- | --- | --- |
| `parse` | the config loads, every step and support file imports, every feature parses, and `-g`, `-m`, `-t` and the paths name something that exists | about the time `autometa steps` takes |
| `resolve` | every step in the selected scenarios has exactly one definition its feature can see: not undefined, not ambiguous, not out of scope. On a suite tree it also checks the step's table and doc string against the options of the definition it binds to: [tables and doc strings](#tables-and-doc-strings) | milliseconds |
| `bind` | the parameter types convert the arguments the features give them, for every row of an outline: see [Parameter types and `bind`](#parameter-types-and-bind) | milliseconds |

`verify` is built on the checks you may already know: `parse` is what [`autometa steps`](./check-your-steps.md) and the [preflight](./preflight.md) load, `resolve` is `steps`' undefined, ambiguous and out-of-scope findings (the same text, the same codes), and `bind` runs the conversion `autometa run` does before it calls a step. No handler, hook or fixture runs. The command reference is [`autometa verify`](../../reference/technical/cli.md#autometa-verify).

## Before you start

A project with a config file, a root and at least one feature. Nothing needs to be running.

## Run it

The examples use the project from [Check your steps](./check-your-steps.md): two groups, `back-office` and `counter`, with scoped steps, and three mistakes in it. With those files in place:

```bash
pnpm exec autometa verify
```

```text
Profile: default

  parse    ok       189 ms
  resolve  failed   10 ms     3 findings
  bind     skipped  blocked-by:resolve

Undefined steps (1)
  src/groups/back-office/stock-take/stock-take.feature
    line 8  When the manager checks the delivery
      AM2101: no definition matches; runs on "back-office/stock-take"

Ambiguous steps (1)
  src/groups/counter/tabs/tabs.feature
    line 7  And a barista arrives
      AM2102: matches 2 definitions on one node; a run takes the first
      - Given "a barista arrives"  [counter]  src/groups/counter/counter.steps.ts:3
      - Given "a {word} arrives"  [counter]  src/groups/counter/counter.steps.ts:4

Steps defined out of scope (1)
  src/groups/back-office/stock-take/stock-take.feature
    line 9  And a barista arrives
      AM2103: runs on "back-office/stock-take", which does not see:
      - Given "a barista arrives"  [counter]  src/groups/counter/counter.steps.ts:3
      - Given "a {word} arrives"  [counter]  src/groups/counter/counter.steps.ts:4

Checked 8 steps in 2 scenarios across 2 features.
Not ok (exit 4).
Rerun: autometa verify
rev 1954c8651c6f
```

The table at the top is the loop's state: `parse` passed, `resolve` failed, and `bind` did not run because it would be checking steps that have no definition (`blocked-by:resolve`). The findings are in the block style of `autometa steps`, grouped by kind and then by feature file, each with the line to open. The last lines are the exit code, the command that repeats this run, and the project's `rev`: a hash of the config, the feature files and the step files, which changes whenever one of them does, so a tool can tell that what it read earlier is stale.

To see every stage at once, whatever fails, pass `--all-stages`. A stage that needs what a failed stage did not produce (a project that did not load) is still `blocked-by:parse`; one that can work with what exists runs on it.

## Fix it, and run again

The ambiguity and the out-of-scope step have one cause: `a barista arrives` is defined in the `counter` group, and the `back-office` feature uses it too. Move it to the root, drop the twin (which leaves `counter.steps.ts` empty, so delete the file), and define the missing `When` in `back-office`:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;

Given("the till is open", () => {});
Given("a customer is signed in", () => {});
Given("a barista arrives", () => {});
```

```ts title="src/groups/back-office/back-office.steps.ts"
import { Given, When } from "#groups/back-office";

Given("a manager signs in", () => {});
Given("the audit log is empty", () => {});
When("the manager checks the delivery", () => {});
```

```bash
pnpm exec autometa verify
```

```text
Profile: default

  parse    ok       235 ms
  resolve  ok       9 ms
  bind     ok       0 ms

Checked 8 steps in 2 scenarios across 2 features.
ok: nothing to fix.
rev dcd6daab3ffa
```

The exit code is `0`, and there is no `Rerun` line because there is nothing to rerun.

## Verify only what you changed

On a large project, `--changed` verifies the features your edits reach. It asks git what differs from `HEAD` (edited, deleted and new files that are not ignored), and maps each file onto the features worth checking:

- a changed **feature file** is itself;
- a changed **step file** reaches every feature with a scenario that uses one of its definitions (or that matches one it cannot see, or two of them), every feature under the same group or module that still has an undefined step, because a new definition may be the one that fixes it, and every feature under it that runs a broader (root or group) definition, because a definition you removed from the file may have been overriding it;
- a deleted step file reaches every feature its folder fed;
- the **config**, a **support** file or an **event** file applies everywhere, so the whole selection is verified;
- any other code file (a page object or a helper a step imports) is placed with the import graph of your config, step, support and event files: it counts as a change to each file that imports it, directly or through other files (a helper your config imports applies everywhere, as the config does). A step file that registers no definition itself, such as a shared suite listed in `roots.steps`, is placed the same way. A helper that none of them imports reaches no feature, and the output says so.

Commit the fixed project, then add a scenario to the tabs feature:

```gherkin title="src/groups/counter/tabs/tabs.feature"
Feature: Tabs

  @smoke
  Scenario: A customer fills a tab
    Given a customer is signed in
    And the tab has 2 items
    And a barista arrives

  Scenario: A customer looks and leaves
    Given a customer is signed in
    And a barista arrives
    And the tab has 0 items
```

```bash
pnpm exec autometa verify --changed
```

```text
Profile: default
Changed since HEAD: 1 file, reaching 1 feature.

  parse    ok       346 ms
  resolve  ok       13 ms
  bind     ok       0 ms

Checked 6 steps in 2 scenarios across 1 feature.
ok: nothing to fix.
rev a676fcdbf8ca
```

The project is loaded whole, because a step file anywhere may define what the feature uses; only the resolve and bind stages are narrowed to the reached features. `--since <ref>` compares with a branch or commit instead of `HEAD`: `autometa verify --since origin/main` is what changed on this branch since it left `main`, whatever `main` has gained since. `-g`, `-m`, `-t` and paths narrow the same set further.

## Tables and doc strings

On a suite tree a step declares the table and doc string it reads, in its options, and a step that declares none has none ([AM2302](../../reference/technical/error-codes.md#am2302) for a table, [AM2309](../../reference/technical/error-codes.md#am2309) for a doc string). A run fails such a scenario when the step starts. `verify` finds the same mismatches before anything runs: the `resolve` stage binds each step to its definition, then checks what the feature step has under it against the definition's options. The findings are errors at the feature file's line, with the code the step's start gives:

| Code | The feature | The definition |
| --- | --- | --- |
| [`AM2302`](../../reference/technical/error-codes.md#am2302) | gives the step a table | declares none |
| [`AM2309`](../../reference/technical/error-codes.md#am2309) | gives the step a doc string | declares none |
| [`AM2301`](../../reference/technical/error-codes.md#am2301), [`AM2309`](../../reference/technical/error-codes.md#am2309) | gives no table, or no doc string | declares one that is not `.optional()` |
| [`AM2304`](../../reference/technical/error-codes.md#am2304) | writes a table header no declared column reads | declares columns with `tableOf({ ... })` and neither `extraColumns: "ignore"` nor an `extraColumns` cell type |
| [`AM2303`](../../reference/technical/error-codes.md#am2303) | writes a table without a header for a declared column | declares a column that is not optional |
| [`AM2312`](../../reference/technical/error-codes.md#am2312) | writes two headers that read as one column | declares that column |

The column checks read the table's header only (its first row, or its first column for a step that transposes it); a cell that does not fit its column's type is found when the step runs. A header that is an outline's `<placeholder>` is left to the run. A step that declares `tableOf().optional()` or `docStringOf().optional()` is fine either way. The check is against the definition the step binds to, so a step defined on a node outside the feature's chain (under `stepScoping: global`) is checked against its own options.

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, Then, tableOf } = root;

Given("these refills are due", { table: tableOf() }, () => {});
Then("the shop shows today's opening hours", () => {});
```

```gherkin title="src/features/refills.feature"
Feature: Refills

  Scenario: A table the step does not declare
    Given these refills are due
      | drink | size |
      | Latte | L    |
    Then the shop shows today's opening hours
      | day    | hours       |
      | Monday | 08:00-17:00 |
```

```bash
pnpm exec autometa verify
```

```text
Profile: default

  parse    ok       201 ms
  resolve  failed   7 ms      1 finding
  bind     skipped  blocked-by:resolve

Steps whose table or doc string does not fit their definition (1)
  src/features/refills.feature
    line 7  Then the shop shows today's opening hours
      AM2302: Then("the shop shows today's opening hours") has a table in the feature, but its definition declares none. Declare it in the step's options, { table: tableOf() }, or remove the table from the feature. Feature step: src/features/refills.feature:7. Definition: Then "the shop shows today's opening hours" on the root (src/suite.ts:7).

Checked 2 steps in 1 scenario across 1 feature.
Not ok (exit 4).
Rerun: autometa verify
rev 5d0e2c1b7a94
```

`--json` carries the same finding with its `location` (the feature file and line) and, under `details`, the step and the definition's file and line. The preflight of `autometa run` prints the finding too and goes on, as it does for an undefined step; the scenario then fails with the same code when the step starts, and `--no-preflight` shows only that failure.

## Parameter types and `bind`

A step can match its expression and still fail when a run starts: the parameter type that converts the argument can throw. `bind` is the stage that converts every argument, for every example row of an outline, without calling a handler.

On a suite tree, `bind` converts each argument with the parameter types of the feature's own node: the types the node declares and the ones above it. This small project has a `{weekday}` type that rejects anything that is not a delivery day:

```ts title="src/suite.ts"
import { defineParameterType, defineSuite } from "@autometa/autometa";

const DELIVERY_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"];

const weekday = defineParameterType({
  name: "weekday",
  regexp: /[a-z]+/,
  transformer: (text: string) => {
    if (!DELIVERY_DAYS.includes(text)) {
      throw new Error(`"${text}" is not a delivery day`);
    }
    return text;
  },
});

export const root = defineSuite({ parameterTypes: [weekday] });
export const { Given, When } = root;

Given("a parcel is booked", () => {});
When("the courier delivers on {weekday}", () => {});
```

```gherkin title="src/features/delivery.feature"
Feature: Delivery

  Scenario Outline: The courier delivers
    Given a parcel is booked
    When the courier delivers on <day>

    Examples:
      | day      |
      | monday   |
      | blursday |
```

```bash
pnpm exec autometa verify
```

```text
Profile: default

  parse    ok       262 ms
  resolve  ok       6 ms
  bind     failed   0 ms      1 finding

Step arguments that do not convert (1)
  src/features/delivery.feature
    line 5  When the courier delivers on blursday
      AM2110: "blursday" is not a delivery day
      defined at src/suite.ts:20

Checked 2 steps in 1 scenario across 1 feature.
Not ok (exit 4).
Rerun: autometa verify
rev bf77e95fc9c4
```

`resolve` passed because `the courier delivers on blursday` matches `{weekday}`, which is only a pattern. `bind` converts the argument and finds what the run would: the transformer throws, so the finding is [AM2110](../../reference/technical/error-codes.md#am2110), at the feature line and with the definition's file and line. A run without `verify` fails the same row when the scenario starts:

```bash
pnpm exec autometa run --standalone
```

```text
Feature: Delivery
  Scenario Outline: The courier delivers
    ✓ Example: The courier delivers [day: monday] (4 ms)
    ✗ Example: The courier delivers (12 ms)
      day: blursday
      ✓ Given a parcel is booked
      ✗ When the courier delivers on blursday  src/features/delivery.feature:5
          Error: "blursday" is not a delivery day
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 19 ms
```

A transformer can [take the world](../steps-and-data/cucumber-expressions.md#read-the-scenario-in-a-transformer), which `bind` does not have. It calls such a transformer with a stand-in: when the transformer reads it, the step is counted as left for the run ("convert arguments with the scenario's world") and not reported, and when it throws before reading it, that is `AM2110`. What a transformer does before it first reads the world happens in `verify` too. `this` is not the world, in `bind` or in a run: a transformer that reads `this.app` throws, and `bind` reports it.

## A block that holds nothing to run

A scenario with no steps, an outline with no example rows, a `Rule:` with no scenarios and a Background with no steps are drafts, or lines lost in a merge. `verify` names each one as an [AM2113](../../reference/technical/error-codes.md#am2113) warning, with its file and line, and still exits `0`:

```text
Warnings (3)
  AM2113: Background has no steps.  (features/coffee.feature:3)
  AM2113: Scenario "Refund a coffee" has no steps, so it is skipped.  (features/coffee.feature:9)
  AM2113: Scenario Outline "Sizes" has no example rows, so it runs nothing.  (features/coffee.feature:11)
```

Write the steps, or remove the block. A scenario you keep as a reminder is skipped at run time, with the reason `no-steps`. `verify --strict` fails on the warning, so a CI step that runs it with `--strict` fails on a draft.

## JSON for agents and CI

`--json` prints the same result as one document, schema `autometa.verify/v1`. A failing run, narrowed to the `counter` group:

```bash
pnpm exec autometa verify --json -g counter
```

```json
{
  "schema": "autometa.verify/v1",
  "autometaVersion": "1.0.0-rc.8",
  "ok": false,
  "exitCode": 4,
  "profile": "default",
  "tags": null,
  "selection": {
    "groups": [
      "counter"
    ],
    "modules": [],
    "paths": [],
    "changed": null
  },
  "diagnostics": [
    {
      "id": "d1",
      "stage": "resolve",
      "code": "AM2102",
      "severity": "error",
      "message": "\"And a barista arrives\" matches 2 definitions on one node; a run takes the first.",
      "location": {
        "file": "src/groups/counter/tabs/tabs.feature",
        "line": 7
      },
      "scope": "counter/tabs",
      "details": {
        "step": "And a barista arrives",
        "candidates": [
          {
            "id": "8c814f863a5a",
            "keyword": "Given",
            "expression": {
              "kind": "cucumber",
              "source": "a barista arrives"
            },
            "node": "counter",
            "file": "src/groups/counter/counter.steps.ts",
            "line": 3
          },
          {
            "id": "cfbddd7419b5",
            "keyword": "Given",
            "expression": {
              "kind": "cucumber",
              "source": "a {word} arrives"
            },
            "node": "counter",
            "file": "src/groups/counter/counter.steps.ts",
            "line": 4
          }
        ]
      },
      "fixes": []
    }
  ],
  "rev": "c633869432ab",
  "stages": [
    {
      "name": "parse",
      "ok": true,
      "ms": 166
    },
    {
      "name": "resolve",
      "ok": false,
      "ms": 9,
      "diagnostics": 1
    },
    {
      "name": "bind",
      "skipped": "blocked-by:resolve"
    }
  ],
  "counts": {
    "features": 1,
    "scenarios": 1,
    "steps": 3,
    "resolved": 2,
    "undefined": 0,
    "ambiguous": 1,
    "outOfScope": 0,
    "stepData": 0
  },
  "next": [
    {
      "do": "rerun",
      "argv": [
        "autometa",
        "verify",
        "-g",
        "counter",
        "--json"
      ]
    }
  ]
}
```

- The first eight fields are the head every command's JSON document starts with (`steps` and `list` print it too): `schema`, `autometaVersion`, `ok`, `exitCode`, `profile`, `tags`, `selection` and `diagnostics`. `ok` and `exitCode` repeat the process exit code, so a script that only has the document can decide. `profile` and `tags` are what was in effect, and `selection` is what was typed.
- `rev` is the project's revision, for the selection typed on the command line (`--changed` does not change it). It is `null` when the project could not be loaded.
- `stages` lists the stages that exist, each `{ name, ok, ms }` (with `diagnostics`, the number of findings, when there are any, and `notes` for what the stage could not check), or `{ name, skipped: "blocked-by:<stage>" }`.
- `counts` is what was checked and found: `features`, `scenarios`, `steps` and `resolved` come from the plan, and `undefined`, `ambiguous`, `outOfScope` and `stepData` are the number of diagnostics of those kinds in this document. [`autometa steps`](../../reference/technical/cli.md#autometa-steps) prints the same keys, in the same order.
- `diagnostics` are the findings of every stage, sorted by stage, then file and line, with ids `d1`, `d2`, ... that are stable within the report. `code` is an [error code](../../reference/technical/error-codes.md), `location.file` is relative to the project root with forward slashes, and `details` holds what a tool needs without parsing the message (`step`, `candidates`). `fixes` is always empty for now.
- `next` is what to do next: `rerun` with the command as an `argv` array (never a shell string). It is empty when `ok` is true.

Fields are only ever added within `v1`: read what you need and ignore the rest.

```bash
# every finding as file:line, code and message
pnpm exec autometa verify --json | jq -r '.diagnostics[] | "\(.location.file):\(.location.line // 0) \(.code) \(.message)"'

# the stage that stopped the run
pnpm exec autometa verify --json | jq -r '.stages[] | select(.ok == false) | .name'
```

An agent's loop is: edit, `pnpm exec autometa verify --changed --json`, read `diagnostics`, fix the first, run the command in `next[0].argv`, until `ok` is true.

## In CI

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0 # --since needs the base branch's history
- run: pnpm install --frozen-lockfile
- name: Verify the project
  run: pnpm exec autometa verify --since origin/main --strict
```

Any error exits `4` without `--strict`; `--strict` also makes warnings fail (an `AM1101` to `AM1105` finding about a step file that did something on import, an `AM2107` duplicate definition, an `AM2113` block that holds nothing to run, an `AM2532` selected feature on a group or module with no node) and turns unknown config keys into errors.

| Exit code | Meaning |
| --- | --- |
| `0` | every stage that ran passed |
| `2` | a usage or config error: no config ([AM1001](../../reference/technical/error-codes.md#am1001)), an unknown group or module, a tag expression that does not parse ([AM1206](../../reference/technical/error-codes.md#am1206)), a feature that does not parse ([AM2111](../../reference/technical/error-codes.md#am2111)), `--changed` outside a git work tree ([AM1017](../../reference/technical/error-codes.md#am1017)) |
| `3` | a step, support or event file threw while it loaded ([AM1109](../../reference/technical/error-codes.md#am1109), or the code of the diagnostic it threw, such as [AM4501](../../reference/technical/error-codes.md#am4501): [a diagnostic thrown while a file loads](../../reference/technical/error-codes.md#a-diagnostic-thrown-while-a-file-loads)), called an API that needs a running scenario ([AM1108](../../reference/technical/error-codes.md#am1108)), or the config threw ([AM1002](../../reference/technical/error-codes.md#am1002)) |
| `4` | `resolve` or `bind` found an error, or `--strict` met a warning |

With `--json`, the document is on standard output for every exit code, including `2` and `3`: the stage that failed carries the finding.

## Limits

- **Env values.** `verify` checks the declarations of a node's env (a key redefined, a requirement set that does not exist) and never a value: whether `CAFE_TOKEN` is set is a property of the machine and the profile, not of the checkout, so the same checkout would pass on one and fail on another. [`autometa env check`](../../reference/technical/cli.md#autometa-env-check) answers that question, for the profile and the selection you give it.
- **No `types`, `lint`, `guard` or `run` stage.** Type-check with `tsc`, lint with your linter, and run the scenarios with `autometa run`.
- **Hooks and fixtures.** `bind` converts step arguments. It does not check that hooks and fixtures resolve, because the current runner builds them per scenario.
- **Machine-readable fixes.** `fixes` is empty.
- **What a table's cells hold.** The `resolve` stage checks that a step has the table or doc string it declares, and none it does not. A cell that does not fit its column, or a doc string that is not the JSON it declares, is found when the step starts, because the converters run user code.
- **No stage selector** (`--stages`) and no token-lean text format for agents.

## Related

- [Which check to run](./which-check-to-run.md)
- [Command line: verify](../../reference/technical/cli.md#autometa-verify)
