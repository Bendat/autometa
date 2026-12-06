---
sidebar_position: 13
---

# Write a project as a suite tree

A suite tree is a way to write step definitions without a builder. You make a **root**, put **groups** and **modules** under it, and declare steps and hooks on the node they belong to. The tree is the same shape as the folders your features sit in, so what a feature can use is what its node can see.

This page takes one small project from nothing to a run on all four hosts. The finished project is [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), and every snippet below is from it.

:::info What is in this release
The first slice of the tree is built: nodes, steps, hooks, parameter types, matchers and the world a step receives (`ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `scenario`, `step`, `table`, `docString`). **State, fixtures, env and step packs arrive in later slices.** Declaring one stops the load with [AM2501](../reference/error-codes.md#am2501), and `BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` stop a feature with [AM2505](../reference/error-codes.md#am2505). Until state exists, keep what a scenario shares in a module, as `journal.ts` does below. The [reference](../reference/suite-tree-api.md) lists every function.
:::

## 1. The root

```ts title="src/suite.ts"
import { defineMatcher, defineParameterType, defineSuite } from "@autometa/suite-tree";
import { journal } from "./journal";

const MENU = ["espresso", "latte", "cortado"] as const;

const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text,
});

const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: (MENU as readonly string[]).includes(actual) }),
});

export const root = defineSuite({
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu } },
});

export const { Given, When, Then, Before } = root;

Before(() => {
  journal.clear();
  journal.record("root:before");
});

Given("a root step exists", () => {
  journal.record("root:seen");
});

Then("{drink} is on the menu", (name: string, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});
```

`defineSuite` returns the node. `Given`, `When`, `Then` and the hooks are its members; destructure them once and import them where the steps are written.

A handler gets the step's parameters first and **the world last**. `{drink}` becomes `name`, and the world is the second argument, where `ensure` lives. A `function` handler also has the world as `this`.

```ts title="src/journal.ts"
const entries: string[] = [];

export const journal = {
  record: (entry: string): void => {
    entries.push(entry);
  },
  clear: (): void => {
    entries.length = 0;
  },
  entries: (): readonly string[] => [...entries],
};
```

Scenarios in a file run one after another, so a module that the first `Before` hook empties is enough until state is built.

## 2. A group and its modules

A group is a node under the root, and a module is a node under a group.

```ts title="src/groups/api/node.ts"
import { root } from "../../suite";

export const api = root.group("api", {});
export const { Given, Then, Before } = api;
```

```ts title="src/groups/api/example/node.ts"
import { api } from "../node";

export const example = api.module("example", {});
export const { Given, Then } = example;
```

A node sees its own steps, its parent's, and so on up to the root. `api/example` sees the root's `{drink}` parameter type and the group's steps. It does not see `api/other`.

Steps go in files next to the node. Both modules below declare the same text, and neither clashes with the other:

```ts title="src/groups/api/example/example.steps.ts"
import { journal } from "../../../journal";
import { Given } from "#groups/api/example";

Given("the api module step is visible", () => {
  journal.record("api:example:seen");
});
```

```ts title="src/groups/api/other/other.steps.ts"
import { journal } from "../../../journal";
import { Given } from "#groups/api/other";

Given("the api module step is visible", () => {
  journal.record("api:other:seen");
});
```

`#groups/api/example` is an import alias for the node's file. One entry in `package.json` makes all of them:

```json title="package.json"
{
  "imports": {
    "#groups/*": "./src/groups/*/node.ts"
  }
}
```

It works under Node, Vitest, Jest and Playwright, and TypeScript follows it with `"moduleResolution": "Bundler"` (or `node16` or `nodenext`). You can write `../node` instead; the alias is a convenience.

A hook on a group runs after the root's hooks, as it does in a builder project:

```ts title="src/groups/api/api.steps.ts"
import { journal } from "../../journal";
import { Before, Given } from "#groups/api";

Before(() => {
  journal.record("api:before");
});

Given("the api group serves a {drink}", (name: string, { ensure, is }) => {
  ensure(name).toBeOnTheMenu();
  ensure({ served: name, extras: 0 }).toEqual({ served: is.toBeOnTheMenu(), extras: 0 });
  journal.record(`api:served:${name}`);
});
```

`is.toBeOnTheMenu()` stands, inside `toEqual`, for any value that passes the matcher. `ensure(x).toBeOnTheMenu()` checks one value directly.

## 3. Tell the config where things are

