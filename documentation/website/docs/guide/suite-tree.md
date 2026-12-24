---
title: "Write a project as a suite tree"
sidebar_label: "Write a project as a suite tree"
description: "Write a whole project as a suite tree: nodes, state, fixtures, environment variables, the HTTP client and step packs."
slug: /guide/suite-tree
---

# Write a project as a suite tree

A suite tree is a way to write step definitions without a builder. You make a **root**, put **groups** and **modules** under it, and declare steps and hooks on the node they belong to. The tree is the same shape as the folders your features sit in, so what a feature can use is what its node can see.

This page takes one small project from nothing to a run on all four hosts. The finished project is [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), and every snippet below is from it.

:::info What is in this release
Built: nodes, steps, hooks, parameter types, matchers, the world a step receives (`ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `ready`, `run`, `unique`, `feature`, `scenario`, `step`, `table`, `docString`) and **state** (`slot`, `response`, `world.state`; see [Sharing state between steps](#sharing-state-between-steps)). **Fixtures** (`fixtures`, `fixture`, `override`, `packageFixture`, `layers`) and the hooks `BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll`; see [Fixtures](#fixtures). **Env** (`defineEnv`, `e`, `env`, `requires`; see [Environment](#environment)) is built too. **Step packs** (`defineStepPack`, `need`, `use`, with private state of their own; see [Step packs](#step-packs)) are built, and that completes the suite tree. The [reference](../reference/api/suite-tree-api.md) lists every function.
:::

## 1. The root

```ts title="src/suite.ts"
import { defineMatcher, defineParameterType, defineSuite } from "@autometa/autometa";
import { journal } from "./journal";

const MENU = ["espresso", "latte", "cortado"] as const;
export type Drink = (typeof MENU)[number];

const onTheMenu: ReadonlySet<string> = new Set(MENU);
const isDrink = (text: string): text is Drink => onTheMenu.has(text);

const drink = defineParameterType({
  name: "drink",
  regexp: new RegExp(MENU.join("|")), // the menu, written once
  transformer: (text: string): Drink => {
    if (!isDrink(text)) throw new Error(`"${text}" is not on the menu`);
    return text;
  },
});

const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: onTheMenu.has(actual) }),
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

Then("{drink} is on the menu", (name: Drink, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});
```

`defineSuite` returns the node. `Given`, `When`, `Then` and the hooks are its members; destructure them once and import them where the steps are written.

The menu is written once: the parameter type's pattern, the matcher and the `Drink` type all come from `MENU`, so adding a drink is one edit, and `{drink}` hands a step a `Drink` rather than any `string`.

A handler gets the step's parameters first and **the world last**. `{drink}` becomes `name`, and the world is the second argument, where `ensure` lives. A `function` handler also has the world as `this`.

The root's steps below record what ran in a small module, `journal.ts`. That is only so the ordering examples can show which hook ran first; state that steps share belongs in a slot (see [Sharing state between steps](#sharing-state-between-steps)).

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

The first `Before` hook empties it, so each scenario starts with an empty journal.

## 2. A group and its modules

A group is a node under the root, and a module is a node under a group.

```ts title="src/groups/api/node.ts"
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

export const api = root.group("api", {
  state: { customer: slot<string>() },   // see "Sharing state between steps"
});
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

Before(({ state }) => {
  journal.record("api:before");
  state.customer = "a walk-in customer";
});

Given("the api group serves a {drink}", (name: string, { ensure, is }) => {
  ensure(name).toBeOnTheMenu();
  ensure({ served: name, extras: 0 }).toEqual({ served: is.toBeOnTheMenu(), extras: 0 });
  journal.record(`api:served:${name}`);
});
```

`is.toBeOnTheMenu()` stands, inside `toEqual`, for any value that passes the matcher. `ensure(x).toBeOnTheMenu()` checks one value directly, and it takes `.not`, `ensure.soft(x)` and `ensure.all(...)` like any matcher of the library (see [Assertion plugins](../how-to/assertions/assertion-plugins.md)).

## 3. Tell the config where things are

The tree and the config agree on the nodes. The config lists the files to import and where each group's folder is:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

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
        api: { root: "src/groups/api", modules: ["example", "other", "orders"] },
      },
    },
  },
});
```

