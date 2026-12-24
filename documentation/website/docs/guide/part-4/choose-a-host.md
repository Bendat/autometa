---
title: "Choose a host"
sidebar_label: "16 Choose a host"
description: "Run the same suite on the standalone runtime, Vitest, Jest and Playwright, and know what each host adds and what differs between them."
slug: /guide/choose-a-host
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Choose a host

By the end of this chapter you can run the café on Vitest, Jest, Playwright and the standalone runtime, and say what each one adds and what differs between them.

## One suite, four hosts

A **host** is what runs your scenarios. The feature files and the step files do not change from one host to another: each host needs only a config of its own.

The café's `autometa.config.ts` names one of them:

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-runner
// The host `autometa run` starts when no flag says otherwise. `--standalone` runs Autometa's own.
runner: "vitest",
```

<details>
<summary><code>autometa.config.ts</code> as it is now</summary>

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    // The host `autometa run` starts when no flag says otherwise. `--standalone` runs Autometa's own.
    runner: "vitest",
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts", "src/glue/**/node.ts", "src/glue/**/*.steps.ts"],
    },
    // A scenario that fails is run again, up to twice. One that passes on a retry is reported as flaky.
    test: { retries: 2, timeout: "30s" },
    modules: {
      stepScoping: "scoped",
      // Each folder of src/features is a group, and each folder inside one is a module: orders, with counter and takeaway,
      // and loyalty. A feature that sits directly in src/features is the root's.
      discover: "src/features",
    },
    // A customer's name is personal: wherever Autometa writes a request, a response or a failed check, it is hidden.
    reporting: { mask: { fields: ["**.customer"] } },
    // The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
    openapi: { specs: { cafe: { source: "openapi.json" } } },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
```

</details>

So `pnpm exec autometa run` hands the run to Vitest, and `--standalone` overrides that for one run. You can also start a host's own command, which is what the tabs below do.

## Set up each host

<Tabs groupId="host">
<TabItem value="standalone" label="Standalone" default>

The standalone runtime is part of the CLI. It comes with `@autometa/autometa` and needs no config of its own: ask for it with `--standalone`, or leave `runner` out of `autometa.config.ts`.

```bash
pnpm exec autometa run --standalone
```

[Run on the standalone runtime](../../how-to/running/standalone.md) has the rest.

</TabItem>
<TabItem value="vitest" label="Vitest">

```bash
pnpm add --save-dev vitest @autometa/vitest-plugins
```

The plugin turns each feature file into a test file:

```ts title="vitest.config.ts" file=examples/cafe-guide/vitest.config.ts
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

```bash
pnpm exec vitest run
```

```text title="The last lines" output=host-vitest
 Test Files  17 passed (17)
      Tests  24 passed | 2 skipped (26)
```

[Run on Vitest](../../how-to/running/vitest.md) has the rest.

</TabItem>
<TabItem value="jest" label="Jest">

```bash
pnpm add --save-dev jest @autometa/jest-transformer
```

The transformer turns each feature file into a test file:

```js title="jest.config.cjs" file=examples/cafe-guide/jest.config.cjs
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

