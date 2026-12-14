---
title: "How Autometa decides what runs"
sidebar_label: "How Autometa decides what runs"
description: "How Autometa turns a project, a command line and tags into the scenarios that run."
slug: /concepts/how-autometa-decides-what-runs
---

# How Autometa decides what runs

When a project has groups and modules, Autometa has to answer three questions for every feature file: **which node does it belong to**, **which steps can it use**, and **is it selected by `-g`, `-m`, `--tags` or a path**. This page states the rules in plain words and shows the answers on a small project. The rules live in one place, `@autometa/project/pure`, which the CLI's standalone runtime uses. See the [project API reference](./for-tool-authors/project-api.md) for the functions.

:::note Where the rules apply today
`autometa run --standalone`, the Vitest plugin, the Jest transformer and the Playwright loader all use these rules, through `featureEntry` in `@autometa/project/runtime`: a feature has the same node, the same node files and the same visible steps under every one of them. Each moved from its own copy of the rules in turn, and each keeps its earlier code behind a temporary opt-out for one minor release: see [Running without the CLI](./for-tool-authors/running-without-the-cli.md) for [Vitest](./for-tool-authors/running-without-the-cli.md#vitest), [Jest](./for-tool-authors/running-without-the-cli.md#jest), [Playwright](./for-tool-authors/running-without-the-cli.md#playwright) and [the standalone runtime](./for-tool-authors/running-without-the-cli.md#the-standalone-runtime).
:::

## The words

| Word | Meaning |
| --- | --- |
| **Node** | A place in the tree: the `root`, a **group** (one app or API, declared in `modules.groups` or found by `modules.discover`) or a **module** under a group. Node ids are `root`, `admin-api` and `admin-api/contract-repair`. A submodule is `admin-api/billing/invoices`. |
| **Project root** | The folder holding the config file. Every path below is relative to it. |
| **Visible steps** | The steps a feature on a node can use, most specific first. |
| **Selected** | A node, feature or scenario that `-g`, `-m`, `--tags` and explicit paths leave in the run. Nothing is removed from the model; it is only marked. |

## The rules

1. **A file belongs to a node by its folder.** In a suite tree the steps of a node are declared in its node file (`const { Given } = orders`), and the file's folder says which node that is. A file belongs to the deepest declared module under its group's root. If it is under a group's root but in no declared module, it belongs to the group. Anywhere else, it belongs to the root. A built-in (`node:`) module belongs to the root.
2. **A feature is placed by the same rule on its path.** If that gives the root, and `modules.hoistedFeatures.scope` is `"directory"`, the first folder below a features root names the group and the folders after it name the module. A folder that names a group or module the config does not declare is an error (AM2108, which fails that feature and no other) while `hoistedFeatures.strict` is on, which is the default. In `"tag"` mode, the default, a feature outside every group stays on the root unless it carries a `@scope` tag.
3. **A `@scope` tag overrides the path.** `@scope(admin-api)`, `@scope(admin-api:contract-repair)`, and the `:` and `=` spellings (`@scope:admin-api`, `@scope=admin-api/contract-repair`) place the feature on that node. `@scope(<group>)` on a feature that is already inside that group keeps the module its path gave: a tag naming only the group never moves a feature up from its module.
4. **Visibility.** With `modules.stepScoping: "scoped"` and at least one group declared, a feature on the root sees root steps only; a feature on a group sees root steps and that group's; a feature on a module sees root steps, its group's, and the steps of every module on its path. Without it (`"global"`, the default), every feature sees every step. Hooks follow the same rule: a node's hooks reach its own features and the nodes below it when scoped, and every feature when global (see [Hooks & Lifecycle](./lifecycle-and-scopes.md#hooks-and-step-scoping)).
5. **Ranking.** Candidates are tried module first, then group, then root; a deeper module before a shallower one. Steps of the same rank are tried in the order they were declared.

Each feature records which of these decided its node (`path`, `hoisted-directory`, `scope-tag` or `root`), so a tool can say why.

## A worked example

```text
autometa.config.ts
features/
  audit.feature                 @scope(admin-api)
src/
  suite.ts                      root: "the service is up"
  groups/
    admin-api/
      node.ts                   group: "an admin signs in"
      contract-repair/
        node.ts                 module: "a contract needs repair"
        repair.feature
    shop/
      cart/node.ts              module: "a shopper adds {int} items"
```

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: {
        "admin-api": { root: "src/groups/admin-api", modules: ["contract-repair"] },
        shop: { root: "src/groups/shop", modules: ["cart"] },
      },
    },
  },
});
```

### A feature in a group's folder

`src/groups/admin-api/contract-repair/repair.feature` is under the `contract-repair` module's folder, so rule 1 puts it on `admin-api/contract-repair`. Rule 4 gives it the root step, the `admin-api` step and the module's own step, tried in that order of specificity:

```text
src/groups/admin-api/contract-repair/repair.feature runs on module "admin-api/contract-repair".
  Its file is in "src/groups/admin-api/contract-repair", the folder of module "admin-api/contract-repair".
  Step scoping is on: it sees steps from its own node and the nodes above it.