- A feature is **placed by its folder**: `src/groups/api/example/ordering.feature` runs on the node `api/example`. A feature in `src/features` is on the root.
- A feature outside the folder can name its node with a tag: `@scope(api:example)` on the Feature line.
- Groups with no child modules can declare `modules: []` or omit `modules` (for example `{ root: "src/groups/health", modules: [] }`).
- The folders can declare the groups for you: `discover: "src/groups"` under `modules` makes each folder of `src/groups` a group and each folder inside one a module, and `groups` is then only for what the folders do not say. See [Let the folders declare the groups](../how-to/project/monorepos.md#let-the-folders-declare-the-groups).
- `autometa run -g <group>` and `autometa run -m <module>` narrow runs using `modules.groups` directly — `modules.relativeRoots` is not required on a suite tree.
- A group or module the tree declares and `modules.groups` does not is [AM2504](../reference/technical/error-codes.md#am2504).
- A group or module that `modules.groups` declares and the tree gives no node is an empty node: its features run on the nearest ancestor that has one, with that node's steps and hooks, and the plan warns with [AM2532](../reference/technical/error-codes.md#am2532).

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

`parse` and `resolve` check a tree as they check any project: every file imports, every step in a feature has one definition its node can see. The `bind` stage converts each argument with the parameter types of the feature's node, so a `{drink}` that rejects a value is found before the run ([AM2110](../reference/technical/error-codes.md#am2110)). `resolve` also checks each bound step's table and doc string against what the definition declares ([AM2302](../reference/technical/error-codes.md#am2302), [AM2309](../reference/technical/error-codes.md#am2309), [AM2301](../reference/technical/error-codes.md#am2301)).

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
import "./groups/api/orders/orders.feature";
```

The project lists `@autometa/autometa`, the host package (`@autometa/vitest-plugins`, `@autometa/jest-transformer` or `@autometa/playwright-loader`) and the host itself. The host package depends on the executor and the runner its generated feature modules call, so they are not listed. The host's own file pattern (`test.include`, `testMatch`, or the Playwright spec) must cover the folders in `roots.features`. [What to list](../reference/api/packages-and-imports.md#what-to-list) has the table.

## Sharing state between steps

Steps of one scenario often need to hand a value on: the order one step placed is the order the next step checks. A **slot** is a typed place for that value, declared on the node that owns it. Every scenario gets its own slots, empty at the start, so nothing leaks from one scenario to the next and there is nothing to reset.

The cafe's `api/orders` module keeps the order a scenario placed:

```ts title="src/groups/api/orders/node.ts"
import { response, slot } from "@autometa/autometa";
import type { PlacedOrder } from "../../../till";
import { api } from "../node";

export const orders = api.module("orders", {
  state: {
    placed: response<PlacedOrder>("Place Order"),   // the whole response of a call, named as the business names it
    tip: slot<number>(),
  },
});
export const { Given, When, Then, state } = orders;
```

`slot<T>()` is a place for a `T`. `response<T>(phrase)` is a slot that holds the response of one call, and the phrase is the name the business gives that call. Both read and write the same way; the phrase appears in error messages and lets [`httpOutcomeSteps`](../how-to/http-and-apis/mapped-http-steps.md#5-generic-outcomes-httpoutcomesteps-and-migration-aid) look up the response by name. Each `response(phrase)` in a node chain (across nodes and attached step packs) must have a unique phrase ([`AM2529`](../reference/technical/error-codes.md#am2529)).

:::note Migrating duplicate `response(phrase)` labels
If an existing suite reuses one phrase across differently named slots (for example, `created: response("Order")` and `lookedUp: response("Order")`), give each slot a distinct phrase such as `"Create Order"` and `"Look Up Order"`. Redeclaring the same slot name with the same phrase on a descendant node remains valid.
:::

### Read and write with property syntax

A step receives `state` in its world. Write a slot by assigning to it, read it by naming it, and the type is the slot's:

```ts title="src/groups/api/orders/orders.steps.ts"
import { till } from "../../../till";
import { When, Then } from "#groups/api/orders";

When("the customer orders {int} {drink}", (quantity: number, drink: string, { state }) => {
  state.placed = till.place(drink, quantity);          // a PlacedOrder: anything else is a compile error
});

Then("the order total is {int}", (total: number, { state, ensure }) => {
  ensure(state.placed.body.total).toBe(total);         // reads what the step above stored
});
```

```gherkin title="src/groups/api/orders/orders.feature"
Scenario: Steps share the order an earlier step placed
  Given the customer is Maya
  When the customer orders 2 latte
  Then the order was accepted
  And the order total is 8
```

### A slot that is not set yet

Reading a slot before anything set it throws [AM2507](../reference/technical/error-codes.md#am2507). The message names the slot, the phrase of a response, the node, and the steps in your project that assign it:

```text
AM2507: State slot "placed" ("Place Order") of "api/orders" was read before anything set it in this scenario. Assigned by: "the customer orders {int} {drink}" (src/groups/api/orders/orders.steps.ts:9). If it is legitimately absent, check state.has("placed") first.
```

Because a read can throw, `if (state.tip)` is not how to ask whether a tip was given. Ask with `state.has(name)`:

```ts
Then("the bill is {int}", (bill: number, { state, ensure }) => {
  const tip = state.has("tip") ? state.tip : 0;       // an optional value: ask before reading
  ensure((state.placed.body.total ?? 0) + tip).toBe(bill);
});

Then("nothing has been ordered yet", ({ state, ensure }) => {
  ensure(state.has("placed")).toBe(false);
});
```

A slot that was set to `undefined` counts as set. `has` takes the name of a slot the node sees; any other name is [AM2502](../reference/technical/error-codes.md#am2502) (and a compile error).

### Every scenario starts empty

```gherkin
Scenario: Each scenario starts with empty slots
  Then nothing has been ordered yet
  And the customer is still "a walk-in customer"
```

The scenario above runs after others that placed orders, and sees none of them. State belongs to one scenario on every host (standalone, Vitest, Jest and Playwright), and a scenario's steps and its `Before` and `After` hooks share it. It does not exist in `BeforeFeature` and `AfterFeature`, which run once per feature file: the types leave `state` off their world, and a plain JavaScript project reads `state` there and gets [AM2510](../reference/technical/error-codes.md#am2510).

### A default from a hook, and slots from a group

A slot a group declares is seen by every module below it, and a `Before` hook can give it a value before the first step:

```ts title="src/groups/api/api.steps.ts"
import { Before } from "#groups/api";

Before(({ state }) => {
  state.customer = "a walk-in customer";
});
```

```ts title="src/groups/api/orders/orders.steps.ts"
Given("the customer is {word}", (name: string, { state }) => {
  state.customer = name;                                // a step changes it
});
```

A module sees its own slots and its ancestors'; it does not see a sibling's or a descendant's. Two siblings may use one name for different slots.

### A helper that was not handed the world

The node exports `state` as handles: `state.placed.get()`, `.set(value)` and `.has()`. A helper imports them and finds the running scenario itself, so it needs no world parameter:

```ts title="src/groups/api/orders/receipt.ts"
import { state } from "#groups/api/orders";

export function receiptLine(): string {
  const { body } = state.placed.get();
  const tip = state.tip.has() ? state.tip.get() : 0;
  return `${state.customer.get()}: ${body.quantity} ${body.drink}, ${(body.total ?? 0) + tip}`;
}
```

```ts title="src/groups/api/orders/orders.steps.ts"
Then("the receipt reads {string}", (line: string, { ensure }) => {
  ensure(receiptLine()).toBe(line);
});
```

The handles work in a step or hook of the node or a node below it. Outside a running step, in a `BeforeFeature`, `AfterFeature`, `BeforeRule` or `AfterRule` hook, or from a node that does not see the slot, they throw [AM2510](../reference/technical/error-codes.md#am2510).

### A step that expects a failure

A slot holds anything, an error included. This step provokes AM2507 on purpose and keeps what it caught for the next step:

```ts
When("the customer asks for the order before ordering", ({ state }) => {
  try {
    void state.placed;
  } catch (error) {
    state.failure = error as SuiteTreeError;
  }
});

Then("the failure names the {string} slot", (phrase: string, { state, ensure }) => {
  ensure(state.failure.code).toBe("AM2507");
  ensure(state.failure.message.includes(`"placed" ("${phrase}")`)).toBe(true);
});
```

### What the compiler and the loader refuse

| You write | You get |
| --- | --- |
| `state.placed = "text"` where the slot is a `PlacedOrder` | a compile error: the type is not assignable |
| `state.notDeclared` | a compile error: the property does not exist on the node's state |
| `state.has("notDeclared")` | a compile error; at run time [AM2502](../reference/technical/error-codes.md#am2502) |
| a slot named `has` | a compile error (`state slot name "has" is reserved: state.has(...) uses it`) and, in JavaScript, [AM2508](../reference/technical/error-codes.md#am2508) |
| a module declaring `customer: slot<number>()` where the group has `slot<string>()` | a compile error (`state slot customer is inherited with another type: use the same type, or pick another name`) |
| a module declaring a slot as a `response(...)` where an ancestor has a `slot()`, or with another phrase | [AM2509](../reference/technical/error-codes.md#am2509) |
| `state: { placed: "text" }` | [AM2502](../reference/technical/error-codes.md#am2502) |

A module may declare a slot an ancestor declared, with the same type: both name one slot, and they share its value. The compiler compares the types; the loader can only compare the kind of slot and a response's phrase, because types are gone at run time.

## What a step's world holds

| Member | Use |
| --- | --- |
| `ensure(value)` | the assertion library of `@autometa/assertions` (`.not`, every built-in matcher, `ensure.soft`, `ensure.all`, `ensure.eventually`, `resolves`, `rejects`), plus every matcher declared on the node or above, and every facet (`defineFacet`) as `ensure.<name>` and `ensure.not.<name>`. In a node declared `assertions: { mode: "soft" }` a failure is collected and the step fails at its end with all of them. See [Assertion plugins](../how-to/assertions/assertion-plugins.md) |
| `is` | the library's matcher values (`is.objectContaining`, `is.any`, `is.closeTo`, ...) and the node's matchers as values, for the expected side of `toEqual` and `toMatchObject` |
| `log(text)` | adds a line to the step's report |
| `attach(name, data, options?)` | attaches text, bytes or JSON to the step; a name ending in `.png`, `.json` and the like sets the media type, and `options` can set it (`mediaType`) and the file name (`fileName`) |
| `skip(reason)` | ends the scenario unfinished: `pending` to hooks and in events, shown with the reason in the report (pending in the standalone runtime, skipped under Vitest and Playwright, passed under Jest). See [Mode tags](./authoring.md#mode-tags) |
| `signal` | an `AbortSignal`-like that is aborted when the step ends. In a fixture's factory it belongs to the fixture's scope instead: it aborts when that scope ends, however many steps read the fixture before |
| `cleanup.add(label, fn)` | runs `fn` after the scenario, after the `After` hooks, last added first. In `BeforeFeature` and `AfterFeature` it runs after the feature's last scenario and its `AfterFeature` hooks (see [Clean up what a feature opened](#clean-up-what-a-feature-opened)); in `BeforeRule` and `AfterRule`, after the rule's last scenario and its `AfterRule` hooks. Every cleanup runs; failures are reported together. A cleanup registered by a step or a scenario hook can read the scenario's `state` and the handles of a node or a pack, as the step could |
| `feature` | the feature file: `name`, its own `tags` and its `uri` (relative to the project root, `/` between folders). Not on a `BeforeAll`, `AfterAll`, `BeforeRun` or `AfterRun` world |
| `rule` | the rule a `BeforeRule` or `AfterRule` hook runs for: `name`, and `tags` (its own and its feature's). On those two hooks' worlds only: see [Hooks for a rule](../concepts/lifecycle-and-scopes.md#hooks-for-a-rule) |
| `scenario`, `step` | the scenario's `name` and `tags`, and `example` (`{ index, values }`) when it is a row of an outline; the step's `text`, its `keyword` as written in the feature file (`"And"`, `"*"`), its `type` (what it is: an `And` after a `Given` is `"context"`) and its `line`. `AfterStep` also tells `step.status` and `step.error`, `After` tells `scenario.status` and `scenario.error`: see [Where a world is, and how things went](../reference/api/suite-tree-api.md#where-a-world-is-and-how-things-went) |
| `table`, `docString` | the step's data table and doc string, as its options declare them (`{ table: tableOf(...), docString: docStringOf() }`): typed rows and an object with `content` and `contentType`. A step that declares neither has neither; see [Tables and doc strings](#tables-and-doc-strings) |
| `state` | the node's [state slots](#sharing-state-between-steps), with property syntax, and `state.has(name)`. Not in `BeforeFeature`, `AfterFeature`, `BeforeRule` and `AfterRule` |

### Know where you are, and how it went

The world says which feature, which row of an outline and which step it is running, and two hooks are told how things ended. All of it is read-only.

```ts title="src/suite.ts"
export const { Before, After, AfterStep } = root;

// Take a screenshot when a step fails, named for the step.
AfterStep(async ({ step, attach, app }) => {
  if (step.status === "failed") {
    attach(`${step.keyword} ${step.text} (line ${step.line}).png`, await app.browser.screenshot());
  }
});

// Say how a scenario ended, and which row of an outline it was.
After(({ scenario, feature, log }) => {
  const row = scenario.example ? ` (row ${scenario.example.index}: ${JSON.stringify(scenario.example.values)})` : "";
  log(`${feature.uri} :: ${scenario.name}${row} ended ${scenario.status}`);
  if (scenario.status === "failed") {
    log(String(scenario.error));
  }
});
```

`status` is `'passed'`, `'failed'`, `'pending'` (a step called `skip`) or `'skipped'`. On `scenario` it can also be `'inconclusive'`, `'judge-error'` or `'budget-exceeded'` (a step called `endScenario`: see [Statuses and outcomes](../reference/technical/statuses.md)). The list can grow: compare with `'passed'` (`status !== "passed"`), do not list every value. `AfterStep` runs after a failed step too, so it can look at what went wrong. `error` is the value that was thrown, as it was thrown, and it is not redacted: the text you `log` or `attach` from it is. `status` is only on `step` in `AfterStep` and on `scenario` in `After`. A step that never starts, because an earlier one failed, has no hook run for it.

A feature fixture can use `feature` too, for one folder per feature file:

```ts title="src/suite.ts"
fixtures: () => ({
  artifacts: fixture(({ feature }) => `artifacts/${feature.uri.replace(/\.feature$/u, "")}`, { scope: "feature" }),
}),
```

### Clean up what a feature opened

A resource that every scenario of a feature file shares is opened in `BeforeFeature` and closed with a cleanup registered next to it, so the two stay together:

```ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const root = defineSuite({});
export const { BeforeFeature, AfterFeature } = root;

BeforeFeature(async ({ cleanup, log }) => {
  const kitchen = await mkdtemp(join(tmpdir(), "kitchen-"));
  cleanup.add("clear the kitchen", () => rm(kitchen, { recursive: true }));
  log(`prepared ${kitchen}`);
});

AfterFeature(() => {
  // Runs before the cleanup above: the kitchen is still there.
});
```

The cleanup runs once, after the feature's last scenario and every `AfterFeature` hook. As with a scenario's, cleanups run last added first, all of them run, and the ones that failed are reported together (as a failure of the feature's `AfterFeature` hooks). A cleanup that a scenario adds (`cleanup.add` in a step or in `Before`) belongs to that scenario and runs after it.

The same goes for a `Rule:`: a cleanup added in `BeforeRule` or `AfterRule` runs once, after the rule's last scenario and every `AfterRule` hook, before the next rule's `BeforeRule`. See [Hooks for a rule](../concepts/lifecycle-and-scopes.md#hooks-for-a-rule).

`current()` is on each node: a helper that is called from a step, and was not handed the world, reads it with `root.current()`. Called outside a step it throws. A fixture's factory is not a step: it is handed its own world, and `current()` called while a factory runs throws as well ([AM2502](../reference/technical/error-codes.md#am2502)). A node's `current()` answers its own steps and hooks and those of the nodes below it, and `root.current()` answers every step. A call made after the step ended (a promise nobody awaited, a timer) throws too.

## Tables and doc strings

A step reads the table and the doc string it declares. The options go before the handler, and `tableOf` and `docStringOf` come from the node, so a table's columns can name the node's [parameter types](#1-the-root):

```gherkin
Given these orders are waiting
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |

When the customer leaves this note
  """json
  { "for": "Maya", "text": "extra hot" }
  """
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({ /* parameter types, fixtures, ... */ });
export const { Given, When, Then, tableOf, docStringOf } = root;

Given(
  "these orders are waiting",
  { table: tableOf({ drink: "string", size: "word", shots: "int" }) },
  ({ table, app }) => {
    // table.hashes(): { drink: string; size: string; shots: number }[]
    for (const order of table.hashes()) app.orders.place(order);
  }
);

When(
  "the customer leaves this note",
  { docString: docStringOf.json(NoteSchema) },
  ({ docString, state, log }) => {
    // The JSON was parsed and checked before the handler ran.
    state.note = docString.value;        // { for: string; text: string }
    log(docString.contentType);          // "json"
  }
);
```

- `tableOf()` with no columns gives a table of strings, as the feature file has them. `tableOf({ ... })` converts each cell with the parameter type its column names, and fails the step with an error that names the cell when one does not fit. Add `.optional()` to either declaration for a step that runs with or without one: the member is then `undefined` when the feature gives none.
- `{ transpose: true }` reads a vertical table, the keys in its first column, as if rows and columns were swapped.
- A table type (`defineTableType`) or a doc-string type (`defineDocStringType`), both from `@autometa/autometa/gherkin`, is registered where a node is declared, `tableTypes: [orderLine]`, and a step of that node or one below it names it: `{ table: orderLine }` gives `table.value`, the converted value.
- **Undeclared means none.** A step that declares no table has no table: `table` on its world is a message type, so `table.hashes()` is a compile error that says what to add, and a feature that gives the step a table fails it when it starts ([AM2302](../reference/technical/error-codes.md#am2302)), or a doc string ([AM2309](../reference/technical/error-codes.md#am2309)); `autometa verify` reports the same mismatch before a run, at the feature's line. A table or doc string a step declares and the feature does not give is [AM2301](../reference/technical/error-codes.md#am2301) or [AM2309](../reference/technical/error-codes.md#am2309) unless it is `.optional()`.

The [data tables reference](../reference/api/data-tables.md) has the accessors and the typed tables, and the [API reference](../reference/api/suite-tree-api.md#a-steps-table-and-doc-string) the options.

## Fixtures

A fixture is something a step needs and a scenario should not have to build: a client, a database, a clock. A node declares fixtures with a `fixtures` method, and the steps and hooks below it read them from `app`. A fixture is built when a step first reads it, and undone when its scope ends. The code on this page is from [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), which runs it on the standalone runtime, Vitest, Jest and Playwright.

### A plain fixture

A factory is a function that returns the value. Written bare, it is built once per scenario.

```ts title="src/groups/api/tabs/node.ts"
export const tabs = api.module("tabs", {
  fixtures() {
    return {
      tab: ({ scenario, cleanup }) => {
        cleanup.add("close the tab", () => { sightings.closedTabs.push(scenario.name); });
        return { name: scenario.name };
      },
    };
  },
});
```

```ts title="src/groups/api/tabs/tabs.steps.ts"
Given("a tab is open", ({ app, ensure }) => {
  ensure(app.tab.name.length > 0).toBe(true);   // built here, on the first read
});
```

`fixtures` is a method (an object is [AM2502](../reference/technical/error-codes.md#am2502)). The factory receives a world like a step's (`scenario`, `log`, `cleanup`, `ensure`), and the fixtures it can read. Every read of `app.tab` in one scenario returns the same value, and the next scenario gets a new one.

### Scopes

`fixture(factory, { scope })` names how long the value lives.

| Scope | One per | Torn down |
| --- | --- | --- |
| `"scenario"` (the default) | scenario | after the scenario's `After` hooks |
| `"feature"` | feature file | after the feature's `AfterFeature` hooks |
| `"worker"` | worker (see [the hosts](#which-scope-on-which-host)) | when the host ends the worker |
| `"run"` | run: everything one command runs | when the host ends the run. Only where one process is the whole run: the standalone runtime. On Vitest, Jest and Playwright a run-scoped fixture stops the feature from loading ([AM2534](../reference/technical/error-codes.md#am2534)), so write `"worker"` there |

On the standalone runtime a run-scoped fixture is the usual home for a service a run needs, such as a database or a stand-in API. [Start the services a run needs](../how-to/running/services-for-a-run.md) builds one that starts the services, waits for them, stops them on teardown, and takes their URLs from env.

```ts title="src/suite.ts"
export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // Opening a database is slow, so each worker opens one and every scenario of the worker shares it.
      db: fixture(
        ({ cleanup }) => {
          const database = openDatabase();
          cleanup.add("close the database", () => { database.closed = true; });
          return database;
        },
        { scope: "worker" }
      ),
    };
  },
});
```

```ts title="src/groups/api/tabs/tabs.steps.ts"
When("{string} uses the database", (tab: string, { app }) => {
  sightings.used.set(tab, app.db.id);
});