Jest does not run TypeScript by itself, so the café has a small transform for it:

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

 [Run on Jest](../../how-to/running/jest.md#4-compile-your-typescript) shows it.

```bash
pnpm exec jest
```

```text title="The last lines" output=host-jest
Test Suites: 17 passed, 17 total
Tests:       26 passed, 26 total
```

</TabItem>
<TabItem value="playwright" label="Playwright">

```bash
pnpm add --save-dev @playwright/test @autometa/playwright-loader
```

Playwright's config names a spec file and Autometa's reporter:

```ts title="playwright.config.ts" file=examples/cafe-guide/playwright.config.ts
import { defineConfig } from "@playwright/test";

// `src/features.spec.ts` imports the feature files, and the loader runs them as tests. Autometa's reporter prints the run as
// `autometa run --standalone` does; Playwright's own reports and trace viewer show the same scenarios as steps.
export default defineConfig({
  testDir: "./src",
  testMatch: "features.spec.ts",
  workers: 1,
  retries: 0,
  reporter: [["@autometa/playwright-loader/reporter"]],
  timeout: 30_000,
});
```

The spec file imports each feature, and the order of the imports is the order of the run:

```ts title="src/features.spec.ts" file=examples/cafe-guide/src/features.spec.ts
// The Playwright loader turns each imported feature file into `test.describe` blocks.
import "./features/opening.feature";
import "./features/environment.feature";
import "./features/menu.feature";
import "./features/board.feature";
import "./features/published-menu.feature";
import "./features/matching.feature";
import "./features/ordering.feature";
import "./features/collecting.feature";
import "./features/tabs.feature";
import "./features/payment.feature";
import "./features/vouchers.feature";
import "./features/orders/orders.feature";
import "./features/orders/customers.feature";
import "./features/orders/takeaway/takeaway.feature";
import "./features/orders/counter/counter.feature";
import "./features/loyalty/loyalty.feature";
import "./features/loyalty/waking.feature";
```

Start Playwright with Autometa's loader registered:

```bash
node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test
```

```text title="The last line" output=host-playwright
Total: 26 | Passed: 24 | Held: 1 | Pending: 1 | Duration: 300 ms
```

[Run on Playwright](../../how-to/running/playwright.md) has the rest, with the TypeScript settings it needs.

</TabItem>
</Tabs>

## What differs

The same 26 scenarios run everywhere. The totals differ because each host has its own words. One scenario of the café is pending, and one is held by [chapter 15](./retries-repeats-and-quarantine.md)'s quarantine file:

| | Standalone | Vitest | Jest | Playwright |
| --- | --- | --- | --- | --- |
| A pending scenario is shown as | pending | skipped | passed | skipped |
| A held scenario is shown as | held | skipped | passed, with a warning | skipped |
| A **worker** is | the run, or each process with `--workers` | one test file | one test file | one worker process |
| A `run` fixture, `BeforeRun`, `AfterRun` | once per run, with or without `--workers` | refused | refused | refused |

**Workers matter to the café.** Its `cafe` fixture has worker scope and starts the café's API, and `BeforeAll` asks it whether it is up. On Vitest and Jest both happen once for each feature file, so 17 files start 17 cafés. On the standalone runtime they happen once, or once in each process when you ask for workers.

**Run scope is the standalone runtime's.** A `run` fixture, a `BeforeRun` and an `AfterRun` happen once for everything one command runs, [with workers too](../../how-to/running/share-set-up-data.md). Vitest, Jest and Playwright have no process that is the whole run, so a feature that reaches one does not load there, and fails with [AM2534](../../reference/technical/error-codes.md#am2534). The café keeps to worker scope, which is why it runs on all four.

Each host also adds what only it has:

- **Standalone**: [`--workers`](../../how-to/running/parallel-feature-files.md), [`--watch`](../../how-to/running/rerun-on-save.md) and [`--format messages`](../../how-to/ci-and-reporting/messages-stream.md).
- **Playwright**: every step and hook is a `test.step`, so its HTML report, UI mode and trace viewer show a scenario line by line, and `page` and `request` are on the world. [Read a Playwright run](../../how-to/running/playwright-reports.md).
- **Vitest and Jest**: your runner's own workers, watch mode and reporters.

## Run it

Run the café in four processes:

```bash
pnpm exec autometa run --standalone --workers 4
```

```text title="The last line" output=run-workers
Environment: default | Total: 26 | Passed: 24 | Held: 1 | Pending: 1 | Duration: 300 ms | Workers: 4
```

Each process started a café of its own, on a port of its own. A suite that shares something outside its processes, a database or a fixed port, has to give each worker its own: see [Run feature files in parallel](../../how-to/running/parallel-feature-files.md#2-know-what-a-worker-shares).

## What you have now

A suite that runs on four hosts from one set of feature files and step files, and a reason to choose one. [Choose a host](../../how-to/running/runners.md) has the short version, with how each host finds its config and its profile, and [Hosts](../../concepts/hosts.md) explains what they share.

## Next

[Run in CI](./run-in-ci.md) runs all of this on every pull request.
