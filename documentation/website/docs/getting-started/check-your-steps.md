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

It also lists warnings about the definitions themselves: two with the same expression ([AM2107](../reference/error-codes.md#am2107)), a Cucumber expression that does not compile ([AM2106](../reference/error-codes.md#am2106)), a step file registered on the wrong group's environment ([AM2105](../reference/error-codes.md#am2105)). The command reference is [`autometa steps`](../reference/cli.md#autometa-steps). To check the project in stages, with a verdict and an exit code that fail on any error, see [Verify your project](./verify-your-project.md): its `resolve` stage is this report.

## A project with problems

The examples use a small project with two groups. `admin-api` has a `contract-repair` module and `shop` has a `cart` module, and `stepScoping` is `scoped`, so a feature sees the steps of its own group and module and of the root, and nothing else. [How Autometa decides what runs](../architecture/how-autometa-decides-what-runs.md) has the rules.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features", "groups"],
      steps: ["steps/common.steps.ts", "groups/**/autometa.steps.ts", "groups/**/steps/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        "admin-api": { root: "groups/admin-api", modules: ["contract-repair"] },
        shop: { root: "groups/shop", modules: ["cart"] },
      },
    },
  },
});
```

```ts title="steps/base-runner.ts"
import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
```

```ts title="steps/common.steps.ts"
import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;

Given("the service is up", () => {});
Given("a user is signed in", () => {});
```

```ts title="groups/admin-api/autometa.steps.ts"
import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("admin-api").steps();
export const { Given, When } = stepsEnvironment;

Given("an admin signs in", () => {});
Given("the audit log is empty", () => {});
```

```ts title="groups/admin-api/contract-repair/steps/repair.steps.ts"
import { Given } from "../../autometa.steps";

Given("a contract needs repair", () => {});
```

```ts title="groups/shop/autometa.steps.ts"
import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("shop").steps();
export const { Given } = stepsEnvironment;

Given("a shopper arrives", () => {});
Given("a {word} arrives", () => {});
```

```ts title="groups/shop/cart/steps/cart.steps.ts"
import { Given } from "../../autometa.steps";

Given("the cart has {int} items", () => {});
```

```gherkin title="groups/admin-api/contract-repair/repair.feature"
@repair
Feature: Contract repair

  Scenario: An admin repairs a contract
    Given the service is up
    And an admin signs in
    And a contract needs repair
    When the admin repairs the contract
    And a shopper arrives
```

```gherkin title="groups/shop/cart/cart.feature"
Feature: Cart

  @smoke
  Scenario: A shopper fills a cart
    Given a user is signed in
    And the cart has 2 items
    And a shopper arrives
```

## Run it

```bash
pnpm exec autometa steps
```

```text
Profile: default
Checked 8 steps in 2 scenarios against 8 step definitions.

Undefined steps (1)
  groups/admin-api/contract-repair/repair.feature
    line 8  When the admin repairs the contract
      AM2101: no definition matches; runs on "admin-api/contract-repair"

Ambiguous steps (1)
  groups/shop/cart/cart.feature
    line 7  And a shopper arrives
      AM2102: matches 2 definitions on one node; a run takes the first
      - Given "a shopper arrives"  [shop]  groups/shop/autometa.steps.ts:6
      - Given "a {word} arrives"  [shop]  groups/shop/autometa.steps.ts:7

Steps defined out of scope (1)
  groups/admin-api/contract-repair/repair.feature
    line 9  And a shopper arrives
      AM2103: runs on "admin-api/contract-repair", which does not see:
      - Given "a shopper arrives"  [shop]  groups/shop/autometa.steps.ts:6
      - Given "a {word} arrives"  [shop]  groups/shop/autometa.steps.ts:7

Unused definitions (1)
  Given "the audit log is empty"  [admin-api]  groups/admin-api/autometa.steps.ts:7
