---
title: "The suite tree and scoping"
sidebar_label: "The suite tree and scoping"
description: "Why a suite is a tree of root, groups and modules, and what each node can see."
slug: /concepts/suite-tree-and-scoping
---

# The suite tree and scoping

Why is a suite a tree, and what can each part of it see?

## Why a tree

A suite that tests more than one thing soon has phrases that mean different things in different places. "I open a tab" at the counter is not "I open a tab" in a browser. A flat list of steps forces you to make every phrase unique across the whole project, and every fixture visible to every scenario.

The suite tree gives each area its own place. You declare a **root** with `defineSuite()`, a **group** under it for each app or API, and **modules** under a group (a module can hold further modules). Steps, hooks, fixtures, state, env and parameter types are declared on a node, and a node builds on the one above it.

```mermaid
flowchart TD
    Root["root: what every scenario shares"]
    Root --> Counter["group: counter"]
    Root --> Kitchen["group: kitchen"]
    Counter --> Orders["module: orders"]
    Counter --> Tabs["module: tabs"]
```

## Two kinds of visibility

**Declarations are inherited.** A module's world holds what it declares, what its group declares and what the root declares, with the types to match. A sibling's declarations are not there. This comes from how the nodes are built (`root.group(...)`, then `.module(...)`), so it holds whatever the config says.

**Which steps and hooks a feature reaches** is `modules.stepScoping` in the config:

| A feature on | `"scoped"` sees steps and hooks of | `"global"` (the default) sees |
| --- | --- | --- |
| the root | the root | every node |
| `counter` | the root and `counter` | every node |
| `counter/orders` | the root, `counter` and `orders` | every node |

Under `"scoped"`, two sibling modules can use the same phrase without clashing, and a step file that no feature can see is never run. Scoping takes effect once the project has at least one group. Under `"global"` the feature's own node and the nodes above it are still tried first.

A step belongs to the node you registered it on. Which files are loaded for a feature is decided by **folder**, so keep a node's step files inside that node's folder.

## A worked example

```text
src/
  suite.ts                 root:  "the café is open"
  groups/
    counter/
      node.ts              group: "Maya is at the counter"
      orders/node.ts       module: "Maya orders a flat white"
      tabs/node.ts         module: "Maya opens a tab"
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();

root.Given("the café is open", ({ log }) => log("open"));
```

```ts title="src/groups/counter/node.ts"
import { root } from "../../suite";

export const counter = root.group("counter");

counter.Given("Maya is at the counter", ({ log }) => log("Maya is here"));
```

```ts title="src/groups/counter/orders/node.ts"
import { counter } from "../node";

export const orders = counter.module("orders");

orders.When("Maya orders a flat white", ({ log }) => log("ordered"));
```

A feature in `src/groups/counter/orders/` can use all three steps. It cannot use "Maya opens a tab", which belongs to the sibling module. Under `"scoped"` the run says so by name, with where the definition is ([AM2103](../reference/technical/error-codes.md#am2103)), and does not report the step as merely undefined.

The group and module names in the code match the ones the config knows, either written under `modules.groups` or found by `modules.discover`. See [How Autometa decides what runs](./how-autometa-decides-what-runs.md).

## Where this shows up

- [Suite tree API](../reference/api/suite-tree-api.md#nodes): declaring nodes, and what a declaration can hold.
- [Structure a project with groups and modules](../how-to/project/monorepos.md).
- [Lifecycle and scopes](./lifecycle-and-scopes.md): how hooks on several nodes are ordered.
