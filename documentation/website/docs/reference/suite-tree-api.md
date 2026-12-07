---
sidebar_position: 13
---

# Suite tree: reference

The functions of `@autometa/suite-tree` that work today, what a step and a hook receive, and what stops with an error. For a walk-through, see [Write a project as a suite tree](../getting-started/suite-tree.md).

A project imports `defineSuite`, `defineMatcher`, `defineParameterType`, `slot`, `response` and the types from `@autometa/core`, on every runner, Playwright included. `@autometa/suite-tree` is the package that implements them and exports the same names; import from it directly only when a project depends on no other part of Autometa.

## Status of the slices

| Slice | Contents | State |
| --- | --- | --- |
| 1 | `defineSuite`, `group`, `module`; `Given`, `When`, `Then`; `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`; `defineParameterType`, `defineMatcher`; the world (`ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `scenario`, `step`, `table`, `docString`); `current()` | built |
| 2 | `state`, `slot<T>()`, `response<T>(phrase)`, `world.state`, `state.has(name)`, the node's `state` handles | built |
| 3 | `fixtures`, `fixture(...)`, `override(...)`, `packageFixture(...)`, and the hooks `BeforeRun`, `AfterRun`, `BeforeAll`, `AfterAll` | AM2501, and [AM2505](./error-codes.md#am2505) for the hooks |
| 4 | `env`, `requires`, `defineEnv(...)` | AM2501 |
| 5 | `use`, `defineStepPack(...)`, `need()` | AM2501 |

## Nodes

```ts
import { defineSuite } from "@autometa/core";

const root = defineSuite({ parameterTypes: [drink], assertions: { matchers: { toBeOnTheMenu } } });
const api = root.group("api", {});
const example = api.module("example", {});
```

| Call | Returns | Notes |
| --- | --- | --- |
| `defineSuite(decl?)` | the root node | one per project. Its path is `root` |
| `root.group(name, decl?)` | a group node | path `<name>`, for example `api` |
| `group.module(name, decl?)` | a module node | path `<group>/<name>`, for example `api/example` |

A node is frozen. It holds `kind`, `name`, `path`, `decl`, the step and hook functions below, `current`, and `state` (the handles of its slots). Names are unique across the tree where they name a parameter type.

### What a declaration can hold

| Key | Built | Meaning |
| --- | --- | --- |
| `parameterTypes` | yes | `defineParameterType(...)` values. `{name}` in an expression of this node or any node below it uses them |
| `assertions.matchers` | yes | `defineMatcher(...)` values by name. `ensure(x).<name>(...)` and `is.<name>(...)` on this node and below |
| `assertions.facets` | yes | an object per name; `ensure.<name>` is that object |
| `assertions.mode` | yes | `"hard"` (the default) or `"soft"`. A soft node collects every failed assertion of a step and fails it at the end |
| `tableTypes`, `docStringTypes` | declared | accepted; no host reads them yet |
| `state` | yes (slice 2) | `{ name: slot<T>() \| response<T>(phrase) }`; see [State](#state) |
| `fixtures`, `env`, `requires`, `use` | no | a non-empty value is [AM2501](./error-codes.md#am2501). An empty `use: []` is accepted |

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

A step of a node outside the feature's chain (only under `"global"`) runs with its own node's world and converts with its own chain's parameter types, even when the feature's chain declares a type of the same name. The runner holds one parameter registry per feature, so the executor registers such a type under a name of its own and writes the step's expression with it: the plan shows `a {size@1} coffee` where the author wrote `a {size} coffee`. A definition's reported source (ambiguity reports, undefined-step hints, stack frames) is the line where the author called `Given`, `When`, `Then` or the hook.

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

A hook takes the world (also as `this`). Options: `tags` (a tag expression, which restricts the hook to the scenarios it matches) and `order` (a number, as the builder's hook option: After hooks run from the highest `order` to the lowest). Among hooks of one kind, the root's run before a group's, and a group's before a module's. `cleanup` functions run after every After hook: a scenario's after its `After` hooks, a feature's (added in `BeforeFeature` or `AfterFeature`) after its `AfterFeature` hooks.

A hook registered on a node runs for the features of that node and the nodes below it.

## The world

A step handler and a hook handler receive the same world.

| Member | Type | Notes |
| --- | --- | --- |
| `ensure` | `(value) => chain` | `.toBe(expected)` (`Object.is`), `.toEqual(expected)` (deep equality; arrays compare by index, so a hole in a sparse array differs from a present entry, `undefined` included; `is.<matcher>(...)` values on the expected side match anything that passes), then one function per matcher on the node and above. `ensure.<facet>` for each declared facet |
| `is` | `{ <matcher>: (...args) => value }` | for the expected side of `toEqual` only. An asynchronous matcher inside `toEqual` throws [AM2502](./error-codes.md#am2502); use `ensure(x).<matcher>()` |
| `log(text)` | `(string) => void` | a line in the step's report |
| `attach(name, data)` | `(string, string \| Uint8Array \| unknown) => void` | text, bytes or JSON |
| `skip(reason)` | `(string) => never` | ends the scenario as pending |
| `signal` | `{ aborted: boolean }` | aborted when the step ends |
| `cleanup.add(label, fn)` | `(string, () => unknown) => void` | runs after the scenario, after the After hooks, last added first. Added in `BeforeFeature` or `AfterFeature`, it runs after the feature's last scenario and its `AfterFeature` hooks, in the same order. All run; failures are reported together |
| `scenario` | `{ name: string; tags: readonly string[] }` | |
| `step` | `{ text: string }` | |
| `table` | data table of the step | |
| `docString` | doc string of the step | |
| `state` | the node's slots | property syntax, `state.has(name)`; see [State](#state). Not on the world of `BeforeFeature` and `AfterFeature` |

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

## State

A node declares **slots** in `state`. A slot holds one value of a scenario, is empty when the scenario starts, and is dropped when it ends.

```ts
import { response, slot } from "@autometa/core";

export const orders = api.module("orders", {
  state: {
    placed: response<PlacedOrder>("Place Order"),
    tip: slot<number>(),
  },
});
export const { Given, When, Then, state } = orders;
```

| Function | Returns | Notes |
| --- | --- | --- |
| `slot<T>()` | a slot for a `T` | a frozen `{ kind: "slot" }` |
| `response<T>(phrase)` | a slot for the response of one call | a frozen `{ kind: "response", phrase }`. The phrase is non-empty ([AM2502](./error-codes.md#am2502) when it is not). It is recorded in the node's `decl.own.state` and named in [AM2507](./error-codes.md#am2507) |

A node sees the slots it declares and the slots of its ancestors. A sibling's and a descendant's are not visible.

### `world.state`

| Use | Result |
| --- | --- |
| `state.placed = value` | stores `value`. The type must be the slot's |
| `state.placed` | the stored value. Before anything set it: [AM2507](./error-codes.md#am2507) |
| `state.has("placed")` | `true` when the slot was set (even to `undefined`). The name must be a slot the node sees: [AM2502](./error-codes.md#am2502) otherwise |
| `state.other = value` for an undeclared name | throws a `TypeError` (the state object takes no new properties); a compile error in TypeScript |

Slots are not enumerable, so `{ ...state }` and printing the object never read them. `state` is a member of the world in steps, in `Before`, `After`, `BeforeStep` and `AfterStep`, and of `this`. It is **not** a member of the world of `BeforeFeature` and `AfterFeature`, which run once per feature file: the types leave it off, and reading it there is [AM2510](./error-codes.md#am2510).

A scenario's state is kept on the runner's own world for that scenario, and the runner makes a world for each scenario, so nothing is shared between scenarios. There is no state in a worker's or a run's world.

### The node's `state` handles

`const { state } = orders` gives a handle for each slot the node sees:

| Call | Result |
| --- | --- |
| `state.placed.get()` | the value of the running scenario's slot ([AM2507](./error-codes.md#am2507) when unset) |
| `state.placed.set(value)` | stores it |
| `state.placed.has()` | whether it is set |

A handle finds the running scenario itself, so a helper needs no world. It works in a step or hook of the node that declares the slot, or of a node below it. From anywhere else (no running step, a feature hook, a node that does not see the slot) it throws [AM2510](./error-codes.md#am2510).

### Redeclaring a slot

A descendant may declare a slot its ancestor declared, as the same slot: both declarations name one value. The type check holds the second declaration to the first's type (`state slot customer is inherited with another type: use the same type, or pick another name`). At run time the node compares what it holds, the kind and a response's phrase: a `response(...)` where the ancestor has a `slot()` (or the reverse), or another phrase, is [AM2509](./error-codes.md#am2509). Siblings may use a name for slots of different types and kinds.

`has` is the name of `state.has(...)` and cannot be a slot: a compile error, and [AM2508](./error-codes.md#am2508) when the declaration is not type-checked.

### What `response(...)` does today

A `response<T>(phrase)` slot behaves as a `slot<T>()` that carries its phrase. The phrase is recorded in the declaration and names the slot in errors. Matching a `{response}` parameter in step text and stamping the phrase on the HTTP client's ledger entries need the parameter type and the client, which are later work; the phrase is what they will use.

## Errors

| Code | When |
| --- | --- |
| [AM2501](./error-codes.md#am2501) | a slot or function of a later slice |
| [AM2502](./error-codes.md#am2502) | an invalid declaration (a `state` entry that is not a slot included), `current()` outside a step, an asynchronous matcher inside `toEqual`, `state.has(name)` with an unknown name |
| [AM2503](./error-codes.md#am2503) | a project that mixes a builder and a tree |
| [AM2504](./error-codes.md#am2504) | a node the config does not declare |
| [AM2505](./error-codes.md#am2505) | `BeforeRun`, `AfterRun`, `BeforeAll` or `AfterAll` |
| [AM2506](./error-codes.md#am2506) | a feature on a tree that has no executor in the process |
| [AM2507](./error-codes.md#am2507) | a state slot read before anything set it |
| [AM2508](./error-codes.md#am2508) | a state slot named `has` |
| [AM2509](./error-codes.md#am2509) | a state slot redeclared as another kind, or with another phrase |
| [AM2510](./error-codes.md#am2510) | state used outside a scenario, or through a handle of a node that does not see the slot |

## Running a tree

A tree runs through `featureEntry` of `@autometa/project`, as a builder project does, so every host (standalone, Vitest, Jest, Playwright) and the Messages stream run it with no adapter of its own. The executor builds, for each feature, a runner environment from the steps and hooks the feature can see, and hands the steps and hooks to the scope plan with their ids from the model. `createTreeEnvironment(request)` is exported for a host that builds environments itself.
