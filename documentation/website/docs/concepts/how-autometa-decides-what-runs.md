---
title: "How Autometa decides what runs"
sidebar_label: "How Autometa decides what runs"
description: "How folders, tags, environments and command-line filters become the scenarios that run and the steps they use."
slug: /concepts/how-autometa-decides-what-runs
---

# How Autometa decides what runs

Which files are loaded, which node does a feature belong to, which step does each line run, and which scenarios are left out?

```mermaid
flowchart TD
    Env["Environment: default plus the one selected"] --> Roots["Roots: which files exist"]
    Roots --> Nodes["Groups and modules: written or discovered from folders"]
    Nodes --> Place["Each feature is placed on a node"]
    Place --> Steps["The node decides which steps it sees"]
    Place --> Select["-g, -m, paths and tags select scenarios"]
```

The CLI and the Vitest, Jest and Playwright adapters share these rules, which live in the [project API](./for-tool-authors/project-api.md).

## The environment

The config has a `default` block and, optionally, named `environments`. The one in use is `-e`, else `AUTOMETA_ENVIRONMENT`, else what the config's `environment` function detects, else `default`. It is merged over `default`: a list such as a root replaces the default's list, and an unknown name stops the command ([AM1005](../reference/technical/error-codes.md#am1005)). See [Configuration](../reference/technical/configuration.md).

## Which files are loaded

`roots` lists where features and code are. The code loads in this order, each group sorted by path:

1. `events`
2. the support roots: `parameterTypes`, `support`, `hooks`, `app` and any other root you name
3. `steps`

Importing a file is what registers what it declares. Events and support roots load for every feature. Step files load for the features whose node can see them. A file that matches a support root and `steps` is still treated as a step file of its node.

## Groups and modules

A **group** is one app or API, and a **module** is an area of a group. You write them under `modules.groups`, or let folders say it:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts"],
    },
    modules: { discover: "src/groups", stepScoping: "scoped" },
  },
});
```

With `discover`, each folder under `src/groups` is a group, each folder under a group is a module, and deeper folders are submodules. A folder counts when a feature file or a step file (`node.ts`, `*.steps.ts` or `*.step.ts`) is somewhere beneath it. Folders that start with `.` or `_`, and `node_modules`, are left out. An entry you write in `modules.groups` wins over a discovered one with the same name or folder.

## Which node a feature belongs to

1. **Its folder.** A feature under a module's folder is on that module (the deepest one). Under a group's folder and in no module, it is on the group. Anywhere else, it is on the root.
2. **Hoisted folders**, when `modules.hoistedFeatures.scope` is `"directory"`: for a feature outside every group folder, the first folder under a features root names the group and the next ones the module.
3. **A `@scope` tag** overrides the folder.

### Overriding scope with tags

`@scope(counter)` puts a feature on a group and `@scope(counter:orders)` on a module. The spellings `@scope:counter` and `@scope=counter/orders` work too. A tag that names only a group does not move a feature up out of a module of that group. In the default `"tag"` mode, this tag is how a feature outside every group folder joins one.

## Which steps a feature can use

Under `stepScoping: "scoped"` a feature sees its own node's steps and those of the nodes above it. Under `"global"` it sees every step. [The suite tree and scoping](./suite-tree-and-scoping.md) explains why.

A definition matches a step written with the same keyword; `And`, `But` and `*` match a definition of any keyword. When several definitions match, the nearest node is tried first: module, then group, then root. Two that match on the same node are ambiguous ([AM2102](../reference/technical/error-codes.md#am2102)), and a run takes the one registered first.

## Which scenarios run

| Filter | Effect |
| --- | --- |
| `-g counter` | that group and its modules. Features on the root are left out |
| `-m orders` | that module and its submodules. Write `counter/orders` when the short name is in two groups |
| paths | the feature files named. The standalone runtime runs them as typed, so `-g` and `-m` do not filter them |
| tags | `--tags`, else `AUTOMETA_TAGS`, else `CUCUMBER_FILTER_TAGS`, else `test.tagFilter` |
| `test.exclude` | left out whichever of the above selected, unless you pass `--no-exclude` |

A scenario's tags are its feature's, its rule's, its own and, for an outline row, its examples block's. A scenario the tags leave out is reported as skipped. So is one with no steps.

## A worked example

```text
src/groups/counter/orders/ordering.feature
src/groups/counter/tabs/node.ts          "Maya opens a tab"
features/closing.feature                 @scope(counter)
```

```gherkin title="features/closing.feature"
@scope(counter)
Feature: Closing

  Scenario: The counter closes without the tabs
    Given the café is open
    And Maya is at the counter
    When Maya opens a tab
```

`ordering.feature` is on `counter/orders` by its folder. `closing.feature` is in no group folder, so its tag puts it on the group `counter`. A group sees its own steps and the root's, not its modules', so `autometa steps` reports:

```text title="Output"
Steps defined out of scope (1)
  features/closing.feature
    line 7  When Maya opens a tab
      AM2103: runs on "counter", which does not see:
      - When "Maya opens a tab"  [counter/tabs]  src/groups/counter/tabs/node.ts:5
```

## A feature that cannot be placed

With `hoistedFeatures: { scope: "directory" }`, a feature at `features/bakery/opening.feature` names a group called `bakery`. If there is no such group, that feature fails with [AM2108](../reference/technical/error-codes.md#am2108) and the others run. The same happens for a `@scope` tag that names an unknown group. `--strict` stops before anything starts, and `hoistedFeatures.strict: false` leaves a feature with an unknown folder on the root.

## Where this shows up

- [`autometa list`](../reference/technical/cli.md#autometa-list): the groups and modules a selection leaves.
- [`autometa steps`](../reference/technical/cli.md): steps that are undefined, ambiguous or out of scope, without running anything.
- [Filter by tags](../how-to/running/tag-filters.md).
- [Structure a project with groups and modules](../how-to/project/monorepos.md).
