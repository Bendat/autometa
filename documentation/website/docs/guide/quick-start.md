---
title: "Quick start"
sidebar_label: "Quick start"
description: "Install Autometa, write one feature and one step, and run them with the standalone runtime in about five minutes."
slug: /guide/quick-start
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Quick start

This page takes you from an empty folder to one passing scenario, run with Autometa's own runtime, in about five minutes. The guide that follows builds the same project up, a chapter at a time.

You need Node.js 22.19 or later and a package manager.

## Install

In an empty folder, make a `package.json` that sets `"type": "module"`, and install Autometa and TypeScript.

```json title="package.json" file=examples/cafe-guide/integration/starter/package.json
{
  "name": "cafe",
  "private": true,
  "type": "module"
}
```

<Tabs groupId="package-manager">
<TabItem value="pnpm" label="pnpm" default>

```bash
pnpm add --save-dev @autometa/autometa typescript
```

</TabItem>
<TabItem value="npm" label="npm">

```bash
npm install --save-dev @autometa/autometa typescript
```

</TabItem>
<TabItem value="yarn" label="yarn">

```bash
yarn add --dev @autometa/autometa typescript
```

</TabItem>
</Tabs>

`@autometa/autometa` is the one Autometa package you install and import from. It brings the `autometa` command with it.

A `tsconfig.json` with these settings lets TypeScript read your files the way Autometa does.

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

## Write a feature

A feature says what the system should do, in plain words. Save this as `src/features/opening.feature`.

```gherkin title="src/features/opening.feature" file=examples/cafe-guide/src/features/opening.feature region=opening-feature
Feature: Opening the café

  Scenario: The café opens
    Given the café is open
```

## Tell Autometa where things are

`autometa.config.ts` lists the folders that hold your features and your steps.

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

Leave `runner` out and `autometa run` runs the built-in runtime, so nothing but Autometa is needed. Set it to `"vitest"`, `"jest"` or `"playwright"` when you want the run handed to that host instead, as [Runners](../how-to/running/runners.md) shows.

## Write the root and a step

Every suite has a root. `defineSuite` makes it and returns the functions you declare steps with.

```ts title="src/suite.ts" file=examples/cafe-guide/integration/starter/suite.ts
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;
```

A step is a function that carries out one phrase of a feature.

```ts title="src/steps/opening.steps.ts" file=examples/cafe-guide/src/steps/opening.steps.ts region=opening-step
import { Given } from "../suite";

Given("the café is open", ({ log }) => {
  log("the doors are unlocked");
});
```

## Run it

```bash
pnpm exec autometa run --standalone
```

```text title="Output" output=run-opening
Feature: Opening the café
  ✓ Scenario: The café opens (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

The scenario passed. Change the phrase in the feature to "the café is closed" and run it again to see what an undefined step looks like.

## What you have now

A project with one feature, one step and a config file, and a run that reports a passing scenario. The same files run on Vitest, Jest and Playwright too, with one more config file for the host you choose.

## Next

[The café](./part-1/the-cafe.md) is the project the guide builds. It starts from what you have here.