The tree and the config agree on the nodes. The config lists the files to import and where each group's folder is:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "tag", strict: true },
      groups: {
        api: { root: "src/groups/api", modules: ["example", "other"] },
      },
    },
  },
});
```

- A feature is **placed by its folder**: `src/groups/api/example/ordering.feature` runs on the node `api/example`. A feature in `src/features` is on the root.
- A feature outside the folder can name its node with a tag: `@scope(api:example)` on the Feature line.
- A group or module the tree declares and `modules.groups` does not is [AM2504](../reference/error-codes.md#am2504).
- A project is a tree project when importing its files made tree nodes. Mixing it with a builder environment is [AM2503](../reference/error-codes.md#am2503).

```gherkin title="src/groups/api/example/ordering.feature"
Feature: The example module

  Scenario: A module sees its own steps, its group's and the root's
    Given a root step exists
    And the api group steps are loaded
    And the api module step is visible
    Then only the example module's step ran
```

## 4. Run it

Check the project first. It runs no scenario:

```bash
pnpm exec autometa verify
```

`parse` and `resolve` check a tree as they check any project: every file imports, every step in a feature has one definition its node can see. The `bind` stage does not yet convert a tree's parameters, and says so in a note (`22 steps could not be checked: no parameter registry was reachable for them`). A `{drink}` that does not convert shows up when the scenario runs.

Then run it on any host. The project does not change between them.

```bash
pnpm exec autometa run --standalone   # the built-in runtime
pnpm exec vitest run                  # with the autometa() plugin in vitest.config.ts
pnpm exec jest                        # with @autometa/jest-transformer for .feature files
node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test
```

```ts title="vitest.config.ts"
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["src/**/*.feature"] },
});
```

```js title="jest.config.cjs"
module.exports = {
  testMatch: ["<rootDir>/src/**/*.feature"],
  moduleFileExtensions: ["ts", "js", "json", "feature"],
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.ts$": "<rootDir>/ts-transform.cjs",
  },
};
```

```ts title="playwright.config.ts"
import { defineConfig } from "@playwright/test";

export default defineConfig({ testDir: "./src", testMatch: "features.spec.ts", workers: 1 });
```

```ts title="src/features.spec.ts"
import "./features/root.feature";
import "./groups/api/api.feature";
```

The packages the feature files import at run time must be dependencies of the project: `@autometa/executor`, `@autometa/runner`, `@autometa/gherkin`, `@autometa/scopes`, and the executor of the host (`@autometa/vitest-executor`, `@autometa/jest-executor` or `@autometa/playwright-executor`).

## What a step's world holds

| Member | Use |
| --- | --- |
| `ensure(value)` | `toBe`, `toEqual`, and every matcher declared on the node or above. In a node declared `assertions: { mode: "soft" }` a failure is collected and the step fails at its end with all of them |
| `is` | the same matchers as values for the expected side of `toEqual` |
| `log(text)` | adds a line to the step's report |
| `attach(name, data)` | attaches text, bytes or JSON to the step |
| `skip(reason)` | ends the scenario as pending |
| `signal` | an `AbortSignal`-like that is aborted when the step ends |
| `cleanup.add(label, fn)` | runs `fn` after the scenario, after the `After` hooks, last added first. Every cleanup runs; failures are reported together |
| `scenario`, `step` | the scenario's name and tags, the step's text |
| `table`, `docString` | the step's data table and doc string |

`current()` is on each node: a helper that is called from a step, and was not handed the world, reads it with `root.current()`. Called outside a step it throws.

## What does not work yet

| You write | You get | When |
| --- | --- | --- |
| `state`, `response(...)` | [AM2501](../reference/error-codes.md#am2501) | state slice |
| `fixtures`, `fixture(...)`, `override(...)`, `packageFixture(...)` | AM2501 | fixtures slice |
| `env`, `requires`, `defineEnv(...)` | AM2501 | env slice |
| `use`, `defineStepPack(...)`, `need()` | AM2501 | step-pack slice |
| `BeforeRun`, `AfterRun`, `BeforeAll`, `AfterAll` | [AM2505](../reference/error-codes.md#am2505) | fixtures slice (they need the scoped world) |

The `state` and `fixtures` members that appear on the world's types are not yet on the world a step receives. `autometa verify` does not check a tree's parameter conversions (see step 4).

## Next

- [Reference: the suite tree, first slice](../reference/suite-tree-api.md)
- [The project API](../reference/project-api.md#a-project-written-as-a-suite-tree), for how a load reads a tree
