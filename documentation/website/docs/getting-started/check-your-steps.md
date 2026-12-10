---
sidebar_position: 10
---

# Check your steps: undefined, ambiguous, out of scope and unused

`autometa steps` reads your whole project and tells you which steps in your features nothing can run, and which step definitions nothing uses. It runs no scenario and starts no service, so it is cheap enough for every pull request.

It finds four kinds of problem:

| Finding | Meaning | Code |
| --- | --- | --- |
| **Undefined** | a step in a feature has no step definition anywhere | [AM2101](../reference/error-codes.md#am2101) |
| **Ambiguous** | two step definitions on the same node match one step | [AM2102](../reference/error-codes.md#am2102) |
| **Out of scope** | a definition matches, but on a group or module the feature cannot see | [AM2103](../reference/error-codes.md#am2103), [AM2104](../reference/error-codes.md#am2104) |
| **Unused** | a step definition no scenario uses | [AM2109](../reference/error-codes.md#am2109) |

It also lists warnings about the definitions themselves: two with the same expression ([AM2107](../reference/error-codes.md#am2107)), a Cucumber expression that does not compile ([AM2106](../reference/error-codes.md#am2106)), a step file whose steps are registered on a different node than the folder it sits in ([AM2105](../reference/error-codes.md#am2105)). The command reference is [`autometa steps`](../reference/cli.md#autometa-steps). To check the project in stages, with a verdict and an exit code that fail on any error, see [Verify your project](./verify-your-project.md): its `resolve` stage is this report.

## A project with problems

The examples use a small café project written as a [suite tree](./suite-tree.md), with two groups. `back-office` has a `stock-take` module and `counter` has a `tabs` module, and `stepScoping` is `scoped`, so a feature sees the steps of its own group and module and of the root, and nothing else. [How Autometa decides what runs](../architecture/how-autometa-decides-what-runs.md) has the rules.

```text title="Layout"
src/
  suite.ts                         the root
  groups/
    back-office/
      node.ts                      group "back-office"
      back-office.steps.ts
      stock-take/
        node.ts                    module "back-office/stock-take"
        stock-take.steps.ts
        stock-take.feature
    counter/
      node.ts                      group "counter"
      counter.steps.ts
      tabs/
        node.ts                    module "counter/tabs"
        tabs.steps.ts
        tabs.feature
```

```json title="package.json"
{
  "type": "module",
  "imports": { "#groups/*": "./src/groups/*/node.ts" }
}
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        "back-office": { root: "src/groups/back-office", modules: ["stock-take"] },
        counter: { root: "src/groups/counter", modules: ["tabs"] },
      },
    },
  },
});
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/core";

export const root = defineSuite({});
export const { Given } = root;

Given("the till is open", () => {});
Given("a customer is signed in", () => {});
```

```ts title="src/groups/back-office/node.ts"
import { root } from "../../suite";

export const backOffice = root.group("back-office", {});
export const { Given, When } = backOffice;
```

```ts title="src/groups/back-office/back-office.steps.ts"
import { Given } from "#groups/back-office";

Given("a manager signs in", () => {});
Given("the audit log is empty", () => {});
```

```ts title="src/groups/back-office/stock-take/node.ts"
import { backOffice } from "../node";

export const stockTake = backOffice.module("stock-take", {});
export const { Given } = stockTake;
```

```ts title="src/groups/back-office/stock-take/stock-take.steps.ts"
import { Given } from "#groups/back-office/stock-take";

Given("a delivery needs checking", () => {});
```

```ts title="src/groups/counter/node.ts"
import { root } from "../../suite";

export const counter = root.group("counter", {});
export const { Given } = counter;
```

```ts title="src/groups/counter/counter.steps.ts"
import { Given } from "#groups/counter";

Given("a barista arrives", () => {});
Given("a {word} arrives", () => {});
```

```ts title="src/groups/counter/tabs/node.ts"
import { counter } from "../node";

export const tabs = counter.module("tabs", {});
export const { Given } = tabs;
```

```ts title="src/groups/counter/tabs/tabs.steps.ts"
import { Given } from "#groups/counter/tabs";

Given("the tab has {int} items", () => {});
```

```gherkin title="src/groups/back-office/stock-take/stock-take.feature"
@stock
Feature: Stock take

  Scenario: A manager checks a delivery
    Given the till is open
    And a manager signs in
    And a delivery needs checking
    When the manager checks the delivery
    And a barista arrives
```

```gherkin title="src/groups/counter/tabs/tabs.feature"
Feature: Tabs

  @smoke
  Scenario: A customer fills a tab
    Given a customer is signed in
    And the tab has 2 items
    And a barista arrives
```

## Run it

```bash
pnpm exec autometa steps
```

```text
Profile: default
Checked 8 steps in 2 scenarios against 8 step definitions.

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

Unused definitions (1)
  Given "the audit log is empty"  [back-office]  src/groups/back-office/back-office.steps.ts:4
```

Findings are grouped by kind and then by feature file, with the line of the step, so each one can be opened directly. Reading them in turn:

- **Undefined (AM2101).** `When the manager checks the delivery` has no definition. Add `When("the manager checks the delivery", ...)` on a node the `stock-take` module can see (the module, its group or the root), or fix the wording.
- **Ambiguous (AM2102).** `And a barista arrives` in the tabs feature matches both `"a barista arrives"` and `"a {word} arrives"`, and both are on the `counter` group, so a run would take whichever was registered first. Delete one, or make the expressions distinct. A definition on a nearer node wins over a broader one on purpose and is not ambiguous: a group's own `a customer is signed in` overrides the root's.
- **Out of scope (AM2103).** `And a barista arrives` in the stock-take feature matches the `counter` group's definitions, which the `back-office` features do not see. Move the definition up to the root so every group has it, or move the feature. When the definition is in a sibling module under the same parent the code is AM2104, and the fix is the same: move it up one level.
- **Unused (AM2109).** `the audit log is empty` is defined, and no scenario uses it. This is information, not a failure: a shared library of steps may keep unused definitions on purpose.

A run reports the first three the same way, one scenario at a time and only when it reaches the step; `steps` finds them all, before anything starts.

## Check part of the project

`-g`, `-m`, `-t` and `-e` mean what they mean for `autometa run`, and feature files or folders can be listed after the options:

```bash
pnpm exec autometa steps -g counter
```

```text
Profile: default
Checked 3 steps in 1 scenario against 8 step definitions.

Ambiguous steps (1)
  src/groups/counter/tabs/tabs.feature
    line 7  And a barista arrives
      AM2102: matches 2 definitions on one node; a run takes the first
      - Given "a barista arrives"  [counter]  src/groups/counter/counter.steps.ts:3
      - Given "a {word} arrives"  [counter]  src/groups/counter/counter.steps.ts:4
```

Only the `counter` group's scenarios are checked, so the undefined and out-of-scope steps in the `back-office` feature are not in this report. Narrowing the selection changes which scenarios are checked and which definitions are reported, not what counts as used: the `back-office` group's `the audit log is empty` is not reported here because that group is not selected, and a definition in a selected group is not reported if any scenario in the project, selected or not, uses it.

```bash
pnpm exec autometa steps -t @smoke
pnpm exec autometa steps src/groups/back-office
pnpm exec autometa steps -m back-office/stock-take
```

## In CI

Without `--strict`, `autometa steps` exits `0` whatever it finds, as `git status` does: it reports. Add `--strict` to make it a check:

```bash
pnpm exec autometa steps --strict
echo $?   # 4
```

| Exit code | Meaning |
| --- | --- |
| `0` | the report was printed, and under `--strict` there was nothing but information |
| `2` | a usage or config error: an unknown group or module, a tag expression that does not parse ([AM1206](../reference/error-codes.md#am1206)), no config |
| `3` | a step or support file threw while it loaded ([AM1109](../reference/error-codes.md#am1109)) |
| `4` | under `--strict`: an undefined, ambiguous or out-of-scope step, or a warning |

Unused definitions are information, so they never fail `--strict`; read `counts.unused` in the JSON if you want to fail on them yourself.

## JSON for tools

`--json` prints the same report as one JSON document, with the schema `autometa.steps/v1`:

```bash
pnpm exec autometa steps --json src/groups/counter/tabs
```

```json
{
  "schema": "autometa.steps/v1",
  "profile": "default",
  "tags": null,
  "selection": {
    "groups": [],
    "modules": [],
    "paths": [
      "src/groups/counter/tabs"
    ]
  },
  "wholeProject": false,
  "counts": {
    "scenarios": 1,
    "steps": 3,
    "definitions": 8,
    "undefined": 0,
    "ambiguous": 1,
    "outOfScope": 0,
    "stepData": 0,
    "unused": 1,
    "warnings": 0
  },
  "undefined": [],
  "ambiguous": [
    {
      "code": "AM2102",
      "feature": "src/groups/counter/tabs/tabs.feature",
      "line": 7,
      "step": "And a barista arrives",
      "node": "counter/tabs",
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
    }
  ],
  "outOfScope": [],
  "stepData": [],
  "unused": [
    {
      "id": "b0b229bea395",
      "keyword": "Given",
      "expression": {
        "kind": "cucumber",
        "source": "the audit log is empty"
      },
      "node": "back-office",
      "file": "src/groups/back-office/back-office.steps.ts",
      "line": 4
    }
  ],
  "warnings": [],
  "limits": [],
  "unchecked": []
}
```

Fields are stable and no absolute path appears, so the output can be diffed or cached. Read `counts` for the totals, and `undefined`, `ambiguous` and `outOfScope` for the findings (each with `feature`, `line`, `step`, `node`, and for the last two the `candidates`), `stepData` for a table or doc string that does not fit the definition its step binds to (a suite tree: `AM2302`, `AM2309`, `AM2301`; each with a `message`), `unused` for the definitions, `warnings` for the rest, and `limits` for anything the check could not know. The [CLI reference](../reference/cli.md#autometa-steps) lists every field.

A one-line summary in a CI log, with `jq`:

```bash
pnpm exec autometa steps --json | jq -r '.counts | "undefined \(.undefined), ambiguous \(.ambiguous), out of scope \(.outOfScope), unused \(.unused)"'
```

## What it does not check

- **It imports your step files.** To list the definitions it has to run the top level of every event, support and step file, as `autometa run` does before a feature. It loads TypeScript directly and does not use the `builder` options of your config (`tsconfig`, `external`), which `autometa run --standalone` bundles with, so a file that depends on a `tsconfig` `paths` alias can fail to load here; the command then exits `3` and names the error. The `#groups/*` alias of a suite tree is a `package.json` `imports` entry, which Node resolves, so it loads.
- **Tables and doc strings** are not checked against what a step declares. That arrives with the data-table checks.
- **Custom parameter types** are exact: the check compiles each expression against the types its own runner registered, so `{drinkSize}` matches what a run matches, and a misspelt `{drnkSize}` is reported as [AM2106](../reference/error-codes.md#am2106).
- **A step written outside a feature file** (a step called from code) is not seen, so a definition used only that way reads as unused.
