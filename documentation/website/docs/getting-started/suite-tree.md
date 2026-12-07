---
sidebar_position: 13
---

# Write a project as a suite tree

A suite tree is a way to write step definitions without a builder. You make a **root**, put **groups** and **modules** under it, and declare steps and hooks on the node they belong to. The tree is the same shape as the folders your features sit in, so what a feature can use is what its node can see.

This page takes one small project from nothing to a run on all four hosts. The finished project is [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), and every snippet below is from it.

:::info What is in this release
Built: nodes, steps, hooks, parameter types, matchers, the world a step receives (`ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `scenario`, `step`, `table`, `docString`) and **state** (`slot`, `response`, `world.state`; see [Sharing state between steps](#sharing-state-between-steps)). **Fixtures** are declared and checked (see the [reference](../reference/suite-tree-api.md#fixtures)), and run in the next change. **Env and step packs arrive in later slices.** Declaring one stops the load with [AM2501](../reference/error-codes.md#am2501), and `BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` stop a feature with [AM2505](../reference/error-codes.md#am2505). The [reference](../reference/suite-tree-api.md) lists every function.
:::

## 1. The root

```ts title="src/suite.ts"
import { defineMatcher, defineParameterType, defineSuite } from "@autometa/core";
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
import { slot } from "@autometa/core";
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
        api: { root: "src/groups/api", modules: ["example", "other", "orders"] },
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
import "./groups/api/orders/orders.feature";
```

The packages the feature files import at run time must be dependencies of the project: `@autometa/executor`, `@autometa/runner`, `@autometa/gherkin`, `@autometa/scopes`, and the executor of the host (`@autometa/vitest-executor`, `@autometa/jest-executor` or `@autometa/playwright-executor`).

## Sharing state between steps

Steps of one scenario often need to hand a value on: the order one step placed is the order the next step checks. A **slot** is a typed place for that value, declared on the node that owns it. Every scenario gets its own slots, empty at the start, so nothing leaks from one scenario to the next and there is nothing to reset.

The cafe's `api/orders` module keeps the order a scenario placed:

```ts title="src/groups/api/orders/node.ts"
import { response, slot } from "@autometa/core";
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

`slot<T>()` is a place for a `T`. `response<T>(phrase)` is a slot that holds the response of one call, and the phrase is the name the business gives that call. Both read and write the same way; the phrase appears in error messages.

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

Reading a slot before anything set it throws [AM2507](../reference/error-codes.md#am2507). The message names the slot, the phrase of a response, the node, and the steps in your project that assign it:

```text
AM2507  State slot "placed" ("Place Order") of "api/orders" was read before anything set it in this scenario. Assigned by: "the customer orders {int} {drink}" (src/groups/api/orders/orders.steps.ts:9). If it is legitimately absent, check state.has("placed") first.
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

A slot that was set to `undefined` counts as set. `has` takes the name of a slot the node sees; any other name is [AM2502](../reference/error-codes.md#am2502) (and a compile error).

### Every scenario starts empty

```gherkin
Scenario: Each scenario starts with empty slots
  Then nothing has been ordered yet
  And the customer is still "a walk-in customer"
```

The scenario above runs after others that placed orders, and sees none of them. State belongs to one scenario on every host (standalone, Vitest, Jest and Playwright), and a scenario's steps and its `Before` and `After` hooks share it. It does not exist in `BeforeFeature` and `AfterFeature`, which run once per feature file: the types leave `state` off their world, and a plain JavaScript project reads `state` there and gets [AM2510](../reference/error-codes.md#am2510).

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

The handles work in a step or hook of the node or a node below it. Outside a running step, in a `BeforeFeature` or `AfterFeature` hook, or from a node that does not see the slot, they throw [AM2510](../reference/error-codes.md#am2510).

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
| `state.has("notDeclared")` | a compile error; at run time [AM2502](../reference/error-codes.md#am2502) |
| a slot named `has` | a compile error (`state slot name "has" is reserved: state.has(...) uses it`) and, in JavaScript, [AM2508](../reference/error-codes.md#am2508) |
| a module declaring `customer: slot<number>()` where the group has `slot<string>()` | a compile error (`state slot customer is inherited with another type: use the same type, or pick another name`) |
| a module declaring a slot as a `response(...)` where an ancestor has a `slot()`, or with another phrase | [AM2509](../reference/error-codes.md#am2509) |
| `state: { placed: "text" }` | [AM2502](../reference/error-codes.md#am2502) |

A module may declare a slot an ancestor declared, with the same type: both name one slot, and they share its value. The compiler compares the types; the loader can only compare the kind of slot and a response's phrase, because types are gone at run time.

## What a step's world holds

| Member | Use |
| --- | --- |
| `ensure(value)` | `toBe`, `toEqual`, and every matcher declared on the node or above. In a node declared `assertions: { mode: "soft" }` a failure is collected and the step fails at its end with all of them |
| `is` | the same matchers as values for the expected side of `toEqual` |
| `log(text)` | adds a line to the step's report |
| `attach(name, data)` | attaches text, bytes or JSON to the step |
| `skip(reason)` | ends the scenario as pending |
| `signal` | an `AbortSignal`-like that is aborted when the step ends |
| `cleanup.add(label, fn)` | runs `fn` after the scenario, after the `After` hooks, last added first. In `BeforeFeature` and `AfterFeature` it runs after the feature's last scenario and its `AfterFeature` hooks (see [Clean up what a feature opened](#clean-up-what-a-feature-opened)). Every cleanup runs; failures are reported together |
| `scenario`, `step` | the scenario's name and tags, the step's text |
| `table`, `docString` | the step's data table and doc string |
| `state` | the node's [state slots](#sharing-state-between-steps), with property syntax, and `state.has(name)`. Not in `BeforeFeature` and `AfterFeature` |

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

`current()` is on each node: a helper that is called from a step, and was not handed the world, reads it with `root.current()`. Called outside a step it throws.

## What does not work yet

| You write | You get | When |
| --- | --- | --- |
| a feature that runs under a node that declares `fixtures` | AM2501 | fixtures runtime change |
| `env`, `requires`, `defineEnv(...)` | AM2501 | env slice |
| `use`, `defineStepPack(...)`, `need()` | AM2501 | step-pack slice |
| `BeforeRun`, `AfterRun`, `BeforeAll`, `AfterAll` | [AM2505](../reference/error-codes.md#am2505) | fixtures slice (they need the scoped world) |

Under `stepScoping: "global"` a feature can use a step registered on a node outside its own chain, a sibling group's for example. That step runs with **its own node's** world (its matchers, facets, assertion mode and state) and converts its parameters with the types its own chain declares, even when the feature's chain declares a type of the same name:

```ts
const roast = defineParameterType({ name: "roast", regexp: /dark|light/, transformer: (text) => text.toUpperCase() });
export const orders = root.group("orders", { parameterTypes: [roast] });

orders.Given("a {roast} refill", (roast: string) => {
  // a root feature that says "Given a dark refill" gets "DARK"
});
```

In a plan or a report such a step's expression shows the type under a name of its own (`a {roast@1} refill`): the runner holds one registry per feature, and that name keeps two groups' `{roast}` apart.

The fixtures a node declares are checked when it loads, and are not yet on the world a step receives. `autometa verify` does not check a tree's parameter conversions (see step 4).

## Next

- [Reference: the suite tree](../reference/suite-tree-api.md)
- [The project API](../reference/project-api.md#a-project-written-as-a-suite-tree), for how a load reads a tree