Steps it sees, in the order they are tried (3):
  Given "a contract needs repair"  [admin-api/contract-repair]  (src/groups/admin-api/contract-repair/node.ts:3)
  Given "an admin signs in"  [admin-api]  (src/groups/admin-api/node.ts:3)
  Given "the service is up"  [root]  (src/suite.ts:3)

Steps it does not see (1):
  Given "a shopper adds {int} items"  [shop/cart]  (src/groups/shop/cart/node.ts:3)
    Defined on "shop/cart", which a feature on "admin-api/contract-repair" does not see.
```

### A feature placed by `@scope`

`features/audit.feature` lives outside every group, so by path it would stay on the root. Its `@scope(admin-api)` tag (rule 3) places it on the `admin-api` group:

```gherkin title="features/audit.feature"
@scope(admin-api)
Feature: Audit trail
```

```text
features/audit.feature runs on group "admin-api".
  Its @scope tag names group "admin-api".
  Step scoping is on: it sees steps from its own node and the nodes above it.

Steps it sees, in the order they are tried (2):
  Given "an admin signs in"  [admin-api]  (src/groups/admin-api/node.ts:3)
  Given "the service is up"  [root]  (src/suite.ts:3)

Steps it does not see (2):
  Given "a contract needs repair"  [admin-api/contract-repair]  (src/groups/admin-api/contract-repair/node.ts:3)
    Defined on "admin-api/contract-repair", which a feature on "admin-api" does not see.
  Given "a shopper adds {int} items"  [shop/cart]  (src/groups/shop/cart/node.ts:3)
    Defined on "shop/cart", which a feature on "admin-api" does not see.
```

The audit feature does not see the `contract-repair` step: it is on the group, and a group sees its own steps and the root's, not those of its modules.

### A feature that cannot be placed

With `hoistedFeatures: { scope: "directory" }` (strict by default), a feature at `features/ghost/login.feature` implies a group called `ghost`. If the config declares no such group, that feature fails and the other features run:

```text
AM2108 error: Feature "features/ghost/login.feature" is under "features" and implies group "ghost", but "ghost" is not declared in config.modules.groups.
```

The same happens under every runner (the standalone runtime, Vitest, Jest and Playwright), and under `autometa run` the [preflight](../reference/technical/cli.md#the-preflight) prints the error first and the run goes on. With `--format messages` the failed feature is written to `run.ndjson` as a [failed test-run hook](../reference/technical/messages.md#a-feature-that-fails-before-its-scenarios-run). `--strict` stops the run before anything starts instead (exit code 4). `autometa steps` and `autometa verify` check without running anything, so they report it as an error (exit code 2).

Declare the group, move the feature, or set `hoistedFeatures.strict` to `false` to leave such a feature on the root.

## Which definition wins when two match

A normal run uses the first matching definition from the list above. Two definitions of the same rank that match the same text are tried in registration order: the order the files are loaded, then the order of the calls inside each file. This is the order the steps are listed in the output above.

Before this release, equal-rank definitions were ordered by comparing their internal ids (`step-9`, `step-10`) as text, which puts `step-10` before `step-9`, so which of two overlapping definitions ran could change when an unrelated step was added elsewhere. Only projects where two definitions of the same rank match the same step text can see a difference. `autometa run --dry-run` lists every such overlap as an ambiguous step.

## What `-g`, `-m`, `--tags` and paths select

`resolveProject` marks nodes, features and scenarios as selected; it removes nothing, so one resolved project answers many selections.

- **`-g admin-api`** selects that group and every module in it. The root is not selected, so features on the root are left out.
- **`-m contract-repair`** selects a module (and its submodules). A module can be named `admin-api/contract-repair`, `admin-api:contract-repair`, or by the end of its id when that is unambiguous. With `-g` as well, `-g` narrows where `-m` looks.
- **`--tags`** keeps a scenario whose tags satisfy the expression. A scenario's tags are the feature's, its rule's and its own together.
- **Paths** are an intersection with the node selection: a feature runs only if it is both under a path and on a selected node.

| Code | Severity | Meaning |
| --- | --- | --- |
| `AM1201` | error | A group named by `-g` is not declared. |
| `AM1202` | error | A module named by `-m` is not declared. |
| `AM1203` | error | A module suffix matches more than one module; the message lists them. |
| `AM1204` | warning | An explicit path is entirely outside the selected groups and modules. |
| `AM1205` | warning | The selection matches no scenarios. |
| `AM2108` | error or warning | A feature cannot be placed on the node its directory or `@scope` tag names. |

`autometa run` still uses the config's own module selection for `-g` and `-m` and keeps its note that feature patterns are used as typed; the selection codes above are reported by `resolveProject` for tools that build on it.
