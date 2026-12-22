---
title: "Runners & loaders"
sidebar_label: "Run on a host"
description: "Set up each host, Vitest, Jest, Playwright and the standalone runtime, and see how it loads feature files."
slug: /how-to/running/runners
---

import Tabs from "@theme/Tabs";
import TabItem from "@theme/TabItem";

# Runners & loaders

Autometa supports multiple host runners. Each one uses a different “loader” to transform `.feature` files into the runner’s native test suites.

- **Jest**: transformer (`@autometa/jest-transformer`)
- **Vitest**: Vite plugin (`@autometa/vitest-plugins`)
- **Playwright**: Node loader (`@autometa/playwright-loader`)

Each host package brings the executor and the runner it needs, so a project lists `@autometa/autometa`, the host package and the host ([What to list](../../guide/installation.md#what-to-list)).

The `autometa` command (it comes with `@autometa/autometa`) is optional but useful: it reads `autometa.config.ts`, loads the root, groups and modules of your [suite tree](../../guide/suite-tree.md), and can delegate execution to your chosen runner. The same project runs on every one of them: [Write a project as a suite tree](../../guide/suite-tree.md#4-run-it) shows each host's config.

## Choosing a runner

- **Vitest**: fastest dev loop for Node/API tests; great for `.feature` authoring + watch mode.
- **Jest**: stable, widely adopted; good fit if your repo already standardizes on Jest.
- **Playwright**: best for browser/E2E, tracing, screenshots; requires a `.spec.ts` entrypoint (Playwright can’t discover `.feature` files directly).
- **Built-in (CLI)**: no runner to install; `autometa run` runs the features itself when the config has no `runner` (or `runner: "standalone"`), and `autometa run --standalone` does it whatever the config names. See the last tab.

## Setup (tabbed)

<Tabs groupId="runner" defaultValue="vitest" values={[{label: "Vitest", value: "vitest"},{label: "Jest", value: "jest"},{label: "Playwright", value: "playwright"},{label: "Built-in (CLI)", value: "standalone"}]}>
<TabItem value="vitest">

**Strengths**
- Fast feedback + great watch mode
- Native ESM-friendly workflow

**Tradeoffs**
- Not a browser runner (use Playwright for UI/E2E)

**Install**
```bash
pnpm add -D vitest @autometa/vitest-plugins
```

The plugin depends on the Vitest executor and the runner, and its generated module imports them through the plugin's own runtime module, so your project does not list them.

**Vitest config**
```ts title="vitest.config.ts"
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["**/*.feature"],
  },
});
```

</TabItem>
<TabItem value="jest">

**Strengths**
- Common in monorepos; easy to integrate where Jest is already used

**Tradeoffs**
- ESM/TS configuration can be noisier than Vitest in some setups

**Install**
```bash
pnpm add -D jest ts-jest @types/jest @autometa/jest-transformer
```

The transformer depends on the Jest executor and the runner, and its generated module requires them through the transformer's own runtime module, so your project does not list them.

**Jest config**
```js title="jest.config.cjs"
module.exports = {
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.tsx?$": ["ts-jest", { useESM: true }],
  },
  testMatch: ["**/*.feature"],
  testEnvironment: "node",
};
```

**What the transformer does**

Each `.feature` file becomes a small module that asks the project which step files the feature can see, requires them through Jest (so `ts-jest`, `moduleNameMapper` and the module registry apply), and registers the feature. The same code decides this under `pnpm jest` and under `autometa run`. Nothing about the project is written into the module, so a cached transform never goes stale when you add or edit a step file.

The `roots.steps` entries are expanded the way the CLI and the Vitest plugin expand them: a folder loads every code file in it, and a glob loads what it matches. With `stepScoping: "scoped"` a feature loads only its own group's step files and the root's, and runs on its own node of the suite tree.

</TabItem>
<TabItem value="playwright">

**Strengths**
- Browser automation + tracing/snapshots
- Best choice for UI/E2E validation

**Tradeoffs**
- Playwright does not discover `.feature` files by itself; you must import them from a `.spec.ts` entrypoint.
 - For smooth TS + ESM interop, set `module: "ESNext"` and `moduleResolution: "Bundler"` in your `tsconfig.json`.

**Install**
```bash
pnpm add -D @playwright/test @autometa/playwright-loader
```

The loader depends on the Playwright executor and the runner, and its generated module imports them through the loader's own runtime module, so your project does not list them. The module imports `@playwright/test` from your project: Playwright refuses a second copy.

**Run**
```bash
pnpm exec autometa run                          # every feature the spec files import
pnpm exec autometa run src/features/login.feature
pnpm exec autometa run --handover -- --project=api
```

`autometa run` starts Playwright with your config and the loader registered and gives it no feature files. A feature you name is carried to the loader, which leaves the other imports out. See [Playwright](../../reference/technical/cli.md#playwright).

**Entry spec**
```ts title="src/features.spec.ts"
import "@autometa/playwright-loader/register";

import "../features/login.feature";
import "../features/checkout.feature";
```

**Playwright config**
```ts title="playwright.config.ts"
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./src",
  testMatch: "**/*.spec.ts",
});
```

**What the loader does**

Each `.feature` import becomes a small ES module that asks the project which step files the feature can see, imports them through Playwright's own module loading (so its TypeScript transform applies), and registers the feature with `test.describe`. The same code decides this under `pnpm playwright test` and under `autometa run`. Nothing about the project is written into the module.

The `roots.steps` entries are expanded as before. With `stepScoping: "scoped"` a feature now loads only its own group's step files and the root's, and runs on its own node of the suite tree. The resolved Autometa config (`test.tagFilter`, `test.timeout`, and the rest) now reaches the executor; `AUTOMETA_TAGS` still overrides the tag filter at run time. Files in a steps root named `*.spec.*` or `*.test.*`, and anything under `node_modules`, are not imported as step files.

**Playwright's `page`, `context`, `request` and `browserName`**

On Playwright a scenario's world has the test's own fixtures, under Playwright's names. Say which scenarios need a browser, and import the types once:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";
// The types of `page`, `context`, `request` and `browserName` on a scenario's world.
import "@autometa/playwright-loader/world";

export const root = defineSuite({});
export const { Given, When, Then } = root;
```

```ts title="src/groups/board/node.ts"
import { root } from "../../suite";

// Every scenario of this group, and of the modules below it, is given a page.
export const board = root.group("board", { playwright: ["page"] });
export const { When, Then, After } = board;
```

```ts title="src/groups/board/board.steps.ts"
import { After, Then, When } from "./node";

// An arrow handler takes the world after the expression's parameters.
When("the board lists the {word} at {int}", async (drink: string, price: number, { page }) => {
  await page.setContent(`<h1>Today</h1><p>${drink} ${price}</p>`);
});

// A `function` handler has the same world as `this`.
Then("the board reads {string}", async function (line: string) {
  await this.page.getByText(line).waitFor();
});

// So does a scenario's hook.
After(async ({ page, ensure }) => {
  ensure(await page.getByRole("heading").textContent()).toBe("Today");
});
```

`request` and `browserName` are there for every scenario on Playwright and need no declaration, so a scenario that only calls an API starts no browser:

```ts title="src/groups/orders/orders.steps.ts"
When("the menu is asked for", async ({ request, ensure }) => {
  const response = await request.get("/menu"); // `baseURL` and headers come from `use` in playwright.config.ts
  ensure(response.ok()).toBe(true);
});
```

`page` and `context` are declared on `defineSuite`, a group or a module: `playwright: ["page"]` gives both (a page is made in a context), and `playwright: ["context"]` gives the context without a page, for a step that opens its own. A node's scenarios get what it and every node above it declare. Playwright reads which fixtures a test asks for before it runs it, which is why a step cannot ask for one as it goes: a scenario that reads an undeclared one fails with [AM2538](../../reference/technical/error-codes.md#am2538), which names the node and the line to add. It is the node of the scenario's feature that counts, wherever the step or hook is written, so put a hook that reads `page` on a node that declares it. Declaring it on the root launches a browser for every scenario.

- **They are the test's own.** `use` in `playwright.config.ts` (projects, `baseURL`, `storageState`, `screenshot`, `video`, `trace`) applies to them, and what a step does with them is shown inside that step in Playwright's report.
- **Who has them.** Steps, scenario hooks (`Before`, `After`, `BeforeStep`, `AfterStep`) and scenario-scoped fixtures. Hooks and fixtures of a wider scope (feature, worker, run) do not: a page belongs to one test.
- **Retries.** Autometa's own retries run inside one Playwright test, so a retried scenario keeps the page and context of the first attempt. Playwright's `retries` starts a new test, with new ones.
- **Other runners.** The declaration is accepted and ignored, and reading any of the four fails with [AM2539](../../reference/technical/error-codes.md#am2539). Skip such a node with [`requires`](../../reference/api/suite-tree-api.md#requires), as the [suite tree example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/web) does.
- **Types.** The import adds the four to every world of the TypeScript program that includes it, whether or not a node declares them. Give a suite that also runs on another runner a `tsconfig.json` of its own, so its worlds do not offer them.
- **Names.** `page`, `context`, `request` and `browserName` cannot be fixture names, on any runner ([AM2511](../../reference/technical/error-codes.md#am2511)).

**What a scenario looks like in Playwright's reports**

Playwright's HTML report, UI mode and trace viewer are organised by `test.step`, so each part of a scenario is one. Titles do not change: a test is still named for its scenario and its suites are the feature, rule and outline, so `--grep` and anything else that keys on a title keeps working.

| In Autometa | In Playwright |
| --- | --- |
| A step, with its `BeforeStep` and `AfterStep` hooks | A `test.step` titled with the keyword and text (`Given the customer is Maya`), located at the step's line in the `.feature` file. The HTML report's data and the trace carry that place, and the trace includes the feature's text as a source |
| A hook of any kind | A `test.step` titled `<Kind>: <name>` (`Before: open the till`), or just `<Kind>`, located at the hook's source |
| A step that did not run because an earlier one failed | A skipped step, listed in order after the one that failed |
| A step that ends the scenario pending (`skip(reason)`) | A skipped step with the reason, and the test skipped. It is not shown as failed |
| A retry (`test.retries`) | The first attempt's steps are children of the test; each later attempt is a parent step named `Retry 1`, `Retry 2` and so on |
| `attach(name, data)` | A Playwright attachment made inside the step, so it is filed under that step |
| `log(...)`, `log.warn(...)` and the other levels | One attachment named `log` on the step that made them, one line per entry: the text of an `info` entry, and the level then the text for the others |

Steps are not boxed (`box: true`), so a failure keeps its own stack and Playwright's code frame is the failing line in your step file, not the step's line in the feature.

For this scenario, and a `Before` hook named `open the till` in `suite.ts`

```gherkin title="features/orders.feature"
Feature: Orders share what a scenario created

  Scenario: Steps share the order an earlier step placed
    Given the customer is Maya
    When the customer orders 2 latte
    Then the order was accepted
    And the order total is 8
    And the bill is 8
    And the customer is still Maya
```

with `Then the order was accepted` failing, a reporter that reads Playwright's `TestStep`s sees these steps, each with the place Playwright links it to and how it ended (the rows Playwright adds itself, such as `Before Hooks`, are left out):

```text
Before: open the till             suite.ts:6:1  passed
Given the customer is Maya        features/orders.feature:4:5  passed
When the customer orders 2 latte  features/orders.feature:5:5  passed
Then the order was accepted       features/orders.feature:6:5  failed
And the order total is 8          features/orders.feature:7:5  skipped
And the bill is 8                 features/orders.feature:8:5  skipped
And the customer is still Maya    features/orders.feature:9:5  skipped
```

The `list` reporter prints the same titles when it is asked for steps (`reporter: [["list", { printSteps: true }]]`), without the places. The HTML report and the trace hold the same rows in the same order: the failed step carries the error, and a skipped step is marked `skipped` (with the reason, for a step that ended the scenario pending).

The scenario's whole view (levels, hooks, the example's row, the keywords in the feature's language, the error's own location) travels with the test as an attachment named `_autometa-scenario`, of content type `application/vnd.autometa.scenario-view+json`. Playwright's terminal reporters, its HTML report and its trace viewer leave out an attachment whose name starts with an underscore, so you do not see it there; Autometa's reporter (below) reads it. Autometa's own records (`application/vnd.autometa.*`) are not otherwise attached.

The runtime that does this needs `@playwright/test` 1.51 or later: `location` on `test.step` (1.48), `test.step.skip` (1.50) and the step's own `skip` (1.51). `@autometa/playwright-executor` and `@autometa/playwright-loader` say so in their peer range.

**Autometa's reporter for Playwright**

Playwright's own terminal reporters print a scenario as one row, and a failure as a block that does not mention the feature. Autometa's reporter prints what `autometa run --standalone` prints, through the same renderer, so a run reads the same under either:

```ts title="playwright.config.ts"
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./src",
  testMatch: "**/*.spec.ts",
  reporter: [["@autometa/playwright-loader/reporter"], ["html", { open: "never" }]],
});
```

For the scenario above, with `Then the order was accepted` failing after it wrote `placed order 201` to the console, a run prints this (the block is the reporter's own output, checked by a test):

```text
Feature: Orders share what a scenario created
  ✗ Scenario: Steps share the order an earlier step placed (31 ms)
    ✓ Given the customer is Maya
    ✓ When the customer orders 2 latte
    ✗ Then the order was accepted  features/orders.feature:6
        placed order 201

        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: 200
        Received: 201

        suite.ts:11:15
           9 | Then("the order was accepted", ({ ensure }) => {
          10 |   console.log("placed order", 201);
        > 11 |   ensure(201).toBe(200);
             |               ^
          12 | });
        7 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ○ And the order total is 8
    ○ And the bill is 8
    ○ And the customer is still Maya
Total: 1 | Failed: 1 | Duration: 1.73 s
```

A scenario that passed is one line, a scenario that did not pass lists its steps, and the error is under the step that failed, with its code frame. The layout, the colours and what a step's log entries look like are described on [Terminal output](../../reference/technical/terminal-output.md); [Under Playwright](../../reference/technical/terminal-output.md#under-playwright) says what differs.

- **Beside Playwright's other reporters.** It prints to the terminal, so Playwright adds no terminal reporter of its own: it takes the place of `list`, `line` and `dot`. Pick one of them. `html`, `junit`, `json`, `blob` and trace recording need nothing from it, run beside it and gain the steps above, so `reporter: [[...], ["html", { open: "never" }]]` prints the run once and writes the report as well. Listing `list` as well prints every scenario twice.
- **The console.** What a step writes with `console.log` and `console.error` is under that step (secrets in it are masked: see the next point). Playwright captures a test's output; the reporter puts each line under the step that was open when it arrived (standard output as `info`, standard error as `warn`). Nothing is patched, and a line that arrives with no test (a global setup, a web server) is written as it comes.
- **Secrets are masked at the source.** A secret the run knows (a variable declared `.secret()` in an env, a variable whose name looks like one, a name in `reporting.redact`) is masked in what a step prints, as `‹RELAY_TOKEN›`. The Playwright worker wraps `console.log`, `info`, `debug`, `warn` and `error` once and masks the text **before Playwright captures it**, so the secret is in none of Autometa's reporter's output, Playwright's raw standard output, its HTML report (the test's stdout and stderr), its JSON report and its trace. A call whose text holds no secret reaches Playwright untouched. What is not masked: other console methods (`dir`, `table`, `group`, `trace`), direct writes to `process.stdout` and `process.stderr`, and output of a process other than the worker. The strings of the scenario's view (errors, `log(...)` entries) are masked by the redactor as in the standalone runtime, so the reporter shows them masked; Playwright's own HTML report shows an error's message as it was thrown, so keep a secret out of an error message. Playwright's own run metadata is not touched either: on CI it puts the repository's diff in its reports (`config.metadata.gitDiff`), which holds a secret as a source file writes it, if you wrote one there.
- **As the run goes.** A scenario's block is written when its test ends. With several workers the blocks arrive in the order the tests finish, never mixed line by line, and a feature's heading is written again when another feature's scenario came between.
- **Tests that are not scenarios.** A plain `*.spec.ts` test in the same run, a scenario that timed out before it ended and a scenario Playwright skipped are drawn from the steps Playwright records, in the same layout and with no keywords.
- **Hooks.** Only hooks you wrote are listed: a named hook (`Before: open the till`) or one in your own files. The hooks Autometa registers itself are not, unless one failed. Playwright's own HTML report and trace still show every row.

The options go in the config, after the reporter's name:

```ts
reporter: [["@autometa/playwright-loader/reporter", { logs: "all", stack: "full" }]],
```

| Option | Default | What it does |
| --- | --- | --- |
| `logs` | `"auto"` | Which log entries a scenario that passed shows: `"auto"` (the console's and `warn` and `error`), `"all"`, or `"failed"` (only for scenarios that did not pass). A scenario that did not pass always shows all. |
| `stack` | `"project"` | `"full"` prints every frame of an error's stack. The environment variable `AUTOMETA_STACK=full` does the same. |
| `color` | what the terminal supports | `false` turns colour off. `NO_COLOR` and a pipe do too. |
| `root` | the folder of the Playwright config | The folder the feature and step files in a scenario's view are relative to, which the reporter reads to print a code frame. Set it when the Autometa project's root is not the Playwright config's folder. |

The reporter reads the scenario's view from the `_autometa-scenario` attachment above, which `@autometa/playwright-executor` attaches to each test. A project on an older executor, or a test that has none, is drawn from Playwright's steps instead.

**The order of features in one spec file**

The features a spec file imports are declared to Playwright in the order of its imports, so they list, run and report in that order. The loader loads them one after another: a feature whose steps are slow to load is not overtaken by a feature imported after it. Playwright's own ordering is not changed by this. The order of the spec files, `fullyParallel`, and several workers are Playwright's to decide.

```ts title="src/checkout.spec.ts"
import "@autometa/playwright-loader/register";

// Listed and run first, even though its step files take longer to load.
import "../features/checkout.feature";
import "../features/login.feature";
```

A feature a spec file loads with its own `await import()` keeps the order in which that code awaits it.

</TabItem>
<TabItem value="standalone">

**Strengths**
- Nothing to install besides the CLI: no Vitest, Jest or Playwright, no loader, no `.spec.ts` entry file
- Cucumber Messages output (`--format messages`) and the CLI's own [terminal report](../../reference/technical/terminal-output.md)
- It is what `autometa run` uses when the config names no `runner` (or names `"standalone"`), and what `--standalone` forces whatever the config names

**Config**

Leave `runner` out. The key is for a project that runs on a host; `runner: "standalone"` is the same thing, written down:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
  },
});
```

See [The runner key](../../reference/technical/configuration.md#the-runner-key).

**Run**

With no `runner` in the config, `--standalone` is optional:

```bash
pnpm exec autometa run
pnpm exec autometa run --standalone
pnpm exec autometa run --standalone --tags "@smoke and not @slow"
pnpm exec autometa run --standalone -g backoffice -m orders
pnpm exec autometa run --standalone features/orders/*.feature --format messages:reports/run.ndjson
pnpm exec autometa run --standalone --workers 4 --format messages:reports/run.ndjson
```

With `--workers` the file is written the same way by the CLI and its workers: each scenario carries the number of the worker that ran it as `workerId`, and the scenarios are in the order they finished. See [A run with workers](../../reference/technical/messages.md#a-run-with-workers).

**What the runtime does**

The CLI bundles your step files with esbuild (using the `builder` settings from `autometa.config.ts`), then, for each feature file, asks the project which node it runs on and which step files that node can see. That is the same question the Vitest plugin, the Jest transformer and the Playwright loader ask, answered by the same function, so a feature runs the same steps here as under any runner. A file runs only when a feature that can see it is registered; the support roots (`roots.support` and the like) and `events` load before the steps.

```text
$ pnpm exec autometa run --standalone
Feature: Api login
  ✓ Scenario: a group's own step wins over the root's (3 ms)
Feature: Browse
  ✓ Scenario: the other group's own step is used (2 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 11 ms
```

The exit code is 1 when a scenario fails and also when a feature or process hook (`BeforeAll`, `AfterAll` and the rest) throws, or a worker fixture's teardown does. A failed set-up hook fails the scenarios that need it. A failed tear-down hook leaves them passed and adds a line under the summary:

```text
Environment: default | Total: 3 | Passed: 3 | Duration: 9 ms
✗ AfterAll (steps/suite.ts:30) failed: AfterAll failed: the till would not start
```

See [When one of them throws](../../guide/suite-tree.md#when-one-of-them-throws).

You can also point the runtime at a manifest, as the other runners do:

```bash
AUTOMETA_MANIFEST=ci/project.json pnpm exec autometa run --standalone
```

</TabItem>
</Tabs>

### Selecting a config environment

Each runner resolves `autometa.config.ts` itself, so the profile it uses is chosen by `AUTOMETA_ENVIRONMENT` (or by `-e` when you start through the CLI, which sets the variable for you):

```bash
autometa run -e ci                         # any runner
AUTOMETA_ENVIRONMENT=ci pnpm vitest run
AUTOMETA_ENVIRONMENT=ci pnpm jest
AUTOMETA_ENVIRONMENT=ci pnpm playwright test
```

Precedence and more examples are in the [CLI reference](../../reference/technical/cli.md#environments-profiles).

### Selecting the config file

Each runner finds the config the same way the CLI does, using the shared `@autometa/project` package. In order:

1. `AUTOMETA_CONFIG`, a path relative to the folder the runner runs in, or absolute.
2. An upward search from the runner's root (the Vite root, Jest's `rootDir`, the project root the Playwright loader works from) for `autometa.config.{ts,mts,cts,js,mjs,cjs}`, then `autometa.<name>.config.*`. The nearest folder that holds one wins, so a runner started in a subfolder finds the config above it.

Jest also accepts `transformerConfig.configPath` (relative to `rootDir`) ahead of `AUTOMETA_CONFIG`.

`autometa run -c <file>` sets `AUTOMETA_CONFIG` to the absolute path of the file for whichever runner it starts, so you can pick a config on the command line:

```bash
autometa run -c configs/autometa.ci.config.ts          # any runner
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm vitest run
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm jest
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm playwright test
```

A file named by `AUTOMETA_CONFIG` that does not exist stops the run with `AM1001`. The folder that holds the config is the project root, and the config's relative paths resolve against it. Details, with the search order and the `AM1006` warning, are in [Config discovery and the project root](../../reference/technical/cli.md#config-discovery-and-the-project-root).

With Vitest, the config can sit above the Vite root (for example `/repo/autometa.config.ts` with the Vite root at `/repo/tests`). Its step roots, event roots and module group roots still resolve against the config's folder; see [A config above the Vite root](../../reference/technical/cli.md#a-config-above-the-vite-root).

The Jest transformer no longer reads the config when it transforms; each feature resolves it when it loads, so switching `AUTOMETA_CONFIG` needs no cache clearing. A missing config shows up as a failed suite with `AM1001`. The Playwright loader behaves the same way: with no config at all it used to fall back to default step folders and now stops with `AM1001`.

## Empty blocks in a feature file

A scenario with no steps is skipped on every runner, with the reason `no-steps` ([A scenario with no steps](../../guide/authoring.md#a-scenario-with-no-steps)). A `Rule:` with no scenario and a `Scenario Outline:` with no example rows are not declared, so they are not a problem on any runner. [AM2113](../../reference/technical/error-codes.md#am2113) names each of these blocks as a warning before a run, with its file and line, so the draft is visible on every runner. A feature file with **no scenarios at all** is the runner's to judge:

| Runner | A feature file with no scenarios |
| --- | --- |
| Vitest | fails the file (`No test found in suite`) |
| Jest | fails the file (`Your test suite must contain at least one test`) |
| Playwright | runs nothing |
| Standalone | prints the feature's heading and runs nothing; the exit code is `0` |

## What the loader does

Regardless of runner, the loader is responsible for:

- Converting `.feature` documents into native suites/tests
- Loading step modules from `roots.steps` (and related roots like `roots.support`)
- Loading `events` modules (side effects / listeners) when configured

