---
title: "Getting Started"
sidebar_label: "Getting started"
description: "The idea of a suite tree in one minute, the prerequisites, and the order to read the guide in."
slug: /guide/getting-started
---

# Getting Started

<!-- cSpell:disable -->
Autometa v1 ships a unified runtime that behaves the same way on Jest, Vitest and Playwright, and has a built-in runtime of its own for projects that want no test runner at all. You write step definitions as a **suite tree**. This section gives you the concepts first, then the per-runner setup and the tools that check a project before it runs.

## The idea in one minute

A project has one **root**. Under it you put **groups**, and under a group you put **modules**. Each node declares the steps, hooks, parameter types, matchers, fixtures, state and environment variables that it owns, and the node sees what its parents declared. The tree has the same shape as the folders your features sit in, so the steps a feature can use are the steps its node can see.

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, When, Then } = root;

Given("the till is open", () => {
  // set up what the scenario needs
});
```

```gherkin title="src/features/opening.feature"
Feature: Opening the café

  Scenario: The till is ready before the first customer
    Given the till is open
```

That is a complete project, apart from the config file. [From scratch](./from-scratch.md) builds it up, and [Write a project as a suite tree](./suite-tree.md) is the full guide.

## Prerequisites

- `Node.js` 22.19+ (CI tests Node 22 on Linux and Windows). Node 20 reached end of life in April 2026 and is not supported. Bun and Deno are untested: parts of Autometa use Node-specific APIs (module loader hooks, `async_hooks`, V8 stack traces), so expect gaps there.
- `PNPM` 8+ (the repo and examples use PNPM workspaces)
- TypeScript 5+ in your project, with `"moduleResolution": "Bundler"` (or `node16` or `nodenext`) so that the `#groups/*` import alias resolves
- One of the supported runners: Jest, Vitest or Playwright Test, or none at all, with the built-in runtime (`autometa run --standalone`)

## Choose your path

1. Start with [Installation](./installation.md) and expand the runner tab that matches your stack.
2. Follow [From scratch: build an Autometa test suite](./from-scratch.md) to scaffold a root and one group, with a feature for each.
3. Review [Runners & loaders](../how-to/running/runners.md) to understand how each runner ingests `.feature` files.
4. Walk through [Authoring steps, hooks and the world](./authoring.md) for what a step receives, tags, tables, doc strings and the `autometa run` command.
5. Read [Write a project as a suite tree](./suite-tree.md) for state, fixtures, environment variables, the HTTP client and step packs. Its finished project is [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), which runs the same features on all four hosts.
6. For a project with several apps or APIs, read [Monorepos: groups, modules and isolated worlds](../how-to/project/monorepos.md).
7. Before you push, run the checks: [Verify your project](../how-to/checking/verify-your-project.md), [Check your steps](../how-to/checking/check-your-steps.md) and the [preflight](../how-to/checking/preflight.md).
8. Coming from v0? [Migrating to v1](../migrating/from-autometa-v0.md) maps what you wrote to the tree.

:::info One example, four hosts
The café example runs the same `.feature` files and the same steps on the standalone runtime, Vitest, Jest and Playwright. Once you are comfortable on one host, the others differ only in their config.
:::

## After installation

- Set the profile, the timeouts and where your features and steps live in `autometa.config.ts`, using the patterns in [Reference → Configuration](../reference/technical/configuration.md).
- Explore the architecture diagrams to understand how the coordinator drives executors and runners during a scenario lifecycle.
- Keep an eye on the package READMEs inside `/packages/**`. They highlight APIs that may not be fully spelled out in the docs yet.

<!-- cSpell:enable -->
