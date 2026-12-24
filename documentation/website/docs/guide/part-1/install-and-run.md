---
title: "Install and run a scenario"
sidebar_label: "2 Install and run a scenario"
description: "Install Autometa, add a config, a root, one feature and one step, run the scenario, and read what the run prints."
slug: /guide/install-and-run
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Install and run a scenario

By the end of this chapter your project runs one scenario with `autometa run --standalone`, and you can read what the run prints, including what it prints for a step that has no code behind it yet.

If you worked through the [Quick start](../quick-start.md), you have these files already. This chapter says what each one is for.

## Install Autometa

Make a folder for the project, run `pnpm init` (or the equivalent for your package manager) and set `"type": "module"`, so that every file is an ES module.

```json title="package.json" file=examples/cafe-guide/integration/starter/package.json
{
  "name": "cafe",
  "private": true,
  "type": "module"
}
```

A project installs one Autometa package, `@autometa/autometa`, TypeScript, and Node's types, which the café's own server file needs. You import everything you write steps with from that package, and the `autometa` command comes with it.

<Tabs groupId="package-manager">
<TabItem value="pnpm" label="pnpm" default>

```bash
pnpm add --save-dev @autometa/autometa typescript @types/node
```

</TabItem>
<TabItem value="npm" label="npm">

```bash
npm install --save-dev @autometa/autometa typescript @types/node
```

</TabItem>
<TabItem value="yarn" label="yarn">

```bash
yarn add --dev @autometa/autometa typescript @types/node
```

</TabItem>
</Tabs>

Add a `tsconfig.json`. `"moduleResolution": "Bundler"` is the setting that matters: it lets TypeScript follow the `#groups/*` alias chapter 10 adds.

```json title="tsconfig.json" file=examples/cafe-guide/integration/starter/tsconfig.json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true
  },
  "include": ["src/**/*.ts", "autometa.config.ts"]
}
```

Copy `src/menu.ts` and `src/cafe-api/server.ts` from the example too, as [chapter 1](./the-cafe.md) says. You use them from chapter 3 on.

## Say where the project's files are

`autometa.config.ts` is the one file Autometa reads before it reads anything else. `defineConfig` checks it as you type, and the `default` entry is the one every run uses.

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/starter/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts"],
    },
  },
});
```

`roots.features` lists the folders that hold `.feature` files. `roots.steps` lists the files that declare steps. A step exists only once its file is loaded, so a new step file has to match a pattern here. `defineConfig` is the only thing you import from a subpath, `@autometa/autometa/config`, in the first half of the guide.

A config with no `runner` runs the built-in runtime, which is what this guide uses from the start, so the key is left out. Chapter 16 adds the other hosts, each with its own `runner`.

## Make the root

A suite is a tree, and its root is the node every other node sits under. `defineSuite` makes it and returns the functions you declare steps with.

```ts title="src/suite.ts" file=examples/cafe-guide/integration/starter/suite.ts
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;
```

The root is empty. Later chapters give it parameter types, an environment, fixtures, state and matchers, and chapter 10 adds groups below it.

## Write a feature and a step

A feature is plain Gherkin. This one has a single scenario with a single step, and its words say what the café does and nothing about how.

```gherkin title="src/features/opening.feature" file=examples/cafe-guide/src/features/opening.feature
Feature: Opening the café

  Scenario: The café opens
    Given the café is open
```

A step pairs a phrase with a function. The function receives the **world** as its last argument: the things a step needs, such as `log` here.

```ts title="src/steps/opening.steps.ts" file=examples/cafe-guide/integration/stages/first-scenario/src/steps/opening.steps.ts
import { Given } from "../suite";

Given("the café is open", ({ log }) => {
  log("the doors are unlocked");
});
```

The phrase is a Cucumber expression. A plain phrase matches itself, and chapter 3 adds parameters to it. `Given`, `When` and `Then` are the same function with a different label, and Gherkin's `And` and `But` take the label of the step before them.

## Run it

```bash
pnpm exec autometa run --standalone
```

```text title="Output" output=run-opening
Feature: Opening the café
  ✓ Scenario: The café opens (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

The line starting with `Feature:` is the feature's name, and the tick is the scenario passing. The last line counts the run. `Environment: default` is the profile the run used, which chapter 5 explains. The `log` call did not print, because a scenario that passes is one line: its log entries are kept in the report, and shown in the terminal when something fails.

## An undefined step

A feature can be written before its step is. Add a second feature to see what that looks like.

```gherkin title="src/features/terrace.feature" file=examples/cafe-guide/integration/drafts/terrace.feature
Feature: The terrace

  Scenario: The terrace is open
    Given the terrace is open
```

```bash
pnpm exec autometa run --standalone src/features/terrace.feature
```

```text title="Output" output=run-undefined
Preflight: 1 undefined step.

Undefined steps (1)
  src/features/terrace.feature
    line 4  Given the terrace is open
      AM2101: no definition matches; runs on the root

The run continues, and the scenarios with these steps fail as they do without a preflight. `autometa steps` lists every step finding.
Feature: The terrace
  ✗ Scenario: The terrace is open (5 ms)
    ✗ Given the terrace is open  src/features/terrace.feature:4
        DiagnosticError: AM2101: No step definition matched:

        'Given the terrace is open'

        in scenario 'The terrace is open' for feature 'The terrace'.

        Some close matches were found:
          Close matches with the same step type:
          - Given the café is open

        10 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

The scenario fails with [AM2101](../../reference/technical/error-codes.md#am2101), and the message does three things: it names the step, it names the scenario and the feature it is in, and it suggests the nearest phrase that does exist. The preflight comes before the first scenario, and lists every undefined step in the run, with its file and line.

To fix it, write the step, or correct the phrase. Delete `terrace.feature` now: the rest of the guide does not use it.

## What you have now

- A project with a config, a root, one feature and one step.
- A run that prints one passing scenario, and a way to read an undefined step.
- The files `package.json`, `tsconfig.json`, `autometa.config.ts`, `src/suite.ts`, `src/features/opening.feature` and `src/steps/opening.steps.ts`.

## Next

[Write features in business language](./features-in-business-language.md) adds the menu, a Scenario Outline and a parameter type.