```

Findings are grouped by kind and then by feature file, with the line of the step, so each one can be opened directly. Reading them in turn:

- **Undefined (AM2101).** `When the admin repairs the contract` has no definition. Add `When("the admin repairs the contract", ...)` where the `contract-repair` module can see it, or fix the wording.
- **Ambiguous (AM2102).** `And a shopper arrives` in the cart matches both `"a shopper arrives"` and `"a {word} arrives"`, and both are on the `shop` group, so a run would take whichever was registered first. Delete one, or make the expressions distinct. A definition in a more specific place wins over a broader one on purpose and is not ambiguous: a group's own `a user is signed in` overrides the root's.
- **Out of scope (AM2103).** `And a shopper arrives` in the repair feature matches the `shop` group's definitions, which the `admin-api` features do not see. Move the definition up to the root so every group has it, or move the feature. When the definition is in a sibling module of the same group the code is AM2104, and the fix is the same: move it up one level.
- **Unused (AM2109).** `the audit log is empty` is defined, and no scenario uses it. This is information, not a failure: a shared library of steps may keep unused definitions on purpose.

A run reports the first three the same way, one scenario at a time and only when it reaches the step; `steps` finds them all, before anything starts.

## Check part of the project

`-g`, `-m`, `-t` and `-e` mean what they mean for `autometa run`, and feature files or folders can be listed after the options:

```bash
pnpm exec autometa steps -g shop
```

```text
Profile: default
Checked 3 steps in 1 scenario against 8 step definitions.

Ambiguous steps (1)
  groups/shop/cart/cart.feature
    line 7  And a shopper arrives
      AM2102: matches 2 definitions on one node; a run takes the first
      - Given "a shopper arrives"  [shop]  groups/shop/autometa.steps.ts:6
      - Given "a {word} arrives"  [shop]  groups/shop/autometa.steps.ts:7
```

Only the `shop` group's scenarios are checked, so the undefined and out-of-scope steps in the `admin-api` feature are not in this report. Narrowing the selection changes which scenarios are checked and which definitions are reported, not what counts as used: the `admin-api` group's `the audit log is empty` is not reported here because that group is not selected, and a definition in a selected group is not reported if any scenario in the project, selected or not, uses it.

```bash
pnpm exec autometa steps -t @smoke
pnpm exec autometa steps groups/admin-api
pnpm exec autometa steps -m admin-api/contract-repair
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
pnpm exec autometa steps --json groups/shop/cart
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
      "groups/shop/cart"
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
    "unused": 1,
    "warnings": 0
  },
  "undefined": [],
  "ambiguous": [
    {
      "code": "AM2102",
      "feature": "groups/shop/cart/cart.feature",
      "line": 7,
      "step": "And a shopper arrives",
      "node": "shop/cart",
      "candidates": [
        {
          "id": "244a99968a04",
          "keyword": "Given",
          "expression": {
            "kind": "cucumber",
            "source": "a shopper arrives"
          },
          "node": "shop",
          "file": "groups/shop/autometa.steps.ts",
          "line": 6
        },
        {
          "id": "5b971dac745b",
          "keyword": "Given",
          "expression": {
            "kind": "cucumber",
            "source": "a {word} arrives"
          },
          "node": "shop",
          "file": "groups/shop/autometa.steps.ts",
          "line": 7
        }
      ]
    }
  ],
  "outOfScope": [],
  "unused": [
    {
      "id": "a31d9eb928f7",
      "keyword": "Given",
      "expression": {
        "kind": "cucumber",
        "source": "the audit log is empty"
      },
      "node": "admin-api",
      "file": "groups/admin-api/autometa.steps.ts",
      "line": 7
    }
  ],
  "warnings": [],
  "limits": [],
  "unchecked": []
}
```

Fields are stable and no absolute path appears, so the output can be diffed or cached. Read `counts` for the totals, and `undefined`, `ambiguous` and `outOfScope` for the findings (each with `feature`, `line`, `step`, `node`, and for the last two the `candidates`), `unused` for the definitions, `warnings` for the rest, and `limits` for anything the check could not know. The [CLI reference](../reference/cli.md#autometa-steps) lists every field.

A one-line summary in a CI log, with `jq`:

```bash
pnpm exec autometa steps --json | jq -r '.counts | "undefined \(.undefined), ambiguous \(.ambiguous), out of scope \(.outOfScope), unused \(.unused)"'
```

## What it does not check

- **It imports your step files.** To list the definitions it has to run the top level of every event, support and step file, as `autometa run` does before a feature. It loads TypeScript directly and does not use the `builder` options of your config (`tsconfig`, `external`), which `autometa run --standalone` bundles with, so a file that depends on a `tsconfig` path alias can fail to load here; the command then exits `3` and names the error.
- **Tables and doc strings** are not checked against what a step declares. That arrives with the data-table checks.
- **Custom parameter types** are exact: the check compiles each expression against the types its own runner registered, so `{drinkSize}` matches what a run matches, and a misspelt `{drnkSize}` is reported as [AM2106](../reference/error-codes.md#am2106).
- **A step written outside a feature file** (a step called from code) is not seen, so a definition used only that way reads as unused.
