---
sidebar_position: 12
---

# Verify your project: is this right yet?

`autometa verify` answers one question: **is this project right yet?** It checks the project in stages, cheapest first, runs no scenario and starts no service, and stops at the first stage that fails, so a failure points at the next thing to fix. It is the command an agent runs after editing a feature or a step file, and the command a pull request runs before the test suite.

| Stage | What it proves | Costs |
| --- | --- | --- |
| `parse` | the config loads, every step and support file imports, every feature parses, and `-g`, `-m`, `-t` and the paths name something that exists | about the time `autometa steps` takes |
| `resolve` | every step in the selected scenarios has exactly one definition its feature can see: not undefined, not ambiguous, not out of scope | milliseconds |
| `bind` | the parameter types convert the arguments the features give them, for every row of an outline (not yet for a suite tree: see [Parameter types and `bind`](#parameter-types-and-bind)) | milliseconds |

`verify` is built on the checks you may already know: `parse` is what [`autometa steps`](./check-your-steps.md) and the [preflight](./preflight.md) load, `resolve` is `steps`' undefined, ambiguous and out-of-scope findings (the same text, the same codes), and `bind` runs the conversion `autometa run` does before it calls a step. No handler, hook or fixture runs. The command reference is [`autometa verify`](../reference/cli.md#autometa-verify). Stages for types, lint, integrity and running the affected scenarios are planned and are not there yet ([what it does not check](#what-it-does-not-check-yet)).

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
import { defineSuite } from "@autometa/core";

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

Notes
  bind: 8 steps could not be checked: no parameter registry was reachable for them.

Checked 8 steps in 2 scenarios across 2 features.
ok: nothing to fix.
rev dcd6daab3ffa
```

The exit code is `0`, and there is no `Rerun` line because there is nothing to rerun. The note under `bind` is about trees: see [Parameter types and `bind`](#parameter-types-and-bind).

## Verify only what you changed

On a large project, `--changed` verifies the features your edits reach. It asks git what differs from `HEAD` (edited, deleted and new files that are not ignored), and maps each file onto the features worth checking:

- a changed **feature file** is itself;
- a changed **step file** reaches every feature with a scenario that uses one of its definitions (or that matches one it cannot see, or two of them), every feature under the same group or module that still has an undefined step, because a new definition may be the one that fixes it, and every feature under it that runs a broader (root or group) definition, because a definition you removed from the file may have been overriding it;
- a deleted step file reaches every feature its folder fed;
- the **config**, a **support** file or an **event** file applies everywhere, so the whole selection is verified;
- any other code file (a page object or a helper a step imports) cannot be placed without an import graph, so it is left out and named in the output.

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

Notes
  bind: 6 steps could not be checked: no parameter registry was reachable for them.

Checked 6 steps in 2 scenarios across 1 feature.
ok: nothing to fix.
rev a676fcdbf8ca
```

The project is loaded whole, because a step file anywhere may define what the feature uses; only the resolve and bind stages are narrowed to the reached features. `--since <ref>` compares with a branch or commit instead of `HEAD`: `autometa verify --since origin/main` is what changed on this branch since it left `main`, whatever `main` has gained since. `-g`, `-m`, `-t` and paths narrow the same set further.

## Parameter types and `bind`

A step can match its expression and still fail when a run starts: the parameter type that converts the argument can throw. `bind` is the stage that converts every argument, for every example row of an outline, without calling a handler.

`bind` does not yet convert the parameters of a suite tree. It says so in a note (`8 steps could not be checked: no parameter registry was reachable for them`) and passes, so a `{weekday}` that rejects a value shows up when the scenario runs. This small project has a `{weekday}` type that rejects anything that is not a delivery day:

```ts title="src/suite.ts"
import { defineParameterType, defineSuite } from "@autometa/core";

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
  bind     ok       0 ms

Notes
  bind: 2 steps could not be checked: no parameter registry was reachable for them.

Checked 2 steps in 1 scenario across 1 feature.
ok: nothing to fix.
rev bf77e95fc9c4
```

`resolve` passed because `the courier delivers on blursday` matches `{weekday}`, which is only a pattern. The conversion runs with the scenario:

```bash
pnpm exec autometa run --standalone
```

```text
Feature: Delivery
Scenario Outline: The courier delivers
  ✓ Scenario: The courier delivers [Example 1 · day=monday] (4 ms)
  ✗ Scenario: The courier delivers [Example 2 · day=blursday] (12 ms)
    Error: "blursday" is not a delivery day
    ✓ Given a parcel is booked (src/features/delivery.feature:4:5)
    ✗ When the courier delivers on blursday (src/features/delivery.feature:5:5)
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 19 ms
```

The note is a limit of `verify`, not a finding: the exit code stays `0`. Until `bind` reads a tree, keep a parameter type's conversion simple, and cover a type that can reject a value with a scenario of its own.

## JSON for agents and CI

`--json` prints the same result as one document, schema `autometa.verify/v1`. A failing run, narrowed to the `counter` group:

```bash
pnpm exec autometa verify --json -g counter
```

```json
{
  "schema": "autometa.verify/v1",
  "autometaVersion": "1.0.0-rc.8",
  "rev": "c633869432ab",
  "ok": false,
  "exitCode": 4,
  "selection": {
    "profile": "default",
    "tags": null,
    "groups": [
      "counter"
    ],
    "modules": [],
    "paths": [],
    "changed": null
  },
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
  "summary": {
    "features": 1,
    "scenarios": 1,
    "steps": {
      "resolved": 2,
      "undefined": 0,
      "ambiguous": 1,
      "outOfScope": 0
    }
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

- `ok` and `exitCode` repeat the process exit code, so a script that only has the document can decide.
- `rev` is the project's revision, for the selection typed on the command line (`--changed` does not change it). It is `null` when the project could not be loaded.
- `stages` lists the stages that exist, each `{ name, ok, ms }` (with `diagnostics`, the number of findings, when there are any, and `notes` for what the stage could not check), or `{ name, skipped: "blocked-by:<stage>" }`.
- `diagnostics` are the findings of every stage, sorted by stage, then file and line, with ids `d1`, `d2`, ... that are stable within the report. `code` is an [error code](../reference/error-codes.md), `location.file` is relative to the project root with forward slashes, and `details` holds what a tool needs without parsing the message (`step`, `candidates`). `fixes` is always empty for now.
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

Any error exits `4` without `--strict`; `--strict` also makes warnings fail (an `AM1101` to `AM1105` finding about a step file that did something on import, an `AM2107` duplicate definition, an `AM2532` selected feature on a group or module with no node) and turns unknown config keys into errors.

| Exit code | Meaning |
| --- | --- |
| `0` | every stage that ran passed |
| `2` | a usage or config error: no config ([AM1001](../reference/error-codes.md#am1001)), an unknown group or module, a tag expression that does not parse ([AM1206](../reference/error-codes.md#am1206)), a feature that does not parse ([AM2111](../reference/error-codes.md#am2111)), `--changed` outside a git work tree ([AM1017](../reference/error-codes.md#am1017)) |
| `3` | a step, support or event file threw while it loaded ([AM1109](../reference/error-codes.md#am1109)), called an API that needs a running scenario ([AM1108](../reference/error-codes.md#am1108)), or the config threw ([AM1002](../reference/error-codes.md#am1002)) |
| `4` | `resolve` or `bind` found an error, or `--strict` met a warning |

With `--json`, the document is on standard output for every exit code, including `2` and `3`: the stage that failed carries the finding.

## What it does not check yet

- **The `types`, `lint`, `guard` and `run` stages.** Planned: `tsc` scoped to the changed files, the lint rules, the integrity diff, and running only the affected scenarios. The stage list is open, so they appear in `stages` when they exist.
- **Hooks and fixtures.** `bind` converts step arguments. It does not check that hooks and fixtures resolve, because the current runner builds them per scenario.
- **Machine-readable fixes.** `fixes` is empty today.
- **Tables and doc strings** against what a step declares, as for `autometa steps`.
- **A stage selector** (`--stages`) and a token-lean text format for agents.
