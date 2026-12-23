---
title: "Run on Vitest"
sidebar_label: "Vitest"
description: "Run your feature files as Vitest tests."
slug: /how-to/running/vitest
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Run on Vitest

This page sets up [Vitest](https://vitest.dev) so that it runs your `.feature` files as test files.

## Before you start

A suite that runs with `pnpm exec autometa run --standalone`, such as the [café suite](../../guide/part-1/install-and-run.md) of the guide. Its `package.json` sets `"type": "module"`, and you need Node.js 22.19 or later. The suite does not change from one host to another: only the host's own config does.

## 1. Install Vitest and the plugin

<Tabs groupId="package-manager">
<TabItem value="pnpm" label="pnpm" default>

```bash
pnpm add --save-dev vitest @autometa/vitest-plugins
```

</TabItem>
<TabItem value="npm" label="npm">

```bash
npm install --save-dev vitest @autometa/vitest-plugins
```

</TabItem>
<TabItem value="yarn" label="yarn">

```bash
yarn add --dev vitest @autometa/vitest-plugins
```

</TabItem>
</Tabs>

The plugin brings the executor and the runner it needs, so a project lists `@autometa/autometa`, `@autometa/vitest-plugins` and `vitest`. It takes `vitest` and `vite` as peer dependencies: Vitest 1, 2, 3 and 4, and Vite 5, 6 and 7.

## 2. Say that the project runs on Vitest

Set `runner: "vitest"` in `autometa.config.ts`, so that `autometa run` hands the run to Vitest.

```ts title="autometa.config.ts" file=none reason="the example has one config for every host, with runner vitest"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/**/*.ts"] },
    test: { timeout: "30s" },
  },
});
```

## 3. Add the plugin to the Vitest config

```ts title="vitest.config.ts" file=examples/cafe-guide/vitest.config.ts region=vitest-config
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["src/**/*.feature"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
```

`include` is Vitest's own list of test files: point it at your `.feature` files, in every folder of `roots.features`.

## 4. Run

```bash
pnpm exec autometa run    # starts Vitest
pnpm exec vitest run      # the same suite, started directly
```

## Check it worked

Each feature file is a test file, and each scenario is one test named after it. If Vitest says it found no test files, check that `include` covers the folders in `roots.features`.

Vitest's own reporters show a scenario a tag filter left out (`--tags`, `test.tagFilter`, `test.exclude`) as a skipped test: a test is all a host has to say it with. The [standalone runtime](./standalone.md) and Autometa's [HTML report](../ci-and-reporting/build-a-report.md) count it apart, as *not selected*.

## Related

- [Choose a host](./runners.md): which profile and which config file a host uses.
- [Command line: run](../../reference/technical/cli.md#autometa-run): every option, and what `--handover` passes to Vitest.
- [Configuration](../../reference/technical/configuration.md#the-runner-key): the `runner` key.