Then("{string} used the same database as {string}", (later: string, earlier: string, { ensure }) => {
  ensure(sightings.used.get(later)).toBe(sightings.used.get(earlier));
});
```

```gherkin title="src/groups/api/tabs/tabs.feature"
Scenario: The evening tab gets the database the morning tab used
  Given a tab is open
  When "evening" uses the database
  Then "evening" used the same database as "morning"
```

A fixture reads only fixtures of its own scope or a wider one: a worker fixture cannot read a scenario fixture, because there is no scenario when it is built. The compiler says so where it can see it, and [AM2513](../reference/technical/error-codes.md#am2513) says so when the fixture is read:

```ts
fixtures({ layers, fixture }) {
  return layers(
    { till: () => new Till() },                                          // one per scenario
    { report: fixture(({ app }) => app.till, { scope: "worker" }) },     // does not compile: a worker fixture cannot read a scenario one
  );
}
```

A helper cannot step around this: `current()` is refused while a factory runs, so a factory that calls a helper passes it the world it was handed.

### Override a fixture for one group

`override(factory)` replaces an inherited fixture for a node and everything below it. It keeps the inherited scope, and it reads the inherited value under its own name, so an override can wrap what it replaces.

```ts title="src/groups/api/bills/node.ts"
export const bills = api.module("bills", {
  fixtures({ layers, override }) {
    return layers(
      { http: override(({ http }) => http.with("/bills")) },
      { billsClient: ({ http }) => new BillsClient(http) }
    );
  },
});
```

```ts title="src/groups/api/bills/bills.steps.ts"
Then("the bills client asks for {string}", (url: string, { app, ensure }) => {
  ensure(app.billsClient.totalUrl()).toBe(url);   // "https://cafe.example/bills/total"
});
```

The `orders` module next door still sees the root's `http` (`https://cafe.example/total`): an override reaches only its own node and below.

Declaring a fixture an ancestor already has, without `override(...)`, would shadow it silently, so it is a compile error, and the message is on the `fixtures` key:

```ts title="src/groups/api/bills/node.ts"
export const bills = api.module("bills", {
  fixtures({ fixture }) {
    return { http: fixture(() => new BillsHttp()) };   // does not compile
  },
});
```

```text
src/groups/api/bills/node.ts:3:3 - error TS2769: No overload matches this call.
  Overload 1 of 2, '(name: "bills", def: NodeDef<...>): ModuleNode<...>', gave the following error.
    Type '(this: void, { fixture }: FixtureKit<...>) => { http: FixtureDef<...> }' is not assignable to type '((this: void, kit: FixtureKit<...>) => ...) & "fixture http is inherited: replace it with override(...), returning a va...'.
      Type '(this: void, { fixture }: FixtureKit<...>) => { http: FixtureDef<...> }' is not assignable to type '"fixture http is inherited: replace it with override(...), returning a value assignable to the inherited one"'.
  Overload 2 of 2, ...
```

The last line of each overload's error is the advice, and the squiggle is on `fixtures`. The same last line names a fixture that is overridden with a value of another type, an `override(...)` of a name nothing inherits, and a name the world already uses. TypeScript heads the error "No overload matches this call" because a node can be written with or without an `env`, and repeats it for each form; the sentence is the last line of each.

