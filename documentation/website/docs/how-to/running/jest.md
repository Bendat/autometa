---
title: "Run on Jest"
sidebar_label: "Jest"
description: "Run your feature files as Jest test suites."
slug: /how-to/running/jest
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Run on Jest

This page sets up [Jest](https://jestjs.io) so that it runs your `.feature` files as test suites.

## Before you start

A suite that runs with `pnpm exec autometa run --standalone`, such as the [café suite](../../guide/part-1/install-and-run.md) of the guide. Its `package.json` sets `"type": "module"`, and you need Node.js 22.19 or later. The suite does not change from one host to another: only the host's own config does.

## 1. Install Jest and the transformer

<Tabs groupId="package-manager">
<TabItem value="pnpm" label="pnpm" default>

```bash
pnpm add --save-dev jest @autometa/jest-transformer
```

</TabItem>
<TabItem value="npm" label="npm">

```bash
npm install --save-dev jest @autometa/jest-transformer
```

</TabItem>
<TabItem value="yarn" label="yarn">

```bash
yarn add --dev jest @autometa/jest-transformer
```

</TabItem>
</Tabs>

The transformer brings the executor and the runner it needs, so a project lists `@autometa/autometa`, `@autometa/jest-transformer` and `jest`. It takes `jest` as a peer dependency: Jest 29 and 30.

## 2. Say that the project runs on Jest

Set `runner: "jest"` in `autometa.config.ts`, so that `autometa run` hands the run to Jest.

```ts title="autometa.config.ts" file=none reason="the example has one config for every host, with runner vitest"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "jest",
    roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/**/*.ts"] },
    test: { timeout: "30s" },
  },
});
```

## 3. Write the Jest config

```js title="jest.config.cjs" file=examples/cafe-guide/jest.config.cjs region=jest-config
/** @type {import('jest').Config} */
module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.feature"],
  moduleFileExtensions: ["ts", "js", "json", "feature"],
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.ts$": "<rootDir>/ts-transform.cjs",
  },
};
```

`testMatch` must cover every folder in `roots.features`, and `moduleFileExtensions` must list `feature`.

## 4. Compile your TypeScript

Jest does not run TypeScript by itself. This transform uses the TypeScript compiler's own transpiler, so it needs no extra package (`ts-jest` works too):

```js title="ts-transform.cjs" file=examples/cafe-guide/ts-transform.cjs
// Jest runs TypeScript through the compiler's own transpiler: no type checking, no extra package.
const ts = require("typescript");

module.exports = {
  process(source, path) {
    const out = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    return { code: out.outputText };
  },
};
```

## 5. Run

```bash
pnpm exec autometa run                          # starts Jest
pnpm exec jest --config jest.config.cjs         # the same suite, started directly
```

## Check it worked

Each feature file is a test suite, and each scenario is one test. A config that cannot be found shows as a failed suite with [AM1001](../../reference/technical/error-codes.md#am1001).

To name an Autometa config for Jest alone, give the transformer a `configPath`, relative to `rootDir`. It wins over `AUTOMETA_CONFIG`. In Jest's config, the options of a transformer are the second item of a pair:

```js title="jest.config.cjs"
module.exports = {
  transform: {
    "^.+\\.feature$": ["@autometa/jest-transformer", { configPath: "autometa.jest.config.ts" }],
    "^.+\\.ts$": "<rootDir>/ts-transform.cjs",
  },
};
```

The snippet shows only the `transform` entry; keep the rest of your config.

Jest's own reporters show a scenario a tag filter left out (`--tags`, `test.tagFilter`, `test.exclude`) as a skipped test: a test is all a host has to say it with. The [standalone runtime](./standalone.md) and Autometa's [HTML report](../ci-and-reporting/build-a-report.md) count it apart, as *not selected*.

## Related

- [Choose a host](./runners.md): which profile and which config file a host uses.
- [Command line: run](../../reference/technical/cli.md#autometa-run): every option, and what `--handover` passes to Jest.
