---
title: "Step discovery & module loading"
sidebar_label: "Step discovery and module loading"
description: "How the runtime discovers step files, parameter types and support modules, and which node a feature runs on."
slug: /concepts/discovery
---

# Step discovery & module loading

Most “it works / it doesn’t work” issues in Autometa come down to *what got imported* (and in what order). This page explains how the runtime discovers your steps, parameter types and support modules, and (in monorepos) which node of the suite tree a feature runs on.

## Root module load order (CLI / standalone)

When you run via `autometa run --standalone`, the CLI loads modules in a predictable order:

```mermaid
flowchart TD
  Config["autometa.config.ts"] --> Roots["roots.*"]
  Roots --> PT["roots.parameterTypes"]
  PT --> Support["roots.support"]
  Support --> Hooks["roots.hooks"]
  Hooks --> App["roots.app"]
  App --> Steps["roots.steps"]
```

This is why splitting “polyfills / setup” from “step registration” is useful: it lets you ensure types, globals, and listeners exist before any steps are registered.

The order is the project's, and every runner follows it: `events`, then the support roots above, then `roots.steps`, each group sorted by path. Support roots load for every feature, so a file in `roots.support` that registers steps, hooks or parameter types is seen under Vitest, Jest and Playwright as it is under the standalone runtime. The standalone runtime bundles all of these files first, and runs a file when a feature that can see it is registered. With `stepScoping: "scoped"` a feature on the `api` group runs the root's step files and the `api` group's, and never a sibling group's; with `"global"` every step file runs for every feature. A step file that no feature can see never runs. See [the standalone runtime](./for-tool-authors/running-without-the-cli.md#the-standalone-runtime).

### A support root, end to end

A support file registers on a node of the suite tree, so its steps, hooks and parameter types are there before the first scenario runs, under Vitest, Jest, Playwright and the standalone runtime alike:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest", // or "jest", "playwright"; the same files load
    roots: {
      features: ["features"],
      steps: ["src/suite.ts"],
      support: ["src/support-steps"],
    },
  },
});
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();
export const { Given } = root;
```

```ts title="src/support-steps/audit.steps.ts"
import { Given } from "../suite";

Given("the audit log is open", ({ log }) => log("audit log open"));
```

```gherkin title="features/audit.feature"
Feature: Audit log

  Scenario: A support root's steps are registered
    Given the audit log is open
```

`pnpm exec autometa run` passes this scenario on every runner: `src/support-steps/audit.steps.ts` is not under `roots.steps`, and it is imported for every feature all the same.

### Roots that overlap

A file can match more than one root. Each file is listed once in the load order above, at its first place, with one exception: **the `steps` list keeps every file the steps root matches**, whichever root matched it first. Which step files a feature can see is decided from that list, and the support roots load for every feature under every runner (the standalone runtime, Vitest, Jest and Playwright). The `steps` list still keeps every file the steps root matches, so a step file that an earlier root also matched stays a step file of its node and is imported when a feature on that node needs it.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      // `app` lists everything under src, so src/steps/defs.ts is a support file too...
      app: ["src"],
      // ...and the steps root still lists it, so a native runner imports it for the features that see it.
      steps: ["src/steps"],
    },
  },
});
```

The Playwright loader skips test files (`*.spec.*`, `*.test.*`) and anything under `node_modules` that a **folder or glob** root finds, because those are not step definitions. A file the root **names** is always a step file: `steps: ["node_modules/@org/steps/index.js"]` loads it, and so does `events: ["node_modules/@org/events/index.ts"]`.

## How steps are discovered

Autometa expects your step entrypoint modules to build the suite tree: `src/suite.ts` calls `defineSuite()` to make the root, and each group's and module's `node.ts` calls `.group(...)` or `.module(...)` on its parent. A step module imports `Given`, `When`, `Then` and the hooks from the node it belongs to, and the modules are imported for their side effects.

### Steps register on import

Importing the module is what registers a phrase:

- `Given("...", handler)` runs at import time, and registers the step on the node it was destructured from.
- This is why `roots.steps` must include the files that declare the nodes (`src/suite.ts`, `src/groups/**/node.ts`) and the files that register steps, or a single file that imports them.

```ts title="src/groups/orders/node.ts"
import { root } from "../../suite";

export const orders = root.group("orders");
export const { Given, When, Then } = orders;
```

```ts title="src/groups/orders/orders.steps.ts"
import { Given } from "./node";

Given("an order is open", () => { /* registered on the orders group */ });
```

A step belongs to the node it was registered on, whichever file the call is in. The folder only matters for features and for which files a feature imports.

Class and decorator steps are not part of core. A first-party decorator package is planned as a separate package.

## Selecting the node (groups/modules)

In a flat suite you have a root and nothing else: every feature runs on it. In a group-based suite (monorepo style) you declare one group per app or API, and modules under a group, in code with `root.group("<group>")` and `group.module("<module>")` and in the config with `modules.groups`. The config places features by their folder (or their `@scope` tag); the tree supplies the steps, hooks, fixtures and parameter types of each node.

```mermaid
flowchart LR
  Feature["Feature file path / @scope tag"] --> GroupModule["Resolve group/module node"]
  GroupModule --> Chain["Node chain: root, group, module"]
  Chain --> Run["Execute steps + hooks of the chain"]
```

For the concrete layout and config model, see [Getting Started → Monorepos](../how-to/project/monorepos.md) and [Reference → CLI](../reference/technical/cli.md).

The rules that pick the node and the visible steps (file to node, feature to node, `@scope` tags, visibility, ranking) are written out, with output for a small project, in [How Autometa decides what runs](./how-autometa-decides-what-runs.md). Their functions are in the [project API reference](./for-tool-authors/project-api.md).

A group or module the tree declares and the config does not is [AM2504](../reference/technical/error-codes.md#am2504), and its steps are left out of the model.

### Overriding scope with tags

When `modules.stepScoping` is enabled, feature files can explicitly select scope using a tag:

```
@scope(backoffice:reports)
Feature: Reports
```

Supported forms:

- `@scope(group)` to assign the feature to a group (useful for hoisted features)
- `@scope(group:module/submodule)` for a specific module path

This is especially useful for “hoisted” features that live outside any specific group root.

Hoisted scoping behavior is configurable via `modules.hoistedFeatures.scope`:

- `"tag"` (default): hoisted features require `@scope(...)`
- `"directory"`: infer scope from the feature’s directory under `roots.features`

Note: `@scope(<group>)` does not intentionally downgrade a feature that already lives under a module directory; path-based module inference still applies.
