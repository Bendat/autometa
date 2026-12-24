---
title: "Migrating from Autometa v0"
sidebar_label: "From Autometa v0"
description: "Move an Autometa v0 project to v1, with before and after code for each v0 idea."
slug: /migrating/from-autometa-v0
---

# Migrating to v1

Autometa v1 is a new way to write a project. Where v0 had one `App`, one `World` and step files found by their names, v1 has a **suite tree**: a root, groups and modules, each declaring the steps, hooks, state and fixtures that belong to it. This guide moves a v0 project to the tree in one pass. There is no step in between.

The v0 documentation is no longer part of this site: [Autometa v0](./autometa-v0.md) says where it is kept. If you wrote code against a v1 release candidate and its builder (`CucumberRunner.builder()`), jump to [If you wrote rc builder code](#if-you-wrote-rc-builder-code). If you used `@autometa/dto-builder`, see [The builder of 1.0](#the-builder-of-10).

## What changes

| In v0 | In v1 |
| --- | --- |
| One `App` class, decorated with `@AppType(World)`, passed to every step | A **root** (`defineSuite`) and, where you need them, groups and modules. A step receives the **world**, with what its node declares |
| `World`: a class of properties that steps assign | **State slots**: `state: { total: slot<number>() }`, typed, empty at the start of every scenario |
| Services as `@Fixture` classes, injected with `@Inject` | **Fixtures**: `fixtures() { return { till: () => new Till() } }`, read as `app.till`, with a scope and a teardown |
| Step files found by name (`*.steps.ts`, `*.given.ts`) under `stepDefinitionsRoot` | Step files **listed in the config** under `roots.steps`, next to a `node.ts` for each group and module |
| `Given("a foo", (app) => ...)`: the app is the last argument | `Given("a foo", (world) => ...)`: the **world** is the last argument |
| `Before("name", cb)`, `After`, `Setup`, `Teardown` | `Before`, `After`, `BeforeAll`, `AfterAll` (and `BeforeRun`, `AfterRun` on the standalone runtime) on a node; a hook's name is an option, `{ name }` |
| `HTable` as the last argument, with the class passed after the callback | `table` on the world, a `DataTable` |
| `autometa` package, run by Jest, config loaded from `setupFilesAfterEnv` | `@autometa/autometa`, run by Jest, Vitest, Playwright or the built-in runtime, with the config found by the runner |
| `reflect-metadata` for decorators | Not needed |
| `{primitive}` parameter type | Removed. Use the narrowest type that says what the step expects |
| A scenario with no steps passes (and the Background and hooks run for it) | A scenario with no steps is **skipped** with the reason `no-steps`: no hooks, no Background. See [A scenario with no steps](../guide/authoring.md#a-scenario-with-no-steps) |
| Groups and modules, declared under `modules.groups` in the config, each with its own folder | A node for each: `root.group("name")` and `group.module("name")`, in a `node.ts` that the step files import. A submodule is `module.module("name")`, listed under `submodules` in the config. A declared group or module with no node is a warning ([AM2532](../reference/technical/error-codes.md#am2532)), and its features run on the nearest node that has one |

## 1. Install

Remove `autometa` and `reflect-metadata` (unless something else uses it) and install [what your runner needs](../reference/api/packages-and-imports.md#what-to-list): `@autometa/autometa` (it carries the `autometa` command), one host package for your runner, and the host. Jest keeps working through `@autometa/jest-transformer`.

```bash
pnpm remove autometa reflect-metadata
pnpm add -D @autometa/autometa typescript
# then the host package and the host, for example Vitest:
pnpm add -D @autometa/vitest-plugins vitest
```

| You may drop | Because |
| --- | --- |
| `@autometa/runner`, `@autometa/vitest-executor`, `@autometa/jest-executor`, `@autometa/playwright-executor` | The host package depends on the executor and the runner its generated module calls |
| `@autometa/executor`, `@autometa/scopes` | No generated module and no file of yours imports them |
| `@autometa/gherkin` | Unless a file of yours imports a type from it |
| `@autometa/cli` | `@autometa/autometa` depends on it and carries the `autometa` command |

A project that still lists them keeps working: the extra entries are unused.

### Packages that are gone in 1.0

Eight packages of the v0 line are not part of 1.0, and nothing in the tree needs them. `@autometa/phrases`, `@autometa/datetime` and `@autometa/bind-decorator` were also re-exported by `@autometa/autometa`, so the `@autometa/autometa/phrases`, `/datetime` and `/bind` subpaths are gone, and so are the names the root exported from them (`Dates`, `Time`, `convertPhrase`, `Bind` and the rest). Take the packages out of `package.json`; each row says what to use in their place.

| v0 package | What replaces it in v1 |
| --- | --- |
| `@autometa/app` | The root of the suite tree. `defineSuite` takes `state` for what a scenario remembers and `fixtures()` for what it needs, and there is no `@AppType` to declare. See [App and World become the root, state and fixtures](#3-app-and-world-become-the-root-state-and-fixtures) |
| `@autometa/fixture-proxies` | The tree's own checks: the world is typed, so a name the node does not declare is a compile error, and a state slot read before anything set it fails with [AM2507](../reference/technical/error-codes.md#am2507). See [Guarding a fixture](#guarding-a-fixture) |
| `@autometa/file-proxies` | A fixture that reads the file when it is built and writes it back in its teardown. See [A file that follows a scenario](#a-file-that-follows-a-scenario) |
| `@autometa/overloaded` | TypeScript overload signatures on a plain function or method. See [Overloads](#overloads) |
| `@autometa/phrases` | A plain function in your project that turns a phrase into a key, or a parameter type that looks the phrase up. For `{statusCode}` steps, `statusCodeParam` from `@autometa/autometa/http/steps`. See [Phrases](#phrases) |
| `@autometa/datetime` | `Date`, or the date library your project already uses. Checks on dates are `toBeWithin`, `toBeBefore` and `toBeAfter` on `ensure`. See [Dates and time differences](#dates-and-time-differences) |
| `@autometa/bind-decorator` | Nothing. An events listener's handlers run with the listener as `this`; elsewhere use an arrow-function property. See [Binding `this`](#binding-this) |
| `@autometa/asserters` | `ensure`, or a plain `if` that throws. Only `phrases` and `datetime` used it. See [Assertions](#assertions) |

#### Guarding a fixture

v0 wrapped a fixture in a proxy so that reading a property nobody had assigned raised an error, and so that an error thrown inside a method named the fixture:

```ts title="v0: wrapping a fixture"
import { createFixtureProxy } from "@autometa/fixture-proxies";

const { value: till } = createFixtureProxy(new Till(), { access: { allow: ["coins"] } });
till.coin = 3; // throws: "Attempted to access 'coin' before it was assigned. Did you mean: coins"
```

In v1 the world is typed, and the compiler refuses a name the node does not declare. What a scenario sets later is a slot, and a read before the write fails with a code that names the step that should have set it. A fixture that needs a teardown says so where it is built:

```ts title="v1: src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";
import { Till } from "./till";

export const root = defineSuite({
  state: { coins: slot<number>() },
  fixtures() {
    return {
      till: ({ cleanup }) => {
        const till = new Till();
        cleanup.add("close the till", () => till.close());
        return till;
      },
    };
  },
});
```

A step that writes `world.state.coin` is a compile error, and one that reads `world.state.coins` before a step set it fails with AM2507, which names the steps that assign the slot.

#### A file that follows a scenario

v0's file proxy held an object and wrote it to disk whenever a property changed. In v1 a scenario owns its data, so write the file once, when the scenario is done:

```ts title="v1: src/suite.ts"
import { readFile, writeFile } from "node:fs/promises";
import { defineSuite } from "@autometa/autometa";

interface Settings {
  theme: string;
}

export const root = defineSuite({
  fixtures() {
    return {
      settings: async ({ cleanup }) => {
        const path = "tmp/settings.json";
        const settings = JSON.parse(await readFile(path, "utf8")) as Settings;
        cleanup.add("write the settings back", () => writeFile(path, JSON.stringify(settings, null, 2)));
        return settings;
      },
    };
  },
});
```

The fixture is built on the first step that reads `app.settings`, and the write runs in its teardown, when the scenario ends.

#### Overloads

v0 chose between implementations at run time, by checking the arguments against validators:

```ts title="v0: choosing by validators"
import { overloads, def, string, number } from "@autometa/overloaded";

const describeItem = overloads(
  def("by name", string()).match((name) => `item ${name}`),
  def("by id", number()).match((id) => `item #${id}`)
);

describeItem.use(["tea"]); // "item tea"
```

TypeScript says the same thing in the signature, and the body tells the cases apart with `typeof`:

```ts title="v1: src/describe-item.ts"
export function describeItem(name: string): string;
export function describeItem(id: number): string;
export function describeItem(item: string | number): string {
  return typeof item === "string" ? `item ${item}` : `item #${item}`;
}
```

#### Phrases

v0 turned a business phrase into the name a property or a method had in code:

```ts title="v0: phrases"
import { camel, convertPhrase, from } from "@autometa/phrases";

convertPhrase("place order", camel); // "placeOrder"
from(customer).byPhrase("first name", camel); // customer.firstName
```

In v1 a step that needs this owns the lookup. A table of the phrases the feature files use is checked by the compiler, and a phrase nobody wrote down is an error at the line that used it:

```ts title="v1: src/customer-fields.ts"
interface Customer {
  firstName: string;
  lastName: string;
}

const fields = {
  "first name": "firstName",
  "last name": "lastName",
} as const satisfies Record<string, keyof Customer>;

export function field(phrase: string): keyof Customer {
  const key = (fields as Record<string, keyof Customer>)[phrase];
  if (key === undefined) {
    throw new Error(`No customer field is called "${phrase}". Known: ${Object.keys(fields).join(", ")}`);
  }
  return key;
}

// field("first name") === "firstName"
```

If the phrases are a fixed set, make that lookup a parameter type, so the Cucumber expression rejects a phrase that is not in the table before the step runs. A `{statusCode}` step has one already: see [Migrating from `@autometa/phrases`](../how-to/http-and-apis/mapped-http-steps.md#migrating-from-autometaphrases).

#### Dates and time differences

v0 had a `Dates` object with shortcuts and phrase parsing, and `Time.diff` for the gap between two dates:

```ts title="v0: dates"
import { Dates, Time } from "@autometa/datetime";

const tomorrow = Dates.tomorrow;
const launch = Dates.fromPhrase("3 weeks from now");
const hours = Time.diff.hours(new Date(), launch);
```

In v1 a date is a `Date`. Keep the one or two helpers a suite really uses next to the steps that use them, and let a step that reads the clock take it from a fixture, so a scenario can fix the time:

```ts title="v1: src/dates.ts"
const DAY_MS = 24 * 60 * 60 * 1000;

export const daysFromNow = (days: number, now: Date = new Date()): Date => new Date(now.getTime() + days * DAY_MS);

export const hoursBetween = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / (60 * 60 * 1000);

const launch = daysFromNow(21); // "3 weeks from now"
const hours = hoursBetween(new Date(), launch);
```

A check that two dates are close is on `ensure`, and needs no subtraction:

```ts title="v1: a step"
import { ensure } from "@autometa/autometa";

ensure(order.createdAt).toBeWithin(new Date(), { seconds: 5 });
ensure(order.shippedAt).toBeAfter(order.createdAt);
```

See [Date matchers](../reference/api/assertions.md#date-and-time-matchers) for the units and the strings it accepts. A project that wants phrases such as "3 weeks from now" can use a date library (`date-fns`, `luxon`) behind a parameter type.

#### Binding `this`

v0 put `@Bind` on a method so that passing it around kept `this`:

```ts title="v0: bind-decorator"
import { Bind } from "@autometa/bind-decorator";

class Till {
  private coins = 0;

  @Bind
  add() {
    this.coins += 1;
  }
}

const { add } = new Till();
add(); // works: this is the Till
```

An arrow-function property does the same with no decorator and no `experimentalDecorators` setting:

```ts title="v1: src/till.ts"
export class Till {
  private coins = 0;

  add = (): void => {
    this.coins += 1;
  };
}

const { add } = new Till();
add(); // works: this is the Till
```

An events listener needs neither: its handlers are called with the listener as `this`. See [Migrating a v0 event subscriber](./v0-event-subscribers.md).

#### Assertions

`@autometa/asserters` narrowed a value or threw an `AutomationError`. Its only users in the repository were `phrases` and `datetime`. `ensure` checks and narrows a value in a step, and a guard you write yourself covers the rest:

```ts title="v0: asserters"
import { assertDefined, assertKey } from "@autometa/asserters";

assertDefined(maybeUser, "user"); // maybeUser is now a User
assertKey(config, "apiKey");
```

```ts title="v1: a step"
import { ensure } from "@autometa/autometa";

ensure(maybeUser).toBeDefined();
ensure(config).toHaveProperty("apiKey");
```

`ensure(x).toBeDefined()` narrows the way `assertDefined` did. Where a helper throws a typed error of your own, write it as a function with an `asserts` return type:

```ts title="v1: src/assert-key.ts"
export function assertKey<T extends object, K extends string>(
  value: T,
  key: K
): asserts value is T & Record<K, unknown> {
  if (!(key in value)) {
    throw new Error(`Expected a key "${key}". Known keys: ${Object.keys(value).join(", ")}`);
  }
}
```

The versions of these packages that are already on npm stay there, and a project that depends on one keeps installing it.

## 2. Configuration

v0 loaded `autometa.config.ts` from Jest's `setupFilesAfterEnv`, and told Autometa where the steps and the `App` were:

```ts title="v0: autometa.config.ts"
import { defineConfig } from "autometa";

defineConfig({
  roots: {
    steps: ["test/steps"],
    app: ["src/app"],
  },
});
```

In v1 the config is a file the CLI and each runner find by themselves (it is no longer a Jest setup file). It exports its definition, and lists the files that make the tree: the root, the `node.ts` of each group and module, and the step files.

```ts title="v1: autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "jest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        counter: { root: "src/groups/counter", modules: ["receipts"] },
      },
    },
  },
});
```

Take `setupFilesAfterEnv` out of `jest.config`, and add the transformer for `.feature` files. [Choose a host](../how-to/running/runners.md) links the Jest, Vitest and Playwright setups.

## 3. App and World become the root, state and fixtures

A v0 project had one `App` and one `World`. In v1 they become the root of the tree, with what the `World` held as state, and what the `App` held as fixtures:

```ts title="v0: src/app/app.ts and world.ts"
import { AppType } from "@autometa/runner";

export class World {
  coins: number;
}

@AppType(World)
export class App {
  constructor(readonly tillClient: TillClient) {}
}
```

```ts title="v1: src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";
import { TillClient } from "./till-client";

export const root = defineSuite({
  // The world: what a scenario remembers. A slot is typed, and empty at the start of every scenario.
  state: { coins: slot<number>() },
  // The app: what a scenario needs. Built on the first read, torn down with the scenario.
  fixtures() {
    return {
      tillClient: ({ cleanup }) => {
        const client = new TillClient();
        cleanup.add("close the till", () => client.close());
        return client;
      },
    };
  },
});
export const { Given, When, Then, Before, After, BeforeAll, AfterAll } = root;
```

There is no `declare module "@autometa/app"` to write: the types of `state` and `app` come from what the node declares.

A project with several apps does not need one `App` that holds them all. Give each its own **group**, and the services of that app become the group's fixtures; see [Monorepos](../how-to/project/monorepos.md).

### Services: `@Fixture` classes become fixtures

v0's `@Fixture()` classes and `Inject.class`, `Inject.factory` and `Inject.value` become entries of `fixtures()`. A fixture is a function that returns the value, and may be `async`:

| v0 | v1 |
| --- | --- |
| `@Fixture()` (cached: one per scenario) | a plain fixture: `till: () => new Till()`, built once per scenario |
| `@Fixture(InjectionScope.Singleton)` (one per feature file) | a wider scope: `fixture(factory, { scope: "feature" })`, or `"worker"` to share it across features |
| `@Fixture(InjectionScope.Transient)` | no direct match: a fixture is one value per scope. Build a new object in the step that needs one |
| `Inject.class(Bar)` | a fixture that reads another: `({ app }) => new Foo(app.bar)` |
| `Inject.value("Hello")` | a fixture that returns the value, or a value in `env` |

See [Fixtures](../guide/suite-tree.md#fixtures) for scopes, `override`, layers and teardown order.

## 4. Steps

A v0 step received the app last, and reached the world through it. A v1 step receives the world, which has `state`, `app`, `ensure` and the rest:

```ts title="v0: test/steps/till.steps.ts"
import { Given } from "@autometa/runner";

Given("the till holds {int} coins", (coins, { world }) => {
  world.coins = coins;
});
```

```ts title="v1: src/suite.ts"
Given("the till holds {int} coins", (coins: number, { state }) => {
  state.coins = coins;       // a number: anything else is a compile error
});
```

- `Given`, `When` and `Then` come from the node whose steps they are (`root`, or a group, or a module), not from `@autometa/runner`.
- Put a step on the lowest node whose features use it. Steps on the root are seen by everyone.
- The expression's parameters come first, and **the world last**. A `function` handler also has the world as `this`, as in Cucumber.js.
- Step files do not have to follow a naming pattern. List them in `roots.steps`.
- **`And` and `But` do not define steps.** Register the definition with `Given`, `When` or `Then`. An `And` or `But` line in a feature already tries every definition, so a definition needs no keyword of its own, and cucumber-js has no `And` or `But` definitions either. A step written `And(...)` or `But(...)` becomes the keyword that fits its meaning:

  ```ts title="before: And(...) or But(...)"
  And("the drawer is empty", (world) => { /* ... */ });
  ```

  ```ts title="v1: src/suite.ts"
  Then("the drawer is empty", ({ app }) => { /* ... */ });
  ```

- **Class and decorator steps are not in 1.0.** `@Binding`, `@Given` and `bindingsTS()` are not part of core. Write the step as a function on a node, as above. Decorators return under the adapter contract, after 1.0; [issue 693](https://github.com/Bendat/autometa/issues/693) tracks it.

## 5. Hooks

v0 hooks had a description as their first argument and received the app. v1 hooks take no description argument (a name is an option, `{ name: "..." }`) and receive the world:

```ts title="v0"
Before("Open the till", (app) => app.tillClient.open());
Setup("Start the services", (app) => { /* once, before any test */ });
Teardown("Stop the services", (app) => { /* once, after all tests */ });
```

```ts title="v1"
Before(({ app }) => app.tillClient.open());
BeforeAll(() => { /* once per worker, before its first scenario */ });
AfterAll(() => { /* once per worker, after its last */ });
// a worker is one test file on Vitest and Jest, the worker process on Playwright, the whole run on standalone
```

`BeforeRun` and `AfterRun` run once per run: everything one command runs. `Setup` and `Teardown` ran once for the whole process, so they become `BeforeRun` and `AfterRun` on the standalone runtime and `BeforeAll` and `AfterAll` on Vitest, Jest and Playwright, where no process is the whole run and the run's hooks are refused with [AM2534](../reference/technical/error-codes.md#am2534). "Once per worker" there is once per test file on Vitest and Jest, and once per worker process on Playwright, which runs every feature file it is given. [Hooks per worker and per run](../guide/suite-tree.md#hooks-per-worker-and-per-run) lists each host.

v0 ran hooks in the order their files were loaded. In v1 a hook belongs to a node. `Before` hooks run lowest `order` first (default `5`), the root's before a group's on equal `order`; `After` hooks run highest `order` first, a group's before the root's on equal `order`. `order` applies across nodes, not only within one. See [Monorepos](../how-to/project/monorepos.md#2-isolate-state-and-fixtures-with-group).

### Outline and Examples hooks

v0's `BeforeScenarioOutline`, `AfterScenarioOutline`, `BeforeExamples` and `AfterExamples` are not in v1. Use `Before` and `After`, and read the row from `scenario.example`. It is `{ index, values }` on a row of a Scenario Outline, and absent on any other scenario. Cells are strings, as written in the table:

```ts title="v1: src/suite.ts"
Before(({ scenario, app }) => {
  if (scenario.example) {
    // Scenario Outline with Examples | size | shots |
    app.till.preset(scenario.example.values["size"]!, Number(scenario.example.values["shots"]));
  }
});
```

`After` reads `scenario.example` the same way, for tear-down of one row.

For set-up that every row shares, use a feature-scoped fixture. Its scope decides sharing and clean-up: it is built once per feature file, the first time something reads it, and its cleanup runs after the feature's last scenario. A fixture is not built until it is read, so when the set-up must happen whether or not a step uses it (what a `BeforeScenarioOutline` hook did), read it in a `BeforeFeature` hook:

```ts title="v1: src/groups/till/node.ts"
export const till = root.group("till", {
  fixtures({ fixture }) {
    return {
      tillSession: fixture(async ({ cleanup }) => {
        const session = await openSession();
        cleanup.add("close the session", () => session.close());
        return session;
      }, { scope: "feature" }),
    };
  },
});

// Opens the session before the feature's first scenario, as the old hook did.
till.BeforeFeature(async ({ app }) => {
  await app.tillSession;
});
```

### What a hook can read, and how things went

A builder hook (the rc `BeforeScenario`, `AfterStep` and the others) was handed `{ world, scope, metadata, log }` and read the feature, the scenario and the step out of `metadata`, and `world.runtime.currentStep` held them inside a step. A v1 hook's world says where it is, and `AfterStep` and `After` are told how it ended:

| In a builder project | In v1 |
| --- | --- |
| `world.runtime.currentStep.feature.name`, `.uri` | `feature.name`, `feature.tags` and `feature.uri` (relative to the project root, `/` separators), on every world of feature scope or narrower. `BeforeFeature` and `AfterFeature` have it |
| `metadata.scenario.name`, `.tags` | `scenario.name`, `scenario.tags` |
| `world.runtime.currentStep.example` (the name, index and values of an outline row) | `scenario.example`, `{ index, values }`: `index` counts from 0 in its `Examples` table, `values` are the cells by header as written. Only on a row of an outline |
| `metadata.step.keyword` and `.text`, `currentStep.step.source` | `step.keyword` (as written, trimmed: `"Given"`, `"And"`, `"*"`, the language's own word, so a `string`), `step.text` and `step.line` (1-based; for an outline row, the step's line in the outline). Step packs have them too |
| `metadata.step.status` in `AfterStep` | `step.status` (`'passed'`, `'failed'`, `'skipped'` or `'pending'`) and `step.error` in `AfterStep`. It runs after a step that failed |
| `metadata.result` in an after-scenario hook | `scenario.status` and `scenario.error` in `After`: the outcome of the `Before` hooks and the steps, the same for every `After` hook |

Compare a status with `'passed'`; do not list the others, because the list grows.

```ts
// the builder
AfterStep(({ metadata }) => {
  if (metadata?.step?.status === "failed") screenshot(metadata.step.text);
});

// v1
AfterStep(async ({ step, attach, app }) => {
  if (step.status === "failed") {
    attach(`${step.keyword} ${step.text}.png`, await app.browser.screenshot());
  }
});
```

**Not carried over.** The step's index in its scenario, the step definition's source (the file and line of the `Given` call), and the outline's and the Examples table's source (their names and lines) are not on the v1 world. `scenario.example` has the row; the outline is the scenario you are in. If you used the definition's source to print where a step was defined, `autometa steps` lists every definition with its source.

## 6. Tables and doc strings

A v0 step asked for an `HTable` (or another table class) by passing it after the callback. In v1 the step declares the table it reads in its options, `{ table: tableOf() }`, and reads `table` from the world, a table with `hashes()`, `rows()`, `rowsHash()` and more. A doc string is declared the same way, `{ docString: docStringOf() }`, and `docString` is an object: `content` is the text and `contentType` is the media type after the opening quotes:

```ts title="v0"
Given("a foo", (table: HTable, app) => {
  const foo = table.get("foo", 0) as number;
}, HTable);
```

```ts title="v1"
Given("a foo", { table: tableOf({ foo: "int", bar: "string", baz: "string" }) }, ({ table }) => {
  const [row] = table.hashes();                     // { foo: 1, bar: "true", baz: "bobby" }
  const foo = row?.foo;                             // a number: the declaration converted it
});
```

With `tableOf()` and no columns every cell is a string; name the columns to have them converted before the step runs. [Authoring](../guide/authoring.md#data-tables) has more.

A step that declares no table has none. This is the change to look for when you port a v0 or release-candidate step that read a table or a doc string without declaring one: the step now fails when its feature gives it data (`AM2302` for a table, `AM2309` for a doc string), and the compiler rejects `table.hashes()` on a step that declares no table. Add the option the message names.

| In v0 or the release candidates | In v1 |
| --- | --- |
| `table` on the world, whatever the step declared | `{ table: tableOf(...) }` in the step's options, and `table` typed by it |
| `table?.hashes() ?? []` for a table that may be missing | `{ table: tableOf().optional() }`, and `table?.hashes() ?? []` |
| `docString` as text (`string \| undefined`) | `{ docString: docStringOf() }`, and `docString.content`; `docString.contentType` for `"""json` |
| `JSON.parse(docString)` | `{ docString: docStringOf.json(Schema) }`, and `docString.value` (parsed and checked) |
| `world.runtime.requireDataTable()` | `{ table: tableOf() }` and `table` |
| `world.runtime.requireTable("horizontal")` | `{ table: tableOf({ ...columns }) }` and `table.hashes()`; `{ transpose: true }` for a vertical table |
| `@DataTableType`, `defineTableType(...)` | `defineTableType(...)` listed in a node's `tableTypes`, named in `{ table: orderLine }` |

## 7. Cucumber expressions

`{int}`, `{float}`, `{word}`, `{string}` and the rest of the [built-in types](../how-to/steps-and-data/cucumber-expressions.md) match as before. A custom type is declared on a node with `defineParameterType`. The v0 extras (`{boolean}`, `{bool}`, `{date}`, `{ordinal}` and `{text}`) are not registered, and [The v0 parameter types](./v0-parameter-types.md) has a definition of each to paste. `{primitive}` is gone, with the reasons and the replacements there too.

The `autometaParameterTypes` preset is removed, and no tree-shaped preset replaces it. Paste the `defineParameterType` definitions you use into `parameterTypes` on the node that needs them. Two pasted types:

```ts title="src/suite.ts"
import { defineParameterType, defineSuite } from "@autometa/autometa";

const colour = defineParameterType({
  name: "colour",
  regexp: /red|green|blue/,
  transformer: (text: string) => text,
});

const size = defineParameterType({
  name: "size",
  regexp: /small|medium|large/,
  transformer: (text: string) => text.toUpperCase(),
});

export const root = defineSuite({ parameterTypes: [colour, size] });
```

A name is unique across the tree, so two types may not share one ([AM2502](../reference/technical/error-codes.md#am2502)).

### A step written as a RegExp

A step whose text is a `RegExp` keeps working, with the same options as an expression step (D-100 1.2). Its groups arrive as strings, then the world, as in Cucumber-JS, with one difference: no parameter type converts a group. Annotate each group as `string` (or `string | undefined` for an optional one), and the world last, as in the v0 step below. A group that should be a number is read with `Number(...)` in the handler, or the step is rewritten with `{int}`:

```ts title="src/steps/checkout.steps.ts"
// Cucumber-JS
Then(/^the total is (\d+) cents$/, function (this: World, cents: string) {
  // ...
});

// v1, on a suite-tree node: the group is a string, then the world
// (`checkout` is the node the step sits on, and `Checkout` is its world: `type Checkout = WorldOf<typeof checkout>`)
Then(/^the total is (\d+) cents$/, (cents: string, world: Checkout) => {
  world.ensure(Number(cents)).toBeGreaterThan(0);
});
```

If the handler is untyped, or its groups are not annotated, the typings report an error at the step, and the message names the text overload. Annotate the groups as above.

A RegExp step that also declares a doc string or a table annotates its world with `StepHandlerWorld<W, O>`, the world the step gets for the options `O` it declares. A hand-written `Checkout & { docString: ... }` would have to match the declaration by hand. Declare the options as a `const` and pass its type (`checkout` as above):

```ts title="src/steps/checkout.steps.ts"
import type { StepHandlerWorld } from "@autometa/autometa";

const { Then, docStringOf } = checkout;
const receiptOptions = { docString: docStringOf() };

Then(/^the receipt has (\d+) lines$/, receiptOptions, (lines: string, world: StepHandlerWorld<Checkout, typeof receiptOptions>) => {
  world.ensure(world.docString.content.split("\n").length).toBe(Number(lines));
});
```

`g` and `y` are refused when the step is registered ([AM2502](../reference/technical/error-codes.md#am2502)): remove the flag. Anchor the pattern with `^` and `$`: a `RegExp` step matches any text that contains a match.

## 8. Run it

```bash
pnpm exec autometa verify            # check the project without running a scenario
pnpm exec autometa run --standalone  # the built-in runtime
pnpm exec jest                       # as before, with the transformer
```

`autometa verify` finds the undefined, ambiguous and out-of-scope steps of a migration before any scenario runs. [Verify your project](../how-to/checking/verify-your-project.md) and [Check your steps](../how-to/checking/check-your-steps.md) explain the report.

### Checking that a line has a definition

A v0 project sometimes asked at run time whether a line matched a definition. The tree has no run-time registry for this. The CLI reads the definitions of the whole project, and it is the check that proves the types are registered on the node. Run `steps --json` on the folder, and read the AM2101 diagnostics:

```bash
pnpm exec autometa steps --json src/groups/till | jq '[.diagnostics[] | select(.code == "AM2101") | {file: .location.file, line: .location.line, step: .details.step}]'
```

A line that no definition matches is a diagnostic with [AM2101](../reference/technical/error-codes.md#am2101). A line that matches has none. The command exits `4` when there is one. A test of a line you expect to be undefined runs the same command and asserts the AM2101 entry. The [check your steps](../how-to/checking/check-your-steps.md#json-for-tools) guide explains the report.

A checklist:

1. The root, and a group and module for each area, exist with `defineSuite`, `.group()` and `.module()`.
2. Every `node.ts` and every step file is matched by `roots.steps`, and each group is in `modules.groups`.
3. `World` properties are `state` slots, and `App` services are fixtures.
4. Steps and hooks import from their node, and take the world.
5. `autometa verify` is green, and the scenarios pass on your runner.

## If you set `reporting.hierarchical` or wrote a reporter

The standalone runtime (`autometa run --standalone`) now prints through [one terminal report](../reference/technical/terminal-output.md): a scenario's block is written when the scenario ends, with the steps, the error under the step that failed, and the log entries. Three things went with the hierarchical reporter it replaced.

**`reporting.hierarchical` is gone.** Its `bufferOutput` setting no longer has anything to do: the report is written as scenarios end, and nothing is held back. The key is now an unknown key, so the config is refused with [AM1004](../reference/technical/error-codes.md#am1004) and the warning names it. Delete it. The one setting the report has is `reporting.terminal.logs`, which says which scenarios show their log entries (`"auto"`, `"all"` or `"failed"`, see [Configuration](../reference/technical/configuration.md)).

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    reporting: {
      // hierarchical: { bufferOutput: false },   // removed
      terminal: { logs: "failed" },
    },
  },
});
```

**`RuntimeReporter` is gone, with the `reporters` option of `runFeatures` that took it.** A reporter was an object with `onSuiteStart`, `onTestEnd` and the like, written against the CLI's own runtime. The same facts are events, and an event listener works on every runner, not only on the standalone one. A listener that told you how each scenario ended is:

```ts title="src/support/report.events.ts"
import { registerTestListener } from "@autometa/autometa/events";

registerTestListener({
  onScenarioCompleted({ event }) {
    const metadata = event.metadata;
    if (metadata?.willBeRetried) {
      return; // an attempt that will be run again is not the end of the scenario
    }
    console.log(`${metadata?.outcome?.status ?? "unknown"}: ${event.scenario.name}`);
  },
});
```

For a report of your own, [`@autometa/messages`](../reference/technical/terminal-output.md#one-result-per-scenario) builds one view of each scenario from the events (`createScenarioViews`), which is what the terminal report itself uses.

**The scopes API's hook `log` is gone.** The hook context of `@autometa/scopes` (the low-level scopes API, not the suite tree) no longer has an optional `log(message)`, and the executor no longer takes a `hookLogger`, so `HookLogEvent` and its related types are removed. The `log` of a suite-tree hook or step (`Before(({ log }) => ...)`) is not affected: it is part of the world, and the terminal report shows its entries under the hook or step that wrote them.

## If you set `test.groupLogging` or `shim`

Both were accepted and never read, so they are removed. Delete them from the config: TypeScript flags them in `defineConfig`, and the config is refused with an unknown-key warning. `test.groupLogging` does nothing, and `shim` (with its `errorCause` key) does nothing; to nest a step's console output under the step, use [`logging.groupSteps`](../reference/technical/configuration.md#logginggroupsteps).

## If you wrote rc builder code

The release candidates of v1 offered a builder: `CucumberRunner.builder()...steps()`. The suite tree replaces it outright, with nothing between, and the builder is removed: `CucumberRunner`, `@autometa/project/rc` and the builder's other exports are gone from the packages, and a project that still imports them fails to import. There is no compatibility layer and no deprecation period, so migrate in one pass, before you move to a release without the builder. The error codes only the builder could raise are retired: [AM2503](../reference/technical/error-codes.md#am2503) (a project that mixed the builder with a tree), [AM2105](../reference/technical/error-codes.md#am2105) (a step file registered on another group's environment) and [AM2112](../reference/technical/error-codes.md#am2112) (no steps environment for a group). A group or module in `modules.groups` that the tree gives no node is now an empty node, and the plan warns with [AM2532](../reference/technical/error-codes.md#am2532). Most calls have a direct equivalent:

| Builder | Suite tree |
| --- | --- |
| `CucumberRunner.builder()...steps()`, exported as `stepsEnvironment` | `defineSuite({ ... })`, exported as `root`, and `export const { Given, When, Then } = root` |
| `.withWorld(factory)` | `state: { name: slot<T>() }` on the node, read and written as `state.name` |
| `process.env.NAME` read in a project file, at load (warned as [AM1102](../reference/technical/error-codes.md#am1102)) | `env: defineEnv({ NAME: e.url().default(...) })` on the node, read as `env.NAME` in a step, hook or fixture. The value comes from the process environment or a `.env` file, parsed and typed, and a missing or bad value fails the first step that needs it ([AM2524](../reference/technical/error-codes.md#am2524)) |
| `.app(App.compositionRoot(...))` | `fixtures() { return { ... } }`, read as `app.name` |
| `.parameterTypes([...])` and `.expressionMap<T>()` | `parameterTypes: [defineParameterType({ name, regexp, transformer })]`, with the types inferred |
| A parameter type's `transform: (value, { world }) => ...` that read the world | Not available: a transformer receives the matched text and nothing else ([What a transformer gets](../reference/api/suite-tree-api.md#what-a-transformer-gets)). A check that compared the value with the scenario's state (is this beverage in the region the scenario chose?) moves into the step that takes the type, where the world is |
| `autometaParameterTypes` (the preset of parameter types) | Removed, with no tree-shaped preset. Paste the `defineParameterType` definitions you use, as in [Cucumber expressions](../how-to/steps-and-data/cucumber-expressions.md#define-the-types-you-need) |
| `useForSnippets` and `preferForRegexpMatch` on a parameter type | Not options in 1.0: a definition takes `name`, `regexp` and `transformer`, and any other key is refused ([AM2502](../reference/technical/error-codes.md#am2502)). Adding them after 1.0 is additive, and [issue 692](https://github.com/Bendat/autometa/issues/692) tracks it |
| Several runners, or several roots, in one process | One root per project. A second `defineSuite()` from another file is an error ([AM2533](../reference/technical/error-codes.md#am2533), a load error, exit code 3). A second project or profile runs in its own process |
| `.assertionPlugins({ ... })` and `ensure` from the environment | `assertions: { matchers, facets, mode }` on a node, and `ensure` from the world. See [Assertion plugins](../how-to/assertions/assertion-plugins.md) |
| An assertion plugin, `({ ensure, isNot }) => (world) => facet` | `defineFacet(({ ensure, isNot, world }) => facet)`, declared as `assertions: { facets: { name: facet } }`. The context is the same, and `world` is the running step's, so a plugin that read the world needs no stand-in. Annotate the context with what it needs: `FacetContext<{ app: { client: Client } }>`. A plain object in `facets` is [AM2502](../reference/technical/error-codes.md#am2502) |
| `hasStatusNot(...)` and other `...Not` methods of a plugin | Delete them. `ensure.not.<facet>.hasStatus(...)` runs the facet with `isNot: true` and its `ensure` negated. See [Facets](../how-to/assertions/assertion-plugins.md#facets-a-namespace-of-assertions) |
| `baseRunner.group("x")` | `root.group("x", { ... })` |
| `.extendWorld<T>(...)` and `.extendApp(...)` | the group's own `state` and `fixtures` |
| `.derivable()` and `.fork()` | Not needed: a node inherits from its parent |
| `createRunnerBuilder`, `createDecoratorRunner`, `createGlobalRunner`, `getGlobalRunner` and the other global-runner helpers, `getCurrentRunnerSteps`, `WORLD_TOKEN` and `App` from `@autometa/runner` | Removed with the builder. `@autometa/runner` keeps `createRunner`, the runner context and parameter registry, and `coordinateRunnerFeature`, which the executor and the runner adapters use |
| `getWorld()` and `tryGetWorld()` from `@autometa/autometa` | Removed. A helper that is not handed the world imports the root and calls `root.current()`: it is typed, and it is the world the step received. See [`current()`](../reference/api/suite-tree-api.md#current) |
| `@autometa/project/rc`, the collector for builder environments | Removed. `@autometa/project/tree` collects a suite tree's definitions, and `loadProject` does it for you |
| `autometa({ legacy: true })` and `AUTOMETA_VITEST_LEGACY`, `AUTOMETA_JEST_LEGACY`, `AUTOMETA_PLAYWRIGHT_LEGACY` and `AUTOMETA_STANDALONE_LEGACY` | Removed with the code they chose. Each runner uses the project model |
| `BeforeScenario` and `AfterScenario` | `Before` and `After` |
| `BeforeFeature`, `AfterFeature`, `BeforeStep`, `AfterStep` | The same names, on a node |
| `BeforeRule` and `AfterRule` | The same names, on a node. They run once for each `Rule:` of a feature file, after `BeforeFeature` and before `AfterFeature`, and never for a scenario outside a rule. The world is the feature's plus `rule` (`name` and `tags`), with no `state` and no `scenario`. See [Hooks for a rule](../concepts/lifecycle-and-scopes.md#hooks-for-a-rule) |
| `BeforeScenario("warm cache", fn)`: a hook's name as its first argument | `Before({ name: "warm cache" }, fn)`. The name is an option: a string first is refused ([AM2502](../reference/technical/error-codes.md#am2502)), and a failure names the hook as `Before hook "warm cache" (file:line)` |
| `BeforeScenario("flush", fn, { timeout: 5000 })` and a hook's `timeout` as `{ duration: 5, unit: "s" }` or `[5, "s"]` | `After({ name: "flush", timeout: "5s" }, fn)`. `timeout` is milliseconds or a duration string (`'500ms'`, `'30s'`, `'2m'`, `'1h'`) on every hook; the object and tuple forms are refused ([AM2502](../reference/technical/error-codes.md#am2502)): write `'5s'` or `5000` |
| A step with `timeout: { duration: 5, unit: "s" }` (or a tuple) | `{ timeout: "5s" }` or `{ timeout: 5000 }`. A step's `timeout` takes milliseconds or a duration string, and zero, a negative number or a malformed string such as `'30sec'` is refused when the step is registered |
| `runtimeAssertionsPlugin`, and `ensure.runtime.hasTable(...)` to require a step's table | Not needed: `{ table: tableOf(...) }` declares the table, and a feature that gives the step none fails it with [AM2301](../reference/technical/error-codes.md#am2301) before the handler runs |
| `world.runtime.requireDataTable()` and `world.runtime.getDocstring()` | `{ table: tableOf() }` and `{ docString: docStringOf() }` in the step's options, and `table` and `docString` on the world |
| `tableOf(...)` and `docStringOf(...)` in a step's options | The same options on a tree step. `tableOf` and `docStringOf` are members of the node, typed with its parameter types |
| `world.runtime.currentStep` (feature, scenario, example row, step) and a hook's `metadata` | `feature`, `scenario` (with `example`) and `step` (with `keyword` and `line`) on the world; `step.status` and `step.error` in `AfterStep`, `scenario.status` and `scenario.error` in `After`. See [What a hook can read](#what-a-hook-can-read-and-how-things-went) |
| `Pending("reason")` as a step | `skip("reason")` from the world |
| `@Binding`, `@Given` and the DI decorators | Not in 1.0, and not part of core. Write the step as a function on a node. Decorators return under the adapter contract, after 1.0: [issue 693](https://github.com/Bendat/autometa/issues/693) |
| `bindingsTS()` | Not in 1.0, with the decorators it reads. See the row above |
| `roots.app` and `roots.parameterTypes` in the config | Not needed: the node files in `roots.steps` declare them |
| `stepsEnvironment` as the entry point of `roots.steps` | The root, each `node.ts` and each step file in `roots.steps` |
| A step with a `tags` option | Not in the tree: a step takes `timeout`, `table`, `transpose` and `docString`, and registering `tags` throws [AM2502](../reference/technical/error-codes.md#am2502). Put the step on the group or module whose features use it, or use a hook with `tags` |

A hook that had an `order` keeps it: `Before({ order: 1 }, ...)`.

## The builder of 1.0

`@autometa/dto-builder` has one new shape, and the old one is removed with nothing in its place: no alias, no shim, no deprecation period. v0 made a builder from a decorated class (`Builder(UserDto)`), and the release candidates from `DtoBuilder.forInterface` and `DtoBuilder.forClass`. 1.0 has `Builder.of<T>(defaults)`, which returns a class, and three members, `with`, `edit` and `build`. The package name and the `@autometa/autometa/dto` subpath stay, and `Builder` is also on `@autometa/autometa`. [Builder](../reference/api/dto-builder.md) is the reference.

The change is in what a builder holds. The defaults are **one whole valid value, as data**, checked against the type, and a scenario states what differs. The result of `build()` is plain data, never a class instance, and nothing in the builder validates.

### From v0

```ts title="v0"
import { DTO, Builder } from "@autometa/dto-builder";

class UserDto {
  id!: number;
  @DTO.value("anonymous") name!: string;
  @DTO.dto(AddressDto) address!: AddressDto;
  @DTO.date() createdAt!: Date;
}

const UserDtoBuilder = Builder(UserDto);
const user = new UserDtoBuilder().id(1).name("bob").build();
```

```ts
// 1.0
import { Builder } from "@autometa/autometa";

interface User {
  id: number;
  name: string;
  address: { street: string };
  createdAt: Date;
}

class UserBuilder extends Builder.of<User>({
  id: () => nextUserId(),
  name: "anonymous",
  address: { street: "Main St" },
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}) {}

const user = new UserBuilder().with({ id: 1, name: "bob" }).build();
```

| In v0 | In 1.0 |
| --- | --- |
| `Builder(UserDto)`, and `extends DTO<IUser>` to avoid repeating a contract | `Builder.of<User>(defaults)`, with `User` an interface or a type. The defaults are a whole `User`, so there is nothing to repeat |
| `@DTO.value(x)`, `@Property(x)` | The value in the defaults |
| `@DTO.factory(() => x)` | A function in the defaults: `id: () => nextUserId()`, run once for each builder |
| `@DTO.dto(AddressDto)` | The nested object in the defaults, `address: { street: "Main St" }`; change it with `edit` |
| `@DTO.date(...)` | A `Date` in the defaults |
| `new Builder().id(1).name("bob")` | `new UserBuilder().with({ id: 1, name: "bob" })`. A wrong type is a compile error, as it was |
| `build()` returns an instance of the class, so `instanceof` holds | `build()` returns plain data. A class takes it in its constructor: `new UserAccount(builder.build())` |
| `reflect-metadata` and `experimentalDecorators` for the builder | Not needed. There are no decorators |

### From the release candidates

| Release candidate | 1.0 |
| --- | --- |
| `DtoBuilder.forInterface<T>({ defaults, validator })` | `Builder.of<T>(defaults)`. Every required field of `T` is given, so the defaults are a whole valid value. The validator is your own function (below) |
| `DtoBuilder.forClass(Ctor, ...)` and the decorators `DTO.value`, `DTO.factory`, `DTO.dto`, `DTO.date`, `Property`, `DefaultValueDecorators`, `DtoDecoratorError` | Removed. The defaults are data in `Builder.of<T>(...)`, and a class takes `build()`'s result. The retired codes [AM3201](../reference/technical/error-codes.md#am3201) and [AM3202](../reference/technical/error-codes.md#am3202) are not raised any more |
| `factory.create()` | `new UserBuilder()`. The seed replaces `fromRaw` and `from`: `new UserBuilder(existing)` |
| `factory.default()`, `defaultSync()` | `new UserBuilder().build()` |
| `.name("x")`, `.set("name", "x")`, `.assign("name", "x")` | `.with({ name: "x" })` |
| `.items((editor) => editor.append(x))`, `.append("items", x)` | `.edit((draft) => { draft.items.push(x); })` |
| `.items((editor) => editor.prepend(x))`, `insert`, `remove`, `map`, `sort`, `clear` and the rest of the array editor | The array method on the draft: `draft.items.unshift(x)`, `splice`, `filter`, `sort` in plain JavaScript |
| `.merge("profile", { active: true })`, `.profile((nested) => nested.active(true))` | `.edit((draft) => { draft.profile.active = true; })`, or `.with({ profile: { ...current, active: true } })` |
| `.update("tags", (tags) => ...)` | `.edit((draft) => { draft.tags = ...; })` |
| `.attach("metadata", "traceId", "abc")`, `.get(key)`, `.derive()` | `edit` for the first. For the second, read `build()`. A builder is immutable, so `derive()` is not needed: every call already returns a new one |
| `.extend({ methods: { ... } })` | A subclass: `class UserBuilder extends Builder.of<User>(...) { admin() { return this.with({ role: "admin" }); } }`. A method returns `this.with(...)` or `this.edit(...)`, so it keeps its type |
| `.extend({ validator })`, `{ validator }`, `skipValidation` | Removed. Validate with your own function or schema on the built value: `assertValid(builder.build())`. Nothing is skipped, because nothing runs |
| `build()` returning `MaybePromise<T>`, `buildSync()` | `build()`, synchronous, returns `T`. There is no `buildSync` |
| Async defaults or an async validator | Not in 1.0. A default is data or a synchronous function. Await your own call, then pass its result to `with` |
| A builder over a type with a function field, or a class with methods | Not allowed: `Builder.of<T>` is a compile error when `T` has a function-valued field at any depth. Build the data, then pass it to your class |
| `Symbol.metadata` defined as a side effect of importing the package | No longer. The package defines no global. A project that used decorators from another library and relied on that must polyfill `Symbol.metadata` itself |

Two things are different in kind. A builder no longer checks the value it builds, so a scenario that tested a validator now calls the validator itself, on the result of `build()`. And a builder cannot hold a value that `structuredClone` cannot copy, so a function or a class instance with methods cannot be a default: the compiler says so when `T` is known, and an error with a code names the field when it is not ([AM3203](../reference/technical/error-codes.md#am3203) and [AM3204](../reference/technical/error-codes.md#am3204)).

## `@failing`, `@fails` and `.failing` become quarantine entries

Before 1.0, `@failing` and `@fails` inverted the result: a failing scenario passed, so a broken scenario looked green. In 1.0 they are plain tags and do nothing. A scenario that carries one runs and reports what it does, and a failure fails the run. The `failing` mode is gone with them: `.failing` is no longer on `Scenario`, `Feature`, `Rule`, steps or hooks, and `test.failing` and `test.fails` are not used.

Replace a known failure with an entry in [`autometa.quarantine.json`](../reference/technical/quarantine.md) that names the scenario, with a reason, an owner and the day it began. A tag is removed; the entry takes its place:

```gherkin
# Before
@failing
Scenario: Declined card shows an error

# After: the tag is gone, and the scenario runs
Scenario: Declined card shows an error
```

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/payments.feature",
      "scenario": "Declined card shows an error",
      "reason": "The payment provider answers 500 for declined cards",
      "owner": "payments-team",
      "since": "2026-12-13"
    }
  ]
}
```

A `.failing(...)` in code is the same change: write the scenario with its plain form, and add the entry.

```ts title="before"
scenario.failing("Declined card shows an error", () => { /* ... */ });
```

```ts title="after: the same scenario, plus the entry in autometa.quarantine.json"
scenario("Declined card shows an error", () => { /* ... */ });
```

For a tag on a feature or a rule, add an entry for each scenario under it. `autometa verify` and the preflight of `autometa run` warn about each tag left behind, with the code [AM2402](../reference/technical/error-codes.md#am2402) and the entry to write. There is no codemod yet that writes the entries for you.

## Errors with a code

Every diagnostic is one error class, `DiagnosticError` from `@autometa/errors`, with one message form, `AM2507: text`, and `detail` (the text without the code) and `docs` (the code's section of the [error codes](../reference/technical/error-codes.md#what-an-error-carries)). The release candidates wrote the code in several ways. A project that matches an error by its message, or by `instanceof`, changes in these places:

| In the release candidates | In 1.0 |
| --- | --- |
| `AM1005 Unknown environment "x". ...` (the message of an unknown environment, and what the CLI printed) | The message is `AM1005: Unknown environment "x". ...`, and the CLI prints `AM1005 error: Unknown environment "x". ...` with a line `See <the code's section>` after it. The error is a `DiagnosticError` with exit code `2` |
| `AM1206 error: Invalid tag expression ...`, and the same `AM#### error: text` form in the message of `ChangedError` (AM1017), `FormatOptionError` (AM1012), `StepLoadError` (AM1109) and the plain errors for AM1016, AM1019 and AM1020 | The message is `AM1206: Invalid tag expression ...`. The CLI prints `AM1206 error: ...` as before, with the `See` line after it. Match `error.code`, or `error.detail` for the text without the code |
| An error without a code in its message: `IntrospectionGuardError` (AM1108), the detectors' errors (AM1101 to AM1105) | The message starts with the code: `AM1108: Building the http fixture needs a running scenario ...` |
| `@autometa/cli`'s `AM4412 @autometa/openapi is not installed. ...` | `AM4412: @autometa/openapi is not installed. ...`, printed as `AM4412 error: ...` and the `See` line |
| `@autometa/config`'s `AM4416 openapi.specs.a has no "source". ...` and `AM4417 The OpenAPI specs ...`, plain errors with a `code` assigned | `DiagnosticError`s with exit code `2`: the message is `AM4416: openapi.specs.a has no "source". ...`, and the CLI prints `AM4416 error: ...` (with the config file added) and the `See` line |
| The descriptive codes `AUTOMETA_INVALID_DURATION`, `AUTOMETA_DEPRECATED_TAG_FAILING` and `_FAILS`, `AUTOMETA_LISTENER_FAILED`, `AUTOMETA_SKIPPED_EVENTS_FAILED`, `AUTOMETA_COLLECTION_REPORT_FAILED`, `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`, `AUTOMETA_MESSAGES_FINISH_FAILED`, `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET` and `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`, in `error.code`, in `warning.code` of a Node warning, and in the warning's text | [AM1007](../reference/technical/error-codes.md#am1007), [AM2402](../reference/technical/error-codes.md#am2402) (both tags), [AM3101](../reference/technical/error-codes.md#am3101), [AM3102](../reference/technical/error-codes.md#am3102), [AM3103](../reference/technical/error-codes.md#am3103), [AM3105](../reference/technical/error-codes.md#am3105), [AM3106](../reference/technical/error-codes.md#am3106), [AM3201](../reference/technical/error-codes.md#am3201) and [AM3202](../reference/technical/error-codes.md#am3202). The warnings keep their text. There is one family of codes now; the old sections stay in the reference as retired |
| `InvalidDurationError` (`@autometa/executor`) and `DtoDecoratorError` (`@autometa/dto-builder`) are `TypeError`s | They are `DiagnosticError`s, so `instanceof TypeError` is false. Catch them with `isDiagnosticError(error)` and `error.code`, or `instanceof` the class. The message starts with the code: `AM1007: Timeout "30sec" ...` |
| `ProjectError.isProjectError(error)`, which was `instanceof ProjectError` | Answered by shape: a coded error with a list of findings (`diagnostics`). It holds for an error built by another copy of the package, and for a `PreflightError` |
| Telling an Autometa error from any other by `instanceof`, or by `error.code.startsWith("AM")` | `isDiagnosticError(error)` from `@autometa/errors`: an `Error` whose `code` is `AM` and four digits. It holds between the copies of a package that an ES module and a CommonJS one each load, where `instanceof` does not |
| A project that printed an error of its own, as `console.error(error.message)` | Use `formatDiagnosticError(error)` from `@autometa/errors`, which gives the lines the CLI prints, or print `error.message` and `error.docs` |
| `@autometa/playwright-loader`: a plain `Error` for AM1020 with no exit code | A `DiagnosticError` with `code: "AM1020"` and exit code `2` |
| `@autometa/playwright-executor` and `@autometa/playwright-loader` accepted `@playwright/test` `^1.40.0`, and ran a scenario as one test with no steps | They need `@playwright/test` `^1.51.0`. A step, a hook and a retry are `test.step`s at their line in the feature or their source, so the HTML report and the trace viewer show the scenario. See [Playwright](../how-to/running/runners.md) |

## HTTP assertions

The release candidates' HTTP assertions are removed, with no alias. The HTTP matchers are on the node that has `httpClient()`, and a step asserts with `ensure(res)`. A list of two statuses now means "any of these", so the old range `[200, 299]` is written `"2xx"` or `">=200"`.

| RC | 1.0 |
|---|---|
| `@autometa/core`, the release candidates' package | `@autometa/autometa`. It was renamed: the same code, the same `autometa` command, and its root now exports everything `@autometa/http` and `@autometa/http/runner` do (`HTTP`, `HTTPError`, `httpClient`, `httpMatchers` and the rest) |
| HTTP names imported from `@autometa/http` or `@autometa/http/runner` | still work, and so does the root: `import { HTTP, httpClient } from "@autometa/autometa"`. The step packs are `@autometa/autometa/http/steps` |
| `createAxiosTransport`, and the `AxiosLike`, `AxiosRequestConfigLike` and `AxiosResponseLike` types, from `@autometa/http` or `@autometa/autometa` | not shipped. Copy the recipe from [Transports](../reference/api/http-client.md#transports) into the project, and import `createAxiosTransport` from that file. Fetch is the transport that ships |
| `ensureHttp(res).X()`, `ensureHttp(res, { label })` | `ensure(res).X()`, `ensure(res, { label })`, on a node with `httpClient()` or `...httpMatchers` |
| `ensureHttp(res, { negated: true })`, `ensure.not.http(res)` | `ensure(res).not` |
| `ensure.http(res).X()`, `httpAssertionsPlugin()` | `ensure(res).X()`; nothing to register |
| `ensure.http.last(filter)` | unchanged, on a node with `httpClient()` |
| `toHaveStatus([200, 299])` (a range) | `toHaveStatus("2xx")`. **A list now means "any of".** |
| `toHaveStatus({ min, max })`, `toHaveStatus((s) => ...)` | a class or comparison (`">=200"`), or assert on `res.status` |
| `fromHttpResponse(res)`, `fromFetchResponse(res, data)` | pass the response itself |
| `HttpEnsureChain`, `StatusExpectation` | no chain type to name; `ExpectedStatus` |
| a matcher of your own named `toHaveStatus` (or another brought name) below a node with the client | rename it |

## A `Given` request must succeed

The release candidates stored the answer of a mapped action reached through `Given` and checked nothing, so setup that was answered `500` failed at a later check, or not at all. It now fails at the `Given` line, with the exchange, when the answer is outside the action's `succeeds` statuses (`2xx` by default). An `And` or `But` after a `Given` counts, including for an action that declares no `keyword`.

A `Given` that is expected to be refused now says so:

```ts title="before"
"the cafe has already turned down {string}": {
  args: ["drink"], keyword: "Given", request: "POST /orders", body: { drink: "#(drink)" }, storeAs: "order",
},
```

```ts title="after"
"the cafe has already turned down {string}": {
  args: ["drink"], keyword: "Given", request: "POST /orders", body: { drink: "#(drink)" }, storeAs: "order",
  mustSucceed: false,
},
```

A request made through `When` is as it was. See [a request as setup](../how-to/http-and-apis/mapped-http-steps.md#a-request-as-setup).

## HTTP response bodies

The release candidates read a response body by trying JSON first, and a body that was not JSON failed unless the client said `allowPlainText(true)`. 1.0 reads a body by its `Content-Type`, as the web does, so what a server says it sent is what you get, and a text body needs no switch.

| RC | 1.0 |
| --- | --- |
| `http.allowPlainText(true)`, `http.sharedAllowPlainText(true)` | Removed, with no alias: delete the call. A text response is always readable. It was a switch for a question the `Content-Type` answers, and with it on, a text `123` became the number `123` and a text `true` the boolean `true`: a guess about what the server meant. Now a `text/plain` `123` is the string `"123"` |
| A JSON body sent as `text/plain` or with no `Content-Type`, which parsed because JSON was tried first | A string. Say that the body is JSON on the request, `.parseAs("json")`, or once on the client, `.sharedParseAs("json")`. Better, fix the server's `Content-Type` |
| An HTML error page (a `502` from a gateway) that failed with `Could not parse response as JSON and plain text responses are disabled` | A string, when the page says `text/html`. When the gateway kept `application/json`, the page is still text: a non-success status keeps its body as text, so a `502` is a `502` (refused by `throwOnServerError`, retried by the default 5xx rule) with the page in `response.data`. [`AM4110`](../reference/technical/error-codes.md#am4110) is for a success status whose body is not JSON |
| An image or a file, read as text and garbled | A `Uint8Array` for any type that is not JSON or text (`image/png`, `application/pdf`, `application/octet-stream`) |
| A response with no `Content-Type` whose body was `123` or `true`, read as a number or a boolean | The string `"123"`. With no `Content-Type` a body is a string when it is valid UTF-8, and a `Uint8Array` when it is not |
| The body of a `204` or an empty response, `null` or `undefined` depending on the transport | `undefined` for a `204`, `205`, `304`, a `HEAD` and an empty body |
| `transformResponse(allowPlainText, data)` | `transformResponse(data, { status, method, headers, parseAs })` |
| A custom transport that read the body as text, or an axios instance that parsed JSON itself | Hand over bytes (`responseType: "arraybuffer"` for axios; the [recipe](../reference/api/http-client.md#transports) does), so the client reads them by the type. A transport that hands over a decoded string or an already parsed object still works: the string is taken as the text, and the object as the parsed body |

Where a step compared a JSON payload with a body that is now text or bytes, the check fails with the kind of body in the message. See [Reading the body: by Content-Type](../reference/api/http-client.md#reading-the-body-by-content-type).
