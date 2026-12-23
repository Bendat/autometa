---
title: "Run on Playwright"
sidebar_label: "Playwright"
description: "Run your feature files as Playwright tests."
slug: /how-to/running/playwright
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Run on Playwright

This page sets up [Playwright Test](https://playwright.dev) so that it runs your `.feature` files.

## Before you start

A suite that runs with `pnpm exec autometa run --standalone`, such as the [café suite](../../guide/part-1/install-and-run.md) of the guide. Its `package.json` sets `"type": "module"`, and you need Node.js 22.19 or later. The suite does not change from one host to another: only the host's own config does.

## 1. Install Playwright and the loader

<Tabs groupId="package-manager">
<TabItem value="pnpm" label="pnpm" default>

```bash
pnpm add --save-dev @playwright/test @autometa/playwright-loader
```

</TabItem>
<TabItem value="npm" label="npm">

```bash
npm install --save-dev @playwright/test @autometa/playwright-loader
```

</TabItem>
<TabItem value="yarn" label="yarn">

```bash
yarn add --dev @playwright/test @autometa/playwright-loader
```

</TabItem>
</Tabs>

The loader brings the executor and the runner it needs, so a project lists `@autometa/autometa`, `@autometa/playwright-loader` and `@playwright/test`, 1.51 or later. The generated modules import your project's `@playwright/test`, because Playwright refuses a second copy.

## 2. Say that the project runs on Playwright

Set `runner: "playwright"` in `autometa.config.ts`, so that `autometa run` hands the run to Playwright.

```ts title="autometa.config.ts" file=none reason="the example has one config for every host, with runner vitest"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "playwright",
    roots: { features: ["src/features"], steps: ["src/suite.ts", "src/steps/**/*.ts"] },
    test: { timeout: "30s" },
  },
});
```

## 3. Write the Playwright config

```ts title="playwright.config.ts" file=examples/cafe-guide/playwright.config.ts region=playwright-config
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

The reporter is Autometa's own. [Read a Playwright run](./playwright-reports.md) says what it prints and what it can be configured to do.

## 4. Import the features from a spec file

Playwright does not find `.feature` files by itself. A spec file imports each one, and the loader turns each import into `test.describe` blocks:

```ts title="src/features.spec.ts" file=examples/cafe-guide/src/features.spec.ts region=playwright-spec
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

Features run, and are listed, in the order of the imports. The loader loads them one after another, so a feature whose steps are slow to load is not overtaken. The order of spec files, `fullyParallel` and several workers are Playwright's own.

## 5. Set up TypeScript

Playwright's TypeScript support and ES modules work together with these settings:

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

## 6. Run

```bash
pnpm exec autometa run                                  # every feature the spec files import
pnpm exec autometa run src/features/menu.feature        # only this one
pnpm exec autometa run --handover -- --project=api      # pass Playwright its own flags
```

`autometa run` starts Playwright with your config and the loader registered. It passes Playwright no feature files: a feature you name is carried to the loader, which leaves the other imports out. To start Playwright yourself, register the loader:

```bash
node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test
```

## Check it worked

The reporter prints each feature and its scenarios, and `npx playwright show-report` opens Playwright's own report if you add its `html` reporter. A run that finds no tests usually means the spec file is outside `testDir` or does not match `testMatch`.

Playwright's own reporters (`list`, `html` and the others) show a scenario a tag filter left out (`--tags`, `test.tagFilter`, `test.exclude`) as a skipped test; [Autometa's reporter](./playwright-reports.md#autometas-reporter) and [HTML report](../ci-and-reporting/build-a-report.md) count it apart, as *not selected*.

## Related

- [Use the browser and request fixtures](./playwright-browser.md)
- [Read a Playwright run](./playwright-reports.md)
- [Command line: Playwright](../../reference/technical/cli.md#playwright): how each option reaches Playwright.
