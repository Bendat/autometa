---
sidebar_position: 13
---

# Suite tree: reference (first slice)

The functions of `@autometa/suite-tree` that work today, what a step and a hook receive, and what stops with an error. For a walk-through, see [Write a project as a suite tree](../getting-started/suite-tree.md).

The package is imported as `@autometa/suite-tree`. `@autometa/core` re-exports `defineSuite`, `defineMatcher`, `defineParameterType` and the types, but its ES module build does not load in a plain Node ES module process (which is what Playwright's loader is), so a project that runs under Playwright imports from `@autometa/suite-tree`.

## Status of the slices

| Slice | Contents | State |
| --- | --- | --- |
| 1 | `defineSuite`, `group`, `module`; `Given`, `When`, `Then`; `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`; `defineParameterType`, `defineMatcher`; the world (`ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `scenario`, `step`, `table`, `docString`); `current()` | built |
| 2 | `state`, `response(...)` | [AM2501](./error-codes.md#am2501) |
| 3 | `fixtures`, `fixture(...)`, `override(...)`, `packageFixture(...)`, and the hooks `BeforeRun`, `AfterRun`, `BeforeAll`, `AfterAll` | AM2501, and [AM2505](./error-codes.md#am2505) for the hooks |
| 4 | `env`, `requires`, `defineEnv(...)` | AM2501 |
| 5 | `use`, `defineStepPack(...)`, `need()` | AM2501 |

## Nodes

```ts
import { defineSuite } from "@autometa/suite-tree";

const root = defineSuite({ parameterTypes: [drink], assertions: { matchers: { toBeOnTheMenu } } });
const api = root.group("api", {});
const example = api.module("example", {});
```

| Call | Returns | Notes |
| --- | --- | --- |
| `defineSuite(decl?)` | the root node | one per project. Its path is `root` |
| `root.group(name, decl?)` | a group node | path `<name>`, for example `api` |
| `group.module(name, decl?)` | a module node | path `<group>/<name>`, for example `api/example` |

A node is frozen. It holds `kind`, `name`, `path`, `decl`, the step and hook functions below, and `current`. Names are unique across the tree where they name a parameter type.

### What a declaration can hold

| Key | Slice 1 | Meaning |
| --- | --- | --- |
| `parameterTypes` | yes | `defineParameterType(...)` values. `{name}` in an expression of this node or any node below it uses them |
| `assertions.matchers` | yes | `defineMatcher(...)` values by name. `ensure(x).<name>(...)` and `is.<name>(...)` on this node and below |
| `assertions.facets` | yes | an object per name; `ensure.<name>` is that object |
| `assertions.mode` | yes | `"hard"` (the default) or `"soft"`. A soft node collects every failed assertion of a step and fails it at the end |
| `tableTypes`, `docStringTypes` | declared | accepted; no host reads them yet |
| `state`, `fixtures`, `env`, `requires`, `use` | no | a non-empty value is [AM2501](./error-codes.md#am2501). An empty `state: {}` and an empty `use: []` are accepted |

## Steps

```ts
Given("a {drink} order", (drink: string, { ensure }) => { /* ... */ });
When("the order is sent", { timeout: 5000, tags: "@slow" }, async () => { /* ... */ });
Then("the order is ready", function () { this.log("ready"); });
```

`Given`, `When` and `Then` take an expression (a Cucumber expression), optional options, and a handler.

| Option | Type | Meaning |
| --- | --- | --- |
| `timeout` | `number` (ms) | the step's own timeout |
| `tags` | `string` | a tag expression, passed to the runner as the step's `tags` option, as the builder's `.tags(...)` is |

The handler gets **the expression's parameters in order, then the world**; `this` is the world too. A `{name}` in an expression must be a built-in (`int`, `float`, `number`, `word`, `string`, `bigdecimal`, `biginteger`, `byte`, `short`, `long`, `double`, `{}`) or a parameter type of the node or an ancestor; the types check it, and an unknown name is a compile error naming it.

A step is visible to a feature when the step's node is the feature's node or an ancestor of it (`stepScoping: "scoped"`), or to every feature in the project (`"global"`, where a node's own step is still tried before an inherited one). The step on the nearest node wins.

## Hooks

| Hook | Runs | Slice 1 |
| --- | --- | --- |
| `Before` | before each scenario | yes |
| `After` | after each scenario | yes |
| `BeforeStep` | before each step | yes |
| `AfterStep` | after each step | yes |
| `BeforeFeature` | before a feature file's first scenario | yes |
| `AfterFeature` | after its last | yes |
| `BeforeRun`, `AfterRun` | once per run | [AM2505](./error-codes.md#am2505) |
| `BeforeAll`, `AfterAll` | once per worker | AM2505 |

```ts
Before({ tags: "@cafe and not @closed", order: 10 }, (world) => { /* ... */ });
After(function () { this.log("done"); });
```

A hook takes the world (also as `this`). Options: `tags` (a tag expression, which restricts the hook to the scenarios it matches) and `order` (a number, as the builder's hook option: After hooks run from the highest `order` to the lowest). Among hooks of one kind, the root's run before a group's, and a group's before a module's. `cleanup` functions run after every After hook.

A hook registered on a node runs for the features of that node and the nodes below it.

## The world

A step handler and a hook handler receive the same world.

| Member | Type | Notes |
| --- | --- | --- |
| `ensure` | `(value) => chain` | `.toBe(expected)` (`Object.is`), `.toEqual(expected)` (deep equality; `is.<matcher>(...)` values on the expected side match anything that passes), then one function per matcher on the node and above. `ensure.<facet>` for each declared facet |
| `is` | `{ <matcher>: (...args) => value }` | for the expected side of `toEqual` only. An asynchronous matcher inside `toEqual` throws [AM2502](./error-codes.md#am2502); use `ensure(x).<matcher>()` |
| `log(text)` | `(string) => void` | a line in the step's report |
| `attach(name, data)` | `(string, string \| Uint8Array \| unknown) => void` | text, bytes or JSON |
| `skip(reason)` | `(string) => never` | ends the scenario as pending |
| `signal` | `{ aborted: boolean }` | aborted when the step ends |
| `cleanup.add(label, fn)` | `(string, () => unknown) => void` | runs after the scenario, after the After hooks, last added first. All run; failures are reported together |
| `scenario` | `{ name: string; tags: readonly string[] }` | |
| `step` | `{ text: string }` | |
| `table` | data table of the step | |
| `docString` | doc string of the step | |

A failed assertion is an `AssertionError` whose message shows both values: `expected 2 to be 3`, `expected {"a":1} to equal {"a":2}`, `expected 3 to pass toBeEven()`. In a node with `assertions: { mode: "soft" }` the first failure does not stop the step: it ends with `2 assertions failed:` and one line for each.

An asynchronous matcher (`check` returns a promise) is awaited before the step ends.

## `defineParameterType`

```ts
const money = defineParameterType({
  name: "money",
  regexp: /\$(\d+)\.(\d{2})/,
  transformer: (dollars, cents) => Number(dollars) * 100 + Number(cents),
});
```

`regexp` is one `RegExp` or an array. The transformer gets the regexp's capture groups as strings. The name must not contain `{`, `}`, `(`, `)`, `\` or `/`, and is unique across the tree ([AM2502](./error-codes.md#am2502) when it is not).

## `defineMatcher`

```ts
const toBeBetween = defineMatcher({
  check: (actual: number, low: number, high: number) => ({ pass: actual >= low && actual <= high }),
});
```

`check` returns `{ pass: boolean }` or a promise of it. The first parameter is the value under test and the rest are the arguments the call passes. Declare it on a node (`assertions: { matchers: { toBeBetween } }`) and call `ensure(5).toBeBetween(1, 10)` or `is.toBeBetween(1, 10)`.

## `current()`

```ts
// src/support/clock.ts
import { root } from "../suite";

export const logNow = (): void => root.current().log("at the till");
```

`node.current()` returns the world of the step that is running, so a helper that is not handed the world can use it. Outside a step it throws [AM2502](./error-codes.md#am2502).

## Errors

| Code | When |
| --- | --- |
| [AM2501](./error-codes.md#am2501) | a slot or function of a later slice |
| [AM2502](./error-codes.md#am2502) | an invalid declaration, `current()` outside a step, an asynchronous matcher inside `toEqual` |
| [AM2503](./error-codes.md#am2503) | a project that mixes a builder and a tree |
| [AM2504](./error-codes.md#am2504) | a node the config does not declare |
| [AM2505](./error-codes.md#am2505) | `BeforeRun`, `AfterRun`, `BeforeAll` or `AfterAll` |
| [AM2506](./error-codes.md#am2506) | a feature on a tree that has no executor in the process |

## Running a tree

A tree runs through `featureEntry` of `@autometa/project`, as a builder project does, so every host (standalone, Vitest, Jest, Playwright) and the Messages stream run it with no adapter of its own. The executor builds, for each feature, a runner environment from the steps and hooks the feature can see, and hands the steps and hooks to the scope plan with their ids from the model. `createTreeEnvironment(request)` is exported for a host that builds environments itself.
