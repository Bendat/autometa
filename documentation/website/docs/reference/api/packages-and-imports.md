---
title: "API Reference"
sidebar_label: "Packages and imports"
description: "A map of the functions you import to build a suite tree, and where each one is documented."
slug: /reference/api/packages-and-imports
---

# API Reference

A project is a **suite tree**: a root, groups under it and modules under those. You make the nodes with `defineSuite` and declare steps, hooks, state, fixtures, environment variables and step packs on them. This page is the map of the functions you import. [Suite tree: reference](./suite-tree-api.md) has every signature, option and error, and [Write a project as a suite tree](../../guide/suite-tree.md) builds one from nothing.

| You import | From | Use |
| --- | --- | --- |
| `defineSuite`, `defineParameterType`, `defineMatcher`, `slot`, `response`, `fixture`, `override`, `packageFixture`, `defineEnv`, `e`, `defineStepPack`, `need` and the node types | `@autometa/autometa` | the nodes and what they declare |
| `httpClient`, `httpMatchers`, `capturePlugin` | `@autometa/autometa` | the client as a package fixture, see [HTTP client](./http-client.md) |
| `HTTP` and the HTTP errors | `@autometa/autometa` | the client and its failures |
| `projectRoot`, `fromProject` | `@autometa/autometa` | the project's folder, see [The project's folder](#the-projects-folder) |
| `defineConfig` | `@autometa/autometa/config` | `autometa.config.ts` |
| `Given`, `When`, `Then`, `Before`, `After` and the other hooks, `state`, `current` | a node (`const { Given, When, Then } = root`) | the steps and hooks of that node |
| `DtoBuilder` | `@autometa/autometa/dto` or `@autometa/dto-builder` | test data |

## Nodes

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();
export const { Given, When, Then } = root;
```

`defineSuite(declaration?)` returns the root. `root.group("api")` returns a group and `group.module("orders")` a module. Each is frozen and holds the step and hook functions of that node.

```ts title="src/groups/api/node.ts"
import { root } from "../../suite";

export const api = root.group("api");
export const orders = api.module("orders");
export const { Given, When, Then } = orders;
```

A step on a node is visible to the features of that node and the nodes below it; the nearest node wins when two have the same text. The config's `modules.groups` says where each group's folder is (see [Monorepos](../../how-to/project/monorepos.md)). What a declaration can hold is in [What a declaration can hold](./suite-tree-api.md#what-a-declaration-can-hold).

## Steps and hooks

```ts
Given("a {drink} order", (drink: string, { ensure }) => { /* ... */ });
When("the order is sent", { timeout: 5000 }, async () => { /* ... */ });
Then("the order is ready", function () { this.log("ready"); });

Before({ tags: "@cafe", order: 10 }, ({ state }) => { /* ... */ });
After(({ cleanup }) => { /* ... */ });
```

A handler gets the expression's parameters in order, then the world; `this` is the world too. `Before` hooks run lowest `order` first and `After` hooks highest first; on equal `order` `Before` runs root, group, module and `After` runs module, group, root. The hooks are `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun`. See [Steps](./suite-tree-api.md#steps), [Hooks](./suite-tree-api.md#hooks) and [Hooks & Lifecycle](../../concepts/lifecycle-and-scopes.md).

## The world

Every step and hook receives the world. It holds `ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `ready`, `scenario`, `step`, `table` and `docString`, and on a node that declares them `state`, `env`, `app` and the package fixtures such as `http`. The table of members is [The world](./suite-tree-api.md#the-world).

A helper that is not handed the world reads the running step's with the node's `current()`:

```ts title="src/support/clock.ts"
import { root } from "../suite";

export const logNow = (): void => root.current().log("at the till");
```

It is for code that a step or a hook calls. A fixture's factory uses the world it is handed. A group's `current()` answers that group's steps and those of the nodes below it; the root's answers every step.

## Parameter types and matchers

```ts
import { defineMatcher, defineParameterType, defineSuite } from "@autometa/autometa";

const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text,
});

const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: ["espresso", "latte", "cortado"].includes(actual) }),
});

export const root = defineSuite({
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu } },
});
```

`{drink}` now works in the expressions of the root and every node below it, and `ensure(name).toBeOnTheMenu()` and `is.toBeOnTheMenu()` work in their steps. See [`defineParameterType`](./suite-tree-api.md#defineparametertype), [`defineMatcher`](./suite-tree-api.md#definematcher) and, for the built-in types and the v0 types you paste onto a node, [Cucumber Expressions](../../how-to/steps-and-data/cucumber-expressions.md).

## State

```ts
import { defineSuite, response, slot } from "@autometa/autometa";

export const root = defineSuite({
  state: { placed: response<PlacedOrder>("Place Order"), tip: slot<number>() },
});
```

A slot holds one value of a scenario and starts empty. A step reads and writes it as `state.tip`; reading it before anything set it is [AM2507](../technical/error-codes.md#am2507). See [State](./suite-tree-api.md#state).

## Fixtures

```ts
export const cafe = root.group("cafe", {
  fixtures({ fixture, override, layers }) {
    return {
      till: () => new Till(),                                     // one per scenario
      menu: fixture(() => loadMenu(), { scope: "worker" }),       // one per worker: a test file on Vitest and Jest, the worker process on Playwright
    };
  },
});
```

A fixture is a value a node builds for the steps and hooks beneath it, in the scope you give it (`run`, `worker`, `feature` or `scenario`), and tears down when the scope ends. `override(...)` replaces an inherited one, `layers(...)` lets one read another declared above it, and `packageFixture(...)` puts a fixture at the top of the world, as `httpClient` does for `http`. See [Fixtures](./suite-tree-api.md#fixtures).

## Environment variables

```ts
import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({
    CAFE_URL: e.url().optional(),
    CAFE_API_KEY: e.string().secret().default("demo-cafe-key"),
  }),
});
```

`world.env` is typed from the declaration. A node can make an optional key required for itself and its children, and `requires` skips the scenarios of a node whose keys the profile does not set. See [Env and requires](./suite-tree-api.md#env-and-requires).

## Step packs

`defineStepPack(name, { requires, state }, register)` makes steps that several nodes (or several projects) share; a node lists the pack in `use`. See [Step packs](./suite-tree-api.md#step-packs), and [HTTP step declarations and built-in steps](./http-steps.md) for the pack that ships with `@autometa/http`.

## Configuration

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features", "src/groups"], steps: ["src/suite.ts", "src/groups/**/node.ts"] },
  },
});
```

See [Configuration](../technical/configuration.md).

## The project's folder

Two functions find the folder that holds `autometa.config.ts`, so a step file can read a file that sits in the project: a fixture, a spec, a seed. They answer the same on the standalone runtime, Vitest, Jest and Playwright, whatever folder the command was started from. Nothing else gives you that: `import.meta.url` is a syntax error under Jest's CommonJS, `__dirname` is not defined under Playwright's ES modules and points into a cache folder on the standalone runtime, and `process.cwd()` is wherever you typed the command. Autometa records the folder before it imports your step files, so the functions work while a step file loads, in a hook and in a step.

```ts title="src/menu.ts"
import { readFileSync } from "node:fs";
import { fromProject, projectRoot } from "@autometa/autometa";

export const menu = JSON.parse(readFileSync(fromProject("data/menu.json"), "utf8")) as { drinks: string[] };

export const where = projectRoot(); // the folder of autometa.config.ts, as an absolute path
```

| Function | Returns |
| --- | --- |
| `projectRoot(): string` | The project's folder as an absolute path, in the platform's own form (backslashes on Windows). |
| `fromProject(...segments: string[]): string` | The segments resolved against the project's folder with `path.resolve`. `fromProject("data", "menu.json")` and `fromProject("data/menu.json")` are the same path, an absolute segment is taken as it is, and no segments is the folder itself. |

**Errors.** Both throw [AM1111](../technical/error-codes.md#am1111) when they are called before Autometa has recorded the folder, that is outside a run: from a script you start with `node`, or from a test that Autometa does not load.

**Limits.** They name the folder, not the file's existence: `fromProject("data/menu.json")` is a path whether or not the file is there. The folder is the one process-wide answer for the run: a process that loads two projects one after another is told about the one it loaded last. [Read a file from the project's folder](../../how-to/project/read-a-project-file.md) shows the task on each host.

## DtoBuilder

`DtoBuilder` provides a fluent interface for creating test data objects (DTOs) with default values and overrides.

### `DtoBuilder.forInterface<T>(options)`

Creates a builder factory for an interface.

- **options**:
  - `defaults`: An object defining default values or factories for properties.

```ts
import { DtoBuilder } from "@autometa/autometa";

interface User {
  id: string;
  name: string;
}

const userBuilder = DtoBuilder.forInterface<User>({
  defaults: {
    id: () => crypto.randomUUID(),
    name: "Anonymous",
  },
});

const user = userBuilder.create().name("Alice").build();
```

### `DtoBuilder.forClass(constructor, options)`

Creates a builder factory for a class. It respects the `@DTO.*` / `@Property` field decorators on the class (standard decorators, or legacy ones with `experimentalDecorators`) and any `defaults` passed in `options`. See [Property Decorators](./dto-builder.md#property-decorators).

- **constructor**: The class constructor.
- **options**: Same as `forInterface`.

```ts
class User {
  id: string;
  name: string;
}

const userBuilder = DtoBuilder.forClass(User);
```

## ensure

`ensure` is the entry point for assertions. A step takes it from the world, so it carries the matchers and facets of the step's node:

```ts
Then("the order is ready", ({ ensure, state }) => {
  ensure(state.order.status).toBe("ready");
});
```

`@autometa/autometa` also exports a plain `ensure` for code that has no world. The matchers are listed in [Assertions](./assertions.md).

## Step data (doc strings and tables)

A step that reads a data table declares it in its options, and one that reads a doc string declares that. `table` and `docString` on the world are typed by what the step declares (a step that declares none has none):

```ts
When(
  "the rota is posted",
  { table: tableOf({ name: "string", shift: "string" }), docString: docStringOf().optional() },
  ({ table, docString }) => {
    const rows = table.hashes();               // [{ name: "Ada", shift: "opening" }, ...]
    const note = docString?.content ?? "";     // the doc string is optional: undefined when the feature gives none
  }
);
```

`tableOf` and `docStringOf` are members of the node. See [A step's table and doc string](./suite-tree-api.md#a-steps-table-and-doc-string).

See [Data tables](./data-tables.md) and [Step runtime](./step-runtime.md).