`override(factory, { scope })` may **widen** the scope (a scenario fixture replaced by a worker one) and never narrows it: a fixture that other fixtures read as a worker value cannot turn into a per-scenario one. Narrowing is a compile error, and [AM2512](../reference/technical/error-codes.md#am2512) when it is not type-checked.

### Layers: a fixture built from another

A fixture reads what is declared **above** it: the fixtures its node inherits, and the layers of the node before its own. `layers({...}, {...})` takes up to four objects, in order. In the example, the second layer reads the overridden `http` of the first.

Two things follow, and each has a message:

- A fixture that reads a name its own layer overrides would get the inherited value, not the override beside it. That is [AM2518](../reference/technical/error-codes.md#am2518) on its first read, and a plan warning ([AM2519](../reference/technical/error-codes.md#am2519)) where the factory's text names it. Move the fixture to a later layer, as above.
- A fixture that reads a fixture of its own layer, or a later one, does not compile, and the message names the layer: *this is layer 1 of the node, and it reads only the fixtures its node inherits: a fixture declared in this layer or a later one cannot be read here*.

Because a fixture can only read what is above it, a cycle cannot be written.

### A package fixture

`packageFixture(factory, { scope })` puts a fixture at the top of the world next to `app`, the place a package (the [HTTP client](#http), say) puts its own, so a package's fixtures do not collide with your own. A step reads it as `({ http }) => ...`, not `app.http`.

```ts title="src/suite.ts"
fixtures({ packageFixture }) {
  return { http: packageFixture(() => makeHttp("https://cafe.example")) };
}
```

```ts title="src/groups/api/orders/orders.steps.ts"
Then("the orders service is called at {string}", (url: string, { http, ensure }) => {
  ensure(http.get("/total").body.url).toBe(url);
});
```

### Tearing down

A factory registers what to undo with `cleanup.add(label, fn)`, on the world it is given. The teardown runs when the fixture's scope ends, **last created first**, so a fixture is undone before the ones it read. Every teardown runs; failures are reported together. A step's own `cleanup.add` and a scenario fixture's teardown run in one order, last added first.

A teardown can use the fixtures it was built with. While a scope unwinds, the fixtures of that scope that are ready can still be read, so a cleanup can use the client it cleans up with:

```ts
repo: ({ app, cleanup }) => {
  const db = app.db;                                   // read here, so it is ready when the cleanup runs
  cleanup.add("empty the repo", () => app.db.truncate("repo"));   // runs before db itself is closed
  return new Repo(db);
},
```

```ts
Given("an order is rung up", ({ app, cleanup }) => {
  const order = app.till.ring("latte");
  cleanup.add("void the order", () => app.till.void(order));      // app.till is still there after the scenario
});
```

A teardown cannot create a fixture that nobody read in that scope ([AM2516](../reference/technical/error-codes.md#am2516)), and a `cleanup.add` made once the scope has ended, from a timer or a promise nobody awaited, is refused with the same code: it could never run, and a cleanup is not dropped silently.

A factory's `signal` aborts when its scope starts to end, so a factory that opens something slow can pass it on (`connect(url, { signal })`). A fixture that is still being created when its scope ends is waited for two seconds. After that it is abandoned: the other teardowns run, the scope reports [AM2515](../reference/technical/error-codes.md#am2515) naming the fixture, and what the factory opened is closed if it ever finishes.

A fixture's name is a plain identifier: `orderService`, not `'order-service'` ([AM2511](../reference/technical/error-codes.md#am2511)). A step finds its fixtures by the names in its text, as the next sections explain.

### Asynchronous fixtures

A factory may be `async`, and a step still reads the fixture as `app.db`, without `await`: the step waits for the fixtures its own text reads before it starts. Code that is not the step's own text is not waited for. A helper in another file, a page object or a handler passed through a wrapper awaits the fixture instead. The cafe example's [helper](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/stub-address.ts) awaits its stub this way, for a step whose text names neither `stub` nor `http` ([feature](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/helper-fixture.feature)):

```ts title="src/groups/api/stub-address.ts"
import { api } from "./node";

export const stubAddress = async (): Promise<string> => (await api.current().ready("stub")).url;
```

```ts title="src/groups/api/api.steps.ts"
Then("the stand-in cafe has an address", async ({ ensure }) => {
  ensure(await stubAddress()).toMatch(/^[a-z]+:\/\/127\.0\.0\.1:\d+$/);
});
```

`ready(name)` creates the fixture if nothing has, waits for it, and resolves with what `app.db` reads. It takes the name of any fixture the world sees, yours or a package's (`ready("http")`), whether its factory is asynchronous or not, and it follows the same scope and layer rules as the plain read. A fixture cannot be called `ready` ([AM2511](../reference/technical/error-codes.md#am2511)).

### How a step finds its fixtures, and where that goes wrong

A step is not parsed. Autometa reads the text of its function (`Function.prototype.toString`), takes every word in it, and prepares the fixtures that have such a name before the step starts. That is cheap and needs no annotation, and it has known limits, all of them about a word that is not a read.

What you can rely on:

1. A fixture the function's own text reads as a property (`app.db`, `world.http`) or as a destructured key (`({ app: { db } })`, `({ http })`) is ready when a step, a hook, a table or doc-string converter or a factory starts.
2. `await ready("db")` works anywhere the world is.
3. A fixture is created once in its scope, and once it is ready every read in that scope returns it.

What you cannot rely on:

- A fixture whose name is in the text any other way (a string, a comment, another variable or property) may be created early. Whether it is depends on the compiler (esbuild, which Vitest and the standalone runtime use, drops comments; tsc and Babel, which Jest's usual transformers and Playwright use, keep them) and may change in a minor release.
- A plain read through a helper works only if something else made the fixture ready first, so it can pass in a full run and fail when the scenario runs alone.

| What you write | What happens |
| --- | --- |
| `const label = "the page title"` where `page` is a fixture | `page` may be created early, though the step never reads it. A fixture that fails to build is not reported here, so the cost shows up as slow or flaky set-up with nothing to blame. The same goes for a template string, a local variable or a property called `page` (`order.page`) |
| `const name = "pa" + "ge"; app[name]` | the word is never spelled in the step, so the fixture is not prepared: if its factory is `async` the read is [AM2517](../reference/technical/error-codes.md#am2517), and a synchronous fixture is created when it is read **unless its own factory reads an asynchronous one, in which case the read is AM2517 as well** |
| `helper(app)` where `helper` reads `app.db` in another file | the same: `db` is not named here. Pass the value (`helper(app.db)`), or let the helper `await ready("db")` |
| a handler wrapped by `.bind(...)` or a native function, a handler passed through your own wrapper (`retry(handler)`), or a compiler that moves an `async` body out of the function (Babel's or SWC's async-to-generator, for targets below ES2017) | its text is `[native code]` or a stub, so nothing is prepared. Write the handler as a function, or `await world.ready(name)` in the handler |
| the plan-time warning [AM2519](../reference/technical/error-codes.md#am2519) | it reads the text of a factory the same way, so a word in a string can warn about a fixture the factory never reads |

The rule of thumb: a fixture a step reads should be written in the step as `app.name`, or destructured from `app` (`({ app: { till } }) => ...`). When a word that is not a read makes a fixture build early, rename the variable. Anything that is not the step's own text uses `ready`.

An AM2517 is not kept as the fixture's failure. The read that failed started the fixture, so a later step that names it waits for it and gets the value.

### Hooks per worker and per run

`BeforeAll` and `AfterAll` run once per worker, and `BeforeRun` and `AfterRun` once per run: everything one command runs, which only the standalone runtime can do something once for. A worker is the widest thing the host keeps for a test's own state in one process: one test file on Vitest and Jest, the worker process on Playwright, the whole run on the standalone runtime (see [Which scope on which host](#which-scope-on-which-host)). They see the worker's and the run's fixtures, and only those: a scenario fixture is [AM2513](../reference/technical/error-codes.md#am2513), and `state` is [AM2510](../reference/technical/error-codes.md#am2510), because no scenario is running. For the same reason their world has no `scenario`, `step`, `attach` or `skip`.

```ts title="src/suite.ts"
BeforeAll(({ app }) => { /* app.db is open */ });
AfterAll(({ app }) => { /* app.db closes right after this */ });
```

The after hooks end in the reverse of their set-up: a hook of a group (or module) before the hook of the node above it, and, between two hooks of one node, the one declared last first. Every `AfterAll` ends before the worker's fixtures close, and every `AfterRun` before the run's. The order does not depend on which feature finishes first.

```ts title="src/suite.ts and src/groups/shop/node.ts"
root.BeforeAll(() => console.log("root before"));
shop.BeforeAll(() => console.log("shop before"));
shop.AfterAll(() => console.log("shop after"));
root.AfterAll(() => console.log("root after"));
// root before, shop before, (the scenarios), shop after, root after
```

An explicit `order` is respected the same way, mirrored: `AfterAll({ order: 2 }, ...)` ends before a hook with a lower `order`, and before a hook that has none.

#### When one of them throws

A hook that fails does not pass quietly. In `autometa run --standalone`, the run exits with code 1 whichever hook threw.

A `BeforeRun`, `BeforeAll`, `BeforeFeature` or `BeforeRule` hook that throws fails every scenario that needs it (a `BeforeRule`'s are the scenarios of its rule), with the hook's error, and none of their steps run. The scenarios show as failed:

```text
$ pnpm exec autometa run --standalone
Feature: The safe
  ✗ Scenario: Open the safe (0.98 ms)
    ○ Given the till is open
    Error: BeforeAll failed: the till would not start

    steps/suite.ts:11:11
       9 | const failIf = (name: string): void => {
      10 |   if (process.env.PLAYBOOK_FAIL === name) {
    > 11 |     throw new Error(`${name} failed: the till would not start`);
         |           ^
      12 |   }
    6 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Feature: The till
  ✗ Scenario: Open the till (0.16 ms)
    ○ Given the till is open
    Error: BeforeAll failed: the till would not start
    ...
  ✗ Scenario: Ring up a sale (0.27 ms)
    ○ Given the till is open
    Error: BeforeAll failed: the till would not start
    ...
Environment: default | Total: 3 | Failed: 3 | Duration: 9 ms
$ echo $?
1
```

An `AfterAll`, `AfterRun`, `AfterFeature` or `AfterRule` hook that throws, or a worker fixture whose teardown throws, comes after the scenarios, so their results stay as they were. The summary names the hook, where it was declared and what it threw, and the exit code is still 1:

```text
$ pnpm exec autometa run --standalone
Feature: The safe
  ✓ Scenario: Open the safe (3 ms)
Feature: The till
  ✓ Scenario: Open the till (0.87 ms)
  ✓ Scenario: Ring up a sale (0.37 ms)
Environment: default | Total: 3 | Passed: 3 | Duration: 11 ms
✗ AfterAll (steps/suite.ts:30) failed: AfterAll failed: the till would not start
$ echo $?
1
```

A teardown that has no hook of its own prints a line of the form `✗ A teardown failed: cleanup "fixture "drawer"" failed: ...` instead. The [reference](../reference/api/suite-tree-api.md#when-a-feature-or-process-hook-fails) lists each hook and what it fails, and [`examples/cli-tags-dry-run`](https://github.com/Bendat/autometa/tree/main/examples/cli-tags-dry-run) runs all three cases as a playbook (`integration/process-hook-failures.test.ts`).

### Which scope on which host

A **run** is everything one command runs: every feature file it selected, in however many processes. `run` scope, `BeforeRun` and `AfterRun` mean once for that, on every host, with no exception. A host honours it only when it can do something once for the whole run.

| Host | The run | The worker (`worker` fixtures, `BeforeAll`, `AfterAll`) |
| --- | --- | --- |
| Standalone runtime (`autometa run --standalone`) | `run` fixtures and `BeforeRun` / `AfterRun` happen once for the whole run, [with workers too](../how-to/running/share-set-up-data.md) | the one process, so the same once; with `--workers`, each worker process |
| Vitest, Jest | no process is the whole run: a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches does not load ([AM2534](../reference/technical/error-codes.md#am2534)) | one test file, which is one feature file, in every setting (`isolate: false`, `--runInBand` too) |
| Playwright | the same: refused, AM2534 | the worker process, for as long as Playwright keeps it: every feature of every spec file it runs, until its last test or until a failed test makes Playwright start another worker |

The reference has [the table with the reasons](../reference/api/suite-tree-api.md#scopes-on-each-host).

Vitest, Jest and Playwright run each test file apart from the others, often in several processes, so "once per run" would really have been once per file, under a name that says otherwise. A feature fails when it is loaded, before any scenario, and the error lists every declaration of the run that reaches it, so a suite that declares the run is told so on its first run, not by a service that started three times:

```text
AM2534: The feature "src/features/one.feature" runs on Vitest, where no process is the whole run, and it is reached by 3 declarations of the run:
  - the run-scoped fixture "seed" of "root"
  - BeforeRun of "root" (src/suite.ts:27)
  - AfterRun of "root" (src/suite.ts:28)
A run is everything one command runs, and on Vitest no one process is sure to run all of it, so nothing here would happen once per run. Use the worker ({ scope: "worker" }, BeforeAll, AfterAll): it is what Vitest keeps, for one test file. For something that must happen once for every file (start a service, seed a database), use Vitest's own global setup and hand what it made to the suite through env.
```

Nothing is lost by the rename. On those hosts the worker is the widest thing the host keeps, so a suite that runs on several hosts writes `worker`: on the standalone runtime that is once, on Vitest and Jest once per test file, and on Playwright once per worker process.

```ts title="src/suite.ts"
export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // Not { scope: "run" }: Vitest, Jest and Playwright refuse it (AM2534).
      seed: fixture(() => loadSeedData(), { scope: "worker" }),
    };
  },
});

BeforeAll(({ app }) => { /* was BeforeRun */ });
AfterAll(({ app }) => { /* was AfterRun */ });
```

**What a suite can count on.** A `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host. A fixture that must be new for each feature file is `{ scope: "feature" }`, with `BeforeFeature` / `AfterFeature`: on every host that is one build per feature file.

On Playwright, with a worker fixture `pool` and two feature files (`one.feature`, `two.feature`) that read it, one worker runs both and builds `pool` once. This is a trace of `BeforeAll`, `AfterAll`, the fixture and the features' hooks (a line is written by each), for one spec file that imports both features:

```text
BeforeAll
BeforeFeature one
worker-fixture-built#1
step one/first pool=1
step one/second pool=1
AfterFeature one
BeforeFeature two
step two/first pool=1
step two/second pool=1
AfterFeature two
AfterAll
worker-fixture-ended
```

The same trace comes from two spec files (`one.spec.ts` importing one feature, `two.spec.ts` the other) run by one worker. With two workers each builds its own, once. When a scenario fails, Playwright ends that worker (`AfterAll` and `worker-fixture-ended` run then) and starts another for the tests that are left, which builds its own `pool`. A plain Playwright `test` in a spec file that also imports a feature runs in a worker of its own (measured on Playwright 1.57), so it never sees the suite's worker. A failing `AfterAll` on Playwright is an error outside any test: Playwright prints it with its stack and "1 error was not a part of any test", every scenario still shows as passed, and the exit code is 1.

Something that must happen once for every file, such as starting a service or seeding a database, is the host's own global setup: Vitest's `globalSetup`, Jest's `globalSetup` and `globalTeardown`, Playwright's `globalSetup`. It runs once in the host's main process, before any worker, and the values it puts in `process.env` reach every worker. [Start the services a run needs](../how-to/running/services-for-a-run.md) shows the standalone runtime's way.

A program that calls `featureEntry` for every feature itself is its own run; see [Running without the CLI](../concepts/for-tool-authors/running-without-the-cli.md).

## Environment

A node says which environment variables it reads, and a step gets them parsed and typed as `env` on its world. Nothing reads `process.env` by hand.

### Declare the variables

`defineEnv` takes the variables of the root. Each comes from a builder of `e`, and is **required until you say otherwise**:

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e } from "@autometa/autometa";

const cafeEnv = defineEnv({
  CAFE_URL: e.url().default("https://cafe.example"),   // a string, with a default
  CAFE_SEATS: e.int().default(12),                      // a number
  CAFE_TOKEN: e.string().secret(),                      // required, and redacted wherever Autometa prints
  CAFE_OWNER: e.string().optional(),                    // string | undefined
});

export const root = defineSuite({ env: cafeEnv });
export const { Given } = root;

Given("the cafe seats {int}", (seats: number, { env, ensure }) => {
  ensure(env.CAFE_SEATS).toBe(seats);                   // env.CAFE_SEATS is a number
});
```

| Builder | Reads | Type |
| --- | --- | --- |
| `e.string()` | any text | `string` |
| `e.url()` | a URL with a scheme and `//` | `string` |
| `e.int()`, `e.number()`, `e.port()` | a whole number, a number, a port from 1 to 65535 | `number` |
| `e.bool()` | `true`, `false`, `1`, `0`, `yes`, `no`, `on`, `off` | `boolean` |
| `e.enum(["a", "b"] as const)` | one of a list | `"a" \| "b"` |
| `e.duration()` | `500ms`, `30s`, `2m`, `1h`, `1d` | milliseconds, as a `number` |
| `e.list(e.int())` | `1,2,3` (`{ sep: ";" }` for another separator) | `number[]` |
| `e.json(schema?)`, `e.from(schema)` | JSON text, or any text through a [Standard Schema](https://standardschema.dev) (zod, valibot, ArkType) | what the schema outputs |

Each builder takes `.default(value)`, `.optional()`, `.secret()` and `.narrow(guard)`. A default may be a value or the text a file would hold (`e.duration().default("30s")`). A default is checked when the schema is declared, against the builder and the `.narrow(guard)`: a default the key would refuse is [AM2521](../reference/technical/error-codes.md#am2521), naming the node and the key, not a failure on the first run. A value is deeply frozen, and a default that is an object is copied for each node, so one scenario cannot change what another reads. The types say so: a list is a `readonly` array and a `e.json(...)` value has `readonly` fields all the way down, so `env.TAGS.push("x")` is a compile error rather than a `TypeError` at run time. Copy first (`[...env.TAGS, "x"]`) to change one. The model of your project records the **names and flags** of these keys (required, secret, has a default), and never a value or a default.

The item of a list takes `.narrow(guard)` too, and each item is checked against it: a value with one item that fails is not accepted, and the problem names the item by its index.

```ts title="src/suite.ts"
const mode = e.string().narrow((value): value is "safe" | "fast" => value === "safe" || value === "fast");
env: defineEnv({ MODES: e.list(mode) }),   // MODES=safe,fast gives readonly ("safe" | "fast")[]
// MODES=safe,unsafe: MODES: expected every item to satisfy its narrowing check, but the item at index 1 does not, got "safe,unsafe" (from .env)
```

An empty value counts as not set (decision D-87): `CAFE_URL=` in a file, or a value of only spaces, asks for the default, or reports the key as missing.

### Where the values come from

Autometa reads these layers, and a later one wins:

| Layer | Notes |
| --- | --- |
| `.env` | at the project root, committed with harmless values |
| `.env.<profile>` | only when you run a profile (`-e staging` reads `.env.staging`) |
| `.env.local` | yours alone: git-ignore it. Skipped when `CI` is `true` or `1` |
| `.env.<profile>.local` | likewise |
| the process environment | `CAFE_URL=... pnpm exec autometa run` |

```bash title=".env"
CAFE_URL=https://cafe.example
CAFE_SEATS=12
```

```bash title=".env.staging"
CAFE_URL=https://staging.cafe.example
```

```bash
pnpm exec autometa run --standalone                # CAFE_URL is https://cafe.example
pnpm exec autometa run --standalone -e staging     # CAFE_URL is https://staging.cafe.example
CAFE_SEATS=4 pnpm exec autometa run --standalone   # CAFE_SEATS is 4, whatever the files say
```

A profile is the one the config already has under `environments`; `-e staging` (or `AUTOMETA_ENVIRONMENT=staging`) picks it for the runner too, so a host started by `autometa run` reads the same files. A file may use `export KEY=value`, quotes, `#` comments, a quoted value over several lines, and `${OTHER}` or `${OTHER:-fallback}` to refer to another key. `${OTHER}` takes the process environment first (it wins over every file, so it wins here too), then an earlier line of the same file, then an earlier file. A file may be UTF-8 or UTF-16, with or without a byte-order mark. A quote that is never closed is [AM2524](../reference/technical/error-codes.md#am2524) with the file and the line, rather than a value that swallows the rest of the file. On Windows the process environment is matched without regard to case, as the system does, so `cafe_url` in the shell sets `CAFE_URL`.

The files are read once per process, the first time a node's `env` is needed. A key that is missing or does not parse stops the scenario with [AM2524](../reference/technical/error-codes.md#am2524), one message for every key of the node at once, with where each value came from. A note under it says when something changed what was read, such as a `.env.local` that was skipped because `CI` is set. A profile name that cannot be part of a file name (it holds a path separator, say) reads no file for the profile and prints a warning once.

### Refine a key in a group

A group or a module can see its parent's keys and refine them. It receives a `parent` handle, and every key it names that the parent has must come from that handle: you can make a key required, give it a default, narrow its type or make it secret, but you cannot widen it or turn a secret back into plain text.

```ts title="src/groups/loyalty/node.ts"
import { e } from "@autometa/autometa";
import { root } from "../../suite";

// The root leaves CAFE_LOYALTY_KEY optional. In this group it is required, so `env.CAFE_LOYALTY_KEY` is a `string`.
export const loyalty = root.group("loyalty", {
  env: (parent) => ({
    CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required(),
    CAFE_TIER: e.enum(["silver", "gold"] as const).default("silver"),   // a new key of this group
  }),
});
```

`.required()` also drops a default the parent gave (decision D-86): a key made required in a group is missing, and reported, wherever the profile does not set it, even if the root had a fallback. Writing `CAFE_LOYALTY_KEY: e.string()` here is [AM2521](../reference/technical/error-codes.md#am2521): the key is inherited, so a new variable cannot replace it. To share a declaration between files, `defineEnv({...}).extend((parent) => ({...}))` makes a schema from another, and `EnvOf<typeof schema>` is the type of its values.

A group's `env` is a function of the parent's keys, or a schema built from the parent's with `parentEnv.extend(...)`. A `defineEnv({...})` of its own is neither: it would drop every inherited key. Loading it is [AM2521](../reference/technical/error-codes.md#am2521) (`env on "loyalty" was not extended from its parent's schema`), and the compiler says the same before you run anything:

```ts title="src/groups/loyalty/node.ts"
import { defineEnv, e } from "@autometa/autometa";

export const loyalty = root.group("loyalty", {
  env: defineEnv({ CAFE_TIER: e.string().optional() }),   // does not compile
});
```

```text
src/groups/loyalty/node.ts:4:3 - error TS2769: No overload matches this call.
  Overload 1 of 2, ...
    Type 'EnvSchema<{ CAFE_TIER: ... }, unknown>' is not assignable to type 'EnvSchema<{ CAFE_TIER: ... } & EnvShape, "AM2521: this env is not built from its parent: write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend((parent) => ({ ... }))" | { ... }>'.
      Type 'unknown' is not assignable to type '"AM2521: this env is not built from its parent: write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend((parent) => ({ ... }))" | { ... }'.
```

Write `env: () => ({ CAFE_TIER: e.string().optional() })` for a new key, or `parentEnv.extend((parent) => ({ ... }))` for a schema shared between files.

### Skip a scenario that cannot run: `requires`

`requires` says which keys a node needs the profile to set. A scenario of a node that does not meet them, or of a node below it, does not run: it is left **pending** and reports why, instead of failing in the middle (Vitest, Jest and Playwright show it as a skipped test):

```ts title="src/groups/loyalty/gold/node.ts"
export const gold = loyalty.module("gold", {
  env: (parent) => ({ CAFE_GOLD_CARD: parent.CAFE_GOLD_CARD.required() }),
  requires: ["CAFE_GOLD_CARD"],     // a list of keys of this node's env
});
```

```text
Scenario pending: "loyalty/gold" requires env CAFE_GOLD_CARD, which the profile "default" does not set
```

Run on the standalone runtime (`pnpm exec autometa run --standalone`), the scenario shows under its own feature, pending, with that reason after its name, and the summary line counts it apart from the passed ones (the [cafe example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe) ends this way):

```text
Feature: Gold members
  ◌ Scenario: A gold card is read (pending: "loyalty/gold" requires env CAFE_GOLD_CARD, which the profile "default" does not set)
    ○ Given the gold card is "gold-0001"
...
Environment: default | Total: 100 | Passed: 97 | Pending: 3 | Duration: 375 ms
```

`skip(reason)` in a step ends the scenario the same way, with your reason.

`requires` is checked before the node's `env` is validated, so a key that is both required and listed leaves the scenario pending rather than failing it. A key that is not part of the node's env is [AM2522](../reference/technical/error-codes.md#am2522).

The process hooks follow the same rule. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` declared on a node whose `requires` are not met do not run, and a hook of an ancestor that is not gated still does.

A requirement can also be named in the config, to share it between nodes and to say it once per profile:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    env: {
      requirements: {
        payments: { allOf: ["CAFE_TOKEN", "CAFE_URL"] },
        anyGateway: { anyOf: ["STRIPE_KEY", "ADYEN_KEY"] },     // either is enough
        loyalty: "CAFE_LOYALTY_KEY",                            // one key
      },
    },
  },
  environments: {
    ci: { env: { onMissing: "fail" } },     // in CI an unmet requirement fails instead of skipping
  },
});
```

```ts title="src/groups/payments/node.ts"
export const payments = root.group("payments", { requires: "payments" });   // a name from the config
```

A name the config does not define is [AM2523](../reference/technical/error-codes.md#am2523), reported when the project is loaded. A set is written once and used by nodes with different env, so a set that lists a key the node (or an ancestor) does not declare, at any depth of a nested `allOf` or `anyOf`, gets the warning [AM2526](../reference/technical/error-codes.md#am2526): the key is still looked up in the files and the process, which is rarely what a misspelled name means. With `onMissing: "fail"` an unmet requirement fails the scenario with [AM2525](../reference/technical/error-codes.md#am2525). The default is `"skip"`.

:::note How a gated scenario shows on each host
The standalone runtime reports it as **pending**, with the reason: it prints it with `◌` and counts it under `Pending`, not `Passed`, and a run with only passed and pending scenarios exits `0`. Vitest and Playwright show it as a skipped test. **Jest has no way to skip a test that is already running, so it shows the scenario as passed.** The scenario's events, and a report built from them, say it is pending. To keep it out of a Jest summary, leave the gated node out of that run with a tag filter.
:::

### Check a profile before you run

A scenario that cannot run for want of a key is left pending or fails when its feature starts, which can be after a service has started. `autometa env check` asks the same question first. It reads the `.env` files and the process environment for the profile, and says, for each node a selected scenario runs on, whether the run would run it, leave it pending or fail it. It starts nothing and prints no value.

```bash
autometa env check -g loyalty
```

```text
Env for the profile "default": .env, the process environment

  ok       loyalty       2 scenarios
  pending  loyalty/gold  1 scenario
           requires env CAFE_GOLD_CARD, which the profile "default" does not set

partial: 2 of 3 scenarios can run; 1 would be pending.
```

The exit code is `0` when every selected node can run, `7` when some can and some cannot, and `78` when none can. `-g`, `-m`, `-t`, `-e` and feature paths select as they do for `run`, and a node outside the selection is not read: with `-g public-api`, a missing key of another group is not reported. To refuse to start a job that cannot run, `autometa env check -t @smoke && autometa run -t @smoke`. The [reference](../reference/technical/cli.md#autometa-env-check) has the statuses, the JSON document and the CI recipes. [`autometa verify`](../how-to/checking/verify-your-project.md) does not read env values: it checks the files, and a profile's values are a property of the machine.

`autometa run` asks it too, before a host starts: its [preflight](../how-to/checking/preflight.md#a-node-whose-env-would-fail) prints an `Env` section for each selected node that would fail, and goes on, so those scenarios fail as they did. `autometa run --strict` stops instead, with exit code `4`. A node that would be left pending prints nothing there; the run reports each of its scenarios with the reason.

### Secrets

A key marked `.secret()` is read by name (`env.CAFE_TOKEN`) and is left out when `env` is listed: it is not enumerable, so `Object.keys(env)`, a spread, `JSON.stringify(env)` and a `console.log(env)` do not show it. Autometa replaces the value with a mask such as `‹CAFE_TOKEN›` in an error that leaves a step, a hook or a fixture, and in `log(...)` and `attach(...)` text, so a failed scenario's report holds the mask. `attach(name, bytes)` is masked too: the bytes are searched for the secret as the text it is written in (as written, URL-encoded, base64), and the match is replaced with the mask's bytes, so ``attach("dump", new TextEncoder().encode(`pin=${env.PIN}`))`` holds `pin=‹PIN›`. This holds for a latin1 file, text with a byte order mark and a payload with a readable chunk (a PNG `tEXt` chunk) as well as for UTF-8 text, and every other byte stays as it was. A secret stored in another encoding (UTF-16, compressed or encrypted data) is not found. What a step prints with `console.log` is masked where Autometa captures the console: on the standalone runtime (unless `test.console` is `inherit`) and on Playwright, not on Vitest or Jest.

```ts
Given("the till is unlocked", ({ env, log }) => {
  log(`unlocking with ${env.CAFE_TOKEN}`);       // the report says: unlocking with ‹CAFE_TOKEN›
  throw new Error(`rejected ${env.CAFE_TOKEN}`);  // the failure says: rejected ‹CAFE_TOKEN›
});
```

The mask covers every text an error carries, and it is one rule for every error that leaves a step, a hook or a cleanup: `message`, `stack`, `cause` (and its own causes, a cycle included), the `actual`, `expected` and `label` of a failed assertion, each failure of an aggregate together with the original error it keeps (an `ensure.all` block, a soft node, and `ensure.soft` in a hard node, which fails the step when it ends), the `AM5001` of an assertion nobody awaited, the strings of a thrown object, the reason of a pending scenario and any other field an error class adds. It also covers errors thrown while a scenario cleans up and while a feature tears down, and an error from another copy of the package or a worker. The error keeps its class, name and code. See [Redaction](../reference/technical/messages.md#redaction) for an example of a masked soft failure. The value is masked as written, trimmed, JSON-escaped, URL-encoded and base64-encoded. A schema issue never repeats the value: a `.secret()` key that fails its schema reports where the schema objected, not the text it read. A secret whose default is not text (a JSON object, a list) is hidden and masked as well. A secret that is a list (`e.list(e.string()).secret()`) or a JSON document (`e.json().secret()`) is masked as a whole and **piece by piece**: each string item of the list, and each string inside the document, is masked on its own, so `log(env.TOKENS[0])` or `` `bad key ${env.CFG.apiKey}` `` shows `‹TOKENS›` and `‹CFG›`. A piece shorter than six characters stays readable.

**What the mask does not reach.** It walks errors and a few well-known fields, and it stays that shallow on purpose. These are **not** masked:

- a class instance (a `Map`, a `Set`, a `URL`, your own class) held in `actual`, `expected` or a field of an error;
- a plain object that was made in another realm (a `vm` context, a worker), whose prototype is not this one's;
- a value nested deeper than five levels in `actual` or `expected`;
- a `cause` that is a plain object without a string `message`.

Log strings, not whole objects: ``log(`status ${res.status}`)`` and `ensure(res.status).toBe(200)` rather than passing `env`, a request or a client to `log`, to `attach` or into an assertion's `actual`. A string is always masked; an object is only masked where the list above says so.

Masking is always on, whatever `--format` is. A value shorter than six characters is not masked, because it would match ordinary text, and a `.secret()` key that resolves to one gives a warning at startup ([AM2530](../reference/technical/error-codes.md#am2530)) that names the key and never the value. Process variables whose names contain `SECRET`, `TOKEN`, `PASSWORD` or the like are also masked from the start of every run (see [Redaction](../reference/technical/messages.md#redaction)). A `.secret()` value typed into a feature file is visible in the Messages stream's copy of the source, and it is accepted as is: the value is already in git, and every run-time output is masked. A lint for it may come after 1.0.

A variable whose name does not look secret, such as `CAFE_RELAY_ADDRESS`, is masked when you list its name in `reporting.redact` in the config. The value may come from the process environment or from the run's `.env` files, as an `env` key does. Use it for a value that is not declared in an env with `.secret()`, for example a value read by a helper that no suite declares. List the name, never the value: the config is committed. See [`reporting.redact`](../reference/technical/configuration.md#reportingredact) for the examples, the 6-character floor and unset names.

```ts
// autometa.config.ts: masks the relay's address in every run's output, whatever the report format
export default defineConfig({
  default: { /* runner, roots, ... */ reporting: { redact: ["CAFE_RELAY_ADDRESS"] } },
});
```

Masking is by value: it cannot see a secret you split or transform before printing it, so do not print a derived form.

A fixture factory and a hook get `env` as well: a node's fixtures see the env of the node that declares them.

The [cafe example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe) runs all of this on the standalone runtime, Vitest, Jest and Playwright: `.env`, a group that requires a key the root leaves optional (`groups/loyalty`), a secret that never lists, and a module that is skipped until `CAFE_GOLD_CARD` is set.

## HTTP

`httpClient` is the HTTP client as a [package fixture](#a-package-fixture): it puts `http` at the top of the world, one client per scenario. Import it from `@autometa/autometa` (`import { httpClient } from "@autometa/autometa"`), which also exports `HTTP` and the error classes (`HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError`, `HTTPPollTimeoutError`) as values. They are the very ones `@autometa/http` exports, and the client `httpClient` builds is an `HTTP`, so `rejects.toThrow(HTTPError)`, `instanceof` and `HTTP.registerSharedPlugin` agree whichever of the two packages you import from. In a plain script that has no suite tree, `@autometa/http` works alone: its runner entry point, `@autometa/http/runner`, is the one part that needs `@autometa/suite-tree` and `@autometa/env`.

### A client from the environment

The options are those of `HTTP.create` (`baseUrl`, `headers`, `timeout`, `retry`, `spec`, `transport`, `plugins`). Give them as an object, or as a function of the world to read `env` and the fixtures of an earlier layer:

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

const cafeEnv = defineEnv({
  CAFE_URL: e.url(),
  CAFE_API_KEY: e.string().secret(),
});

export const root = defineSuite({
  env: cafeEnv,
  fixtures() {
    return {
      http: httpClient(({ env }) => ({
        baseUrl: env.CAFE_URL,
        headers: { "api-key": env.CAFE_API_KEY },
      })),
    };
  },
});
export const { Given, When, Then } = root;
```

```ts title="src/menu.steps.ts"
When("I ask the cafe for the price of a latte", async ({ http, state }) => {
  state.reply = await http.route("menu", "latte").returns<MenuReply>().get();
});
```

`http` is typed as the client, so `route`, `header`, `param` and `get` complete as usual. `.returns<MenuReply>()` says what the body is (a visible cast that validates nothing); `.returns({ 200: MenuSchema })` validates it and types it by status, and `res.expect(200)` makes a status a precondition (see [Typing and validating a response](../reference/api/http-client.md#typing-and-validating-a-response-returns)). A header whose value is `undefined` is left out, so an optional key needs no `if`. An asynchronous options function works too: the step waits for the fixture, as it does for any [asynchronous fixture](#asynchronous-fixtures).

The fixture is per scenario unless you give another scope, the same rule as any fixture: `httpClient(options, { scope: "worker" })` shares one client (and its connection reuse) between the scenarios of a worker. A scenario's calls are then still recorded in that scenario's ledger, but the client's cancellation is the worker's.

### What every call gets

A call made through `http`, or through a client derived from it with `.with(...)`, `.route(...)`, `.header(...)` and the rest, gets three things without being asked:

- **The ledger.** One record per call is attached to the running step as the call finishes, and `scenarioExchanges()` reads the scenario's records back in the order the calls were **made** (two calls started together are listed as they were started, even if the second finishes first). Another scenario's calls are never in it, and a retried scenario starts each attempt with an empty list. See [the exchange ledger](../reference/api/http-client.md#the-exchange-ledger).
- **Redaction.** A value declared `.secret()` in the env is masked wherever the fixture writes text, and in the request and response an error holds, so a failed call does not print the key (see [Secrets](#secrets-in-a-report) below).
- **Cancellation.** When the scenario ends, a call still in flight is aborted, and a call made afterwards (from a timer nobody awaited) fails at once instead of running unobserved. The abort comes **after** the scenario's cleanups, so a cleanup can still use the client, to delete what a step created, for example:

  ```ts
  Given("an order is placed", async ({ http, cleanup }) => {
    const order = (await http.route("orders").returns<{ id: string }>().post()).data;
    cleanup.add("delete the order", () => http.route("orders", order.id).delete());
  });
  ```

### A group with another base URL

An [override](#override-a-fixture-for-one-group) reads the client it replaces and returns a derived one. `with({ ... })` changes only what it is given, and the new client keeps the ledger, the redaction and the cancellation of the one it came from:

```ts title="src/groups/admin/node.ts"
import { root } from "../../suite";

export const admin = root.group("admin", {
  env: (parent) => ({ ADMIN_URL: parent.ADMIN_URL.required() }),
  fixtures({ override }) {
    return {
      // The admin service takes the cafe's key, so say so: without `keepCredentials` it stays with `CAFE_URL`.
      http: override(({ http, env }) => http.with({ baseUrl: env.ADMIN_URL, keepCredentials: true })),
    };
  },
});
export const { Given, When, Then } = admin;
```

A client's credentials are sent to its base URL's origin only ([credentials and other origins](../reference/api/http-client.md#credentials-and-other-origins)). A service with a key of its own is given it with the address instead: `http.with({ baseUrl: env.ADMIN_URL, headers: { "api-key": env.ADMIN_KEY } })`.

Every step of the group, and of its modules, reads the admin client as `http`. The group next door still has the root's. To narrow the client to one part of an API instead, return a route: `override(({ http }) => http.route("bills"))`.

`override` keeps the type: the override has to return an `HTTP`, and a typo in an option (`baseURL`) or in the name of an env key (`env.ADMIN_UEL`) is a compile error.

### A second service

A service of its own is a **named fixture** derived from `http`, not a second `httpClient`: it then shares the ledger, so an order that goes to the cafe and then to the loyalty service shows as two exchanges in the order they happened. A derived client keeps the headers it inherits. The credentials among them are not sent to another origin, and `withoutHeader` takes off any other the service has no business seeing, or a credential when both services share an origin:

```ts title="src/groups/api/node.ts"
export const api = root.group("api", {
  fixtures() {
    return {
      loyaltyApi: ({ http, env }) =>
        http
          .with({ baseUrl: env.LOYALTY_URL, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
          .withoutHeader("api-key"),
    };
  },
});
```

```ts title="src/groups/api/api.steps.ts"
Then("a regular has two stamps", async ({ app, ensure }) => {
  const card = await app.loyaltyApi.route("cards", "regular").returns<LoyaltyCard>().get();
  ensure(card.data.stamps).toBe(2);
});
```

A named fixture is read as `app.loyaltyApi`. If the second service needs a client with different plugins or a different transport, make it a second `httpClient` under another name (`httpClient(...)` is a package fixture, so the name goes to the top of the world: `({ loyalty }) => ...`); its calls are still recorded in the scenario's ledger, and `scenarioExchanges()` reads them together with the rest.

### Secrets in a report

The ledger's record names headers and parameters and never holds their values, so a secret is not in it. For a report that shows what was sent and what came back, turn on `capture`: each call then also attaches a text rendering of the exchange to its step, and **every line of it passes through the env redactor first**:

```ts
http: httpClient(({ env }) => ({
  baseUrl: env.CAFE_URL,
  headers: { "api-key": env.CAFE_API_KEY },
  capture: true, // or { bodyLimit: 2000 }
})),
```

```text title="attachment: GET /menu/latte 200"
GET http://127.0.0.1:41873/menu/latte
> api-key: ‹CAFE_API_KEY›

200 OK (4 ms)
< content-type: application/json

{"drink":"latte","price":3.8,"path":"/menu/latte","key":"‹CAFE_API_KEY›"}
```

A value is masked in a header, in the URL (written, URL-encoded as a component or as a form, or in base64) and in a request or response body, as the stub above echoes the key back on purpose. A Basic credential built from a secret (`Authorization: Basic base64(user:secret)`) is decoded and shown as `Basic user:‹KEY›`. A body is masked before it is cut to the limit, so no part of a secret is left at the cut, and a body of bytes is shown as text (UTF-8) so the secret in it can be found. A header the call removed (`headers: { name: null }`) is not listed. The mask names the env key, so a reader can tell two secrets apart. A secret that was never read from an env the run loaded cannot be masked, because the redactor learns a secret when its env is first read: declare it in `defineEnv` with `.secret()` rather than as a literal in a step.

`capture` is off by default, and a body is cut at 4000 characters unless `bodyLimit` says otherwise. Outside a run, in a plain script, it does nothing.

### Read the ledger

A step reads the records of its scenario, in the order its calls were made, including those of earlier steps:

```ts
import { scenarioExchanges } from "@autometa/autometa";

Then("the cafe was asked first and the loyalty service second", ({ ensure }) => {
  const calls = scenarioExchanges();
  ensure(calls.map((call) => call.params.header)).toEqual([["api-key"], ["x-loyalty-key"]]);
  ensure(calls.map((call) => call.status)).toEqual([200, 200]);
});
```

A report reads the same records from the [Messages stream](../reference/technical/messages.md#autometa-media-types), as `application/vnd.autometa.http-exchange+json` attachments, and the `capture` renderings as `text/plain` attachments named `METHOD path status`.

### Per-service fixtures

When a suite calls multiple services, derive one named fixture per service from the root `http` client rather than creating unrelated `httpClient(...)` instances from scratch. Every derived client automatically keeps the scenario ledger, secret redaction, timeout, and teardown cancellation:

1. **Override `http` when a whole group talks to one service.** If a group (such as `loyalty` or `admin`) only calls one service, replace `http` with `override(({ http, env }) => http.with({ baseUrl: env.ADMIN_URL }))`, adding the service's own key (or `keepCredentials: true`) when it needs one. Existing steps and step packs re-attached with `use: [pack]` continue to read `http` without renaming fixtures.
2. **Declare a named fixture for an extra service.** When scenarios under a node call both the primary service and a second API (such as `loyaltyApi`), declare the secondary client in `fixtures()` and strip headers that belong only to the first service with `.withoutHeader(...)` (its credentials are not sent to another origin anyway).
3. **Order `override` and derived clients with `layers(...)`.** A factory cannot read a sibling overridden in the same object ([`AM2518`](../reference/technical/error-codes.md#am2518)): place the `http` override in layer 1 and any derived named service client reading that `http` in layer 2:

```ts title="src/groups/api/mapped/node.ts"
import { httpOutcomeSteps } from "@autometa/autometa/http/steps";
import { api } from "../node";
import { cafeOrderSteps, cafeSpec, cafeSpecSteps, loyaltyCardSteps, loyaltySpec } from "../../../packs/cafe-http-steps";

export const mapped = api.module("mapped", {
  use: [
    cafeOrderSteps,
    loyaltyCardSteps.with({ http: "loyaltyApi" }),
    cafeSpecSteps.with({ clients: ["http", "loyaltyApi"] }),
    httpOutcomeSteps,
  ],
  fixtures({ layers, override }) {
    return layers(
      { http: override(({ http }) => http.withSpec(cafeSpec)) },
      {
        loyaltyApi: override(({ http, env, app }) =>
          http
            .with({
              baseUrl: env.LOYALTY_URL ?? app.stub.loyaltyUrl,
              headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY ?? "demo-loyalty-key" },
              spec: loyaltySpec,
            })
            .withoutHeader("api-key")
        ),
      }
    );
  },
});
```

   When the specs are in the config's `openapi.specs`, give the clients their names instead of importing spec objects: `http.withSpec("cafe")` and `http.with({ spec: "loyalty" })`. The name is read from the project's folder, once per process ([by name](../reference/api/http-client.md#by-name-from-the-config)).

4. **Route mapped step packs cleanly.** With [`defineHttpSteps`](../how-to/http-and-apis/mapped-http-steps.md), `operation: "<operationId>"` auto-discovers `httpClient(...)` fixtures (and their `override(...)`s) and routes to whichever attached OpenAPI `spec` defines that `operationId` ([`AM4321`](../reference/technical/error-codes.md#am4321) if two specs share the id). Derived `app` fixtures opt in via `.with({ clients: ["http", "loyaltyApi"] })` or `.with({ http: "loyaltyApi" })`; when the selected client has no `spec`, the mapping reuses its validated `spec`/`specs` operation metadata.
5. **Handle eventual consistency.** Use [`http.poll(...)`](../reference/api/http-client.md#polling) for endpoint-specific status polling or [`ensure.eventually`](../reference/api/assertions.md#ensureeventually) when waiting across downstream state.

### Where to use it

The [cafe example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe) has a root `http` from env, a module that overrides it to a route, a group that adds a second service as a named fixture, mapped HTTP step packs under [`api/mapped`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/mapped), and a masked secret header, on the standalone runtime, Vitest, Jest and Playwright. It starts two stand-in services in-process, so it needs no network.

## Step packs

A step pack is a set of steps you write once and attach to any node that can run them: the same pack in a project, or from a package. A pack **says what it needs** of the node it lands on, it can keep **state of its own** that no other step sees, and it is attached with `use`.

### Write a pack

`defineStepPack` takes the pack's name and a function that registers its steps. The function gets `Given`, `When` and `Then`, and runs once, when the pack is defined:

```ts title="src/packs/greeting.ts"
import { defineStepPack } from "@autometa/autometa";

export const greeting = defineStepPack("greeting", {}, ({ Given, Then }) => {
  Given("the barista greets {string}", (name: string, { log }) => {
    log(`Hello, ${name}!`);
  });

  Then("{string} is a polite greeting", (text: string, { ensure }) => {
    ensure(text.startsWith("Hello")).toBe(true);
  });
});
```

The second argument is the pack's options: `{}` for a pack that needs nothing. A step of a pack has the same shape as a step of a node: the matched values first, then the world. It has the same built-ins on that world (`ensure`, `is`, `log`, `signal`, `cleanup`, `feature`, `scenario`, `attach`, `skip`, `step`, and `table` and `docString` when the step declares them), and nothing else. A pack step takes the same options as a node's, `{ table: tableOf().optional() }` for one; `tableOf` and `docStringOf` are exported by `@autometa/suite-tree` for a pack that is written before it is attached to a node. `step` has the `keyword`, `type` and `line` there too.

A pack holds steps only. Hooks and fixtures belong to nodes.

### Attach it: root, group or module

A node lists the packs it uses in `use`. The pack's steps then behave as if that node had written them:

```ts title="src/suite.ts: at the root"
export const root = defineSuite({ use: [greeting] });
```

```ts title="src/groups/orders/node.ts: at a group"
export const orders = root.group("orders", { use: [refills] });
```

```ts title="src/groups/api/bills/node.ts: at a module"
export const bills = api.module("bills", { use: [stampCard] });
```

A pack's steps follow the rule of every other step, set by `stepScoping` in the config:

- At the **root**, every feature sees them.
- At a **group**, the group's features see them, and so do the group's modules. A pack attached to a group is visible to every module below it.
- At a **module**, only that module's features see them.

Under `stepScoping: "global"` a feature outside the node can use them as well, as with any step. The step runs with the world of the node the pack is attached to, with that node's fixtures, matchers and parameter types. A pack does not run with the world of the module that happens to be below it.

### Attach it again where the world differs

A pack attached at the root runs with the root's world. A group that overrides a fixture the pack reads (an `http` client that points at another host, say) attaches the pack again, and its copy of the steps runs with the group's world:

```ts title="src/suite.ts and src/groups/bills/node.ts"
export const root = defineSuite({ use: [httpStatus], fixtures: () => ({ http: () => makeHttp("https://cafe.example") }) });

export const bills = root.group("bills", {
  use: [httpStatus],                                                           // again: its steps now run with this group's http
  fixtures: ({ override }) => ({ http: override(({ http }) => http.with("/bills")) }),
});
```

Each node that lists a pack gets its own copy of the pack's steps, owned by that node. A feature of `bills` finds the group's copy first, and a feature anywhere else finds the root's, as with any step written on two nodes: the nearer node wins, and the two copies are not duplicates of each other. The pack's [state](#keep-state-private-to-a-pack) stays one store along the chain, whichever copy runs. Listing the pack twice on one node, or twice in one list, is one attachment. Two different packs that share a name on one chain are [AM2527](../reference/technical/error-codes.md#am2527).

### Say what a pack needs

A pack that uses a client from the world, or a parameter type, says so in `requires`:

```ts title="src/packs/http-status.ts"
import { defineParameterType, defineStepPack, need, slot } from "@autometa/autometa";
import type { Http } from "../http";

export const statusCode = defineParameterType({
  name: "statusCode",
  regexp: /\d{3}/,
  transformer: (text) => Number(text),
});

export const httpStatus = defineStepPack(
  "http-status",
  { requires: { world: need<{ http: Http }>(), parameterTypes: [statusCode] }, state: { status: slot<number>() } },
  ({ When, Then, state }) => {
    When("the client asks for {string}", (path: string, { http }) => {
      state.status.set(http.get(path).status);
    });

    Then("the answer is {statusCode}", (code: number, { ensure }) => {
      ensure(state.status.get()).toBe(code);
    });
  }
);
```

- `need<T>()` lists what the pack's steps read from the world. A fixture named `http` of that type is what satisfies it.
- `parameterTypes` lists the types its expressions use (`{statusCode}`). The node, or a node above it, must register them.

The check is made where the pack is attached. A node that lacks something fails to compile, and the message names every missing piece:

```text
step pack http-status needs http, statusCode, which this node does not provide
```

An editor shows it on the node's declaration. Code that is not type-checked (JavaScript, or a cast) gets the part of the check that is still possible at run time: [AM2528](../reference/technical/error-codes.md#am2528) for a parameter type the node does not provide. A `need<T>()` is a type, and a type does not exist at run time.

#### A need the node provides itself

A node can meet a pack's need with its own `fixtures()`, in the same declaration that lists the pack. The check reads the fixtures the node declares as well as the ones it inherits, so `httpStatus` attaches to a group that builds its own `http`:

```ts title="src/groups/legacy/legacy.node.ts"
import { root } from "../../suite";
import { httpStatus, statusCode } from "../../packs/http-status";

export const legacy = root.group("legacy", {
  parameterTypes: [statusCode],
  fixtures({ packageFixture }) {
    // The pack's `need<{ http: Http }>()` is met here, by this node.
    return { http: packageFixture(() => makeHttp("https://legacy.cafe.example")) };
  },
  use: [httpStatus],
});
```

A fixture declared with `fixture(...)` is on `app`, so a pack that wants it writes `need<{ app: { http: Http } }>()`; one declared with `packageFixture(...)` is at the top of the world, as in the example. A node that gives only part of what the pack asks for is told what is left:

```ts
export const half = root.group("half", {
  fixtures({ packageFixture }) {
    return { http: packageFixture(() => makeHttp("https://legacy.cafe.example")) };
  },
  // httpStatus also needs {statusCode}, and this node registers no such parameter type
  use: [httpStatus],
});
```

```text
step pack http-status needs statusCode, which this node does not provide
```

A pack's `need` is checked against the node it is attached to, not the module that runs it. The example project attaches `stampCard` to its `bills` module because `bills` overrides `http`: the pack's `http` is the module's, and the pack's card lives under `/bills`.

### Anchor a pack to a node

A pack written for one project can take its needs from a node instead of listing them. Give the node first:

```ts title="src/packs/admin-extras.ts"
import { defineStepPack } from "@autometa/autometa";
import { admin } from "../groups/admin/node";

export const adminExtras = defineStepPack(admin, "admin-extras", ({ Given }) => {
  Given("an admin session", ({ session }) => {
    // `session` is a fixture of `admin`, and the type knows it
  });
});
```

The pack has the world and the parameter types of `admin`, and it can be attached to `admin` and to every node below it. Anywhere else is a compile error, and [AM2528](../reference/technical/error-codes.md#am2528) at run time.

The pack's need is `admin`'s world without `ensure` and `is`, so a module below `admin` that adds its own matchers or facets still takes the pack. Its steps see `admin`'s matchers, as they are typed with the anchor's world.

### Keep state private to a pack

A pack declares slots in `state`. They are the same `slot<T>()` and `response<T>(phrase)` that a node declares (see [Sharing state between steps](#sharing-state-between-steps)), with one difference: **they are never on the world**. Only the pack's own steps write them, and code that holds the pack can read them:

```ts title="src/packs/stamp-card.ts"
import { defineStepPack, need, slot } from "@autometa/autometa";
import type { Http } from "../http";

export interface StampCard {
  readonly url: string;
  readonly stamps: number;
}

export const stampCard = defineStepPack(
  "stamp-card",
  { requires: { world: need<{ http: Http }>() }, state: { card: slot<StampCard>() } },
  ({ Given, When, Then, state }) => {
    Given("a new stamp card", ({ http }) => {
      state.card.set({ url: http.get("/stamps").body.url, stamps: 0 });
    });

    When("the barista stamps the card {int} times", (times: number) => {
      const card = state.card.get();
      state.card.set({ ...card, stamps: card.stamps + times });
    });

    Then("the card has {int} stamps", (stamps: number, { ensure }) => {
      ensure(state.card.get().stamps).toBe(stamps);
    });
  }
);
```

A pack's steps reach a slot through `state`, from the register function's argument: `get()`, `set(value)` and `has()`. That is the only place that can write it. A slot has no value at the start of a scenario, and a read before a write fails with [AM2507](../reference/technical/error-codes.md#am2507) naming the pack. A step of another node does not see it: `world.state.card` does not exist, and the compiler says so.

A cleanup a step registers sees the same state. `cleanup.add` runs its function at the end of the scenario, and gives it the node and the scenario of the step that registered it, so a handle (a pack's, or a node's) reads the value the scenario wrote:

```ts title="src/packs/resource.ts"
export const resources = defineStepPack(
  "resource",
  { state: { connection: slot<Connection>() } },
  ({ Given, state }) => {
    Given("a resource is open", async ({ cleanup }) => {
      state.connection.set(await open());
      // Runs after the scenario: state.connection is still this scenario's connection.
      cleanup.add("close it", () => state.connection.get().close());
    });
  }
);
```

Only the cleanup itself gets that context. A callback it leaves behind, or one a step leaves running after the step has ended, is refused with [AM2510](../reference/technical/error-codes.md#am2510), as before; so is a cleanup that such a late callback registers.

The state belongs to the pack for the scenario. If a pack is attached at the root and again at a module (or its group and its module both list it), there is still one store for the scenario, and the steps of every attachment read and write the same slots. Two scenarios never share a value.

### The handle: read a pack's state from outside

The pack carries its slots as `state`, read-only (`get()` and `has()`), so a helper that was not handed the world can read them:

```ts title="src/groups/api/bills/stamp-line.ts"
import { stampCard } from "../../../packs/stamp-card";

export function stampLine(): string {
  const { stamps, url } = stampCard.state.card.get();
  return `${stamps} stamps at ${url}`;
}
```

It works from a step or hook of a node that has the pack in `use`, or of a node below one, during a scenario. Anywhere else (a `BeforeAll`, a node whose chain does not have the pack) it fails with [AM2510](../reference/technical/error-codes.md#am2510), and the message says which of the two it was. There is no `set` on the pack's handle, and the compiler says so: a slot that only the pack's own steps write (a response a verb step keeps, say) cannot be changed by a helper or a hook, so what the pack's steps leave there is what a reader sees.

### Two steps with one text

A pack's step is a step of the node it is attached to. If the node writes a step with the same text, or two packs on the node do, the plan reports the duplicate as it does for any twins ([AM2107](../reference/technical/error-codes.md#am2107) for a node, [AM2102](../reference/technical/error-codes.md#am2102) at a match), and the message says which came from a pack:

```text
AM2107 warning: Given "a new stamp card" is defined 2 times on api/bills: src/groups/api/bills/bills.steps.ts:6, src/packs/stamp-card.ts:14 (from the step pack stamp-card). ...
```

A node **below** the pack's node may write a step with the pack's text: the nearer node wins, as with any inherited step. That is how a group changes one step of a pack it attaches higher up.

`autometa steps` lists a pack's steps with the pack's name, `[orders, pack refills]`, and the unused-step report never lists a pack's steps: a pack ships its whole vocabulary, and a project uses part of it.

### Where to put the files

Put a pack in a file **outside the step roots** of your config (`src/packs/` while the roots are `src/groups`), and import it from the node file. This is a recommendation: a pack file that sits under a step root is loaded as a step file as well, which is harmless, and a pack's steps are left out of the stale-manifest check ([AM1010](../reference/technical/error-codes.md#am1010)) because they are registered by the nodes that attach the pack, not by the pack's file. Keeping the file out of the roots keeps the list of step files to the files that hold steps.

The [cafe example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe) attaches `stampCard` to its `bills` module, with scenarios for the shared card, the handle, and the empty start of each scenario, on the standalone runtime, Vitest, Jest and Playwright.

## Limits to know about

Under `stepScoping: "global"` a feature can use a step registered on a node outside its own chain, a sibling group's for example. That step runs with **its own node's** world (its matchers, facets, assertion mode and state) and converts its parameters, and the cells of the table it declares, with the types its own chain declares, even when the feature's chain declares a type of the same name:

```ts
const roast = defineParameterType({ name: "roast", regexp: /dark|light/, transformer: (text) => text.toUpperCase() });
export const orders = root.group("orders", { parameterTypes: [roast] });

orders.Given("a {roast} refill", (roast: string) => {
  // a root feature that says "Given a dark refill" gets "DARK"
});
```

In a plan or a report such a step's expression shows the type under a name of its own (`a {roast@1} refill`): the runner holds one registry per feature, and that name keeps two groups' `{roast}` apart.

## Next

- [Reference: the suite tree](../reference/api/suite-tree-api.md)
- [The project API](../concepts/for-tool-authors/project-api.md#a-project-written-as-a-suite-tree), for how a load reads a tree
