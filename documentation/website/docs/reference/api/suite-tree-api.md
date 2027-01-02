---
title: "Suite tree: reference"
sidebar_label: "Suite tree"
description: "Every function, option and type of the suite tree."
slug: /reference/api/suite-tree-api
---

# Suite tree: reference

The functions of `@autometa/suite-tree` that work today, what a step and a hook receive, and what stops with an error. For a walk-through, see [Write a project as a suite tree](../../guide/suite-tree.md).

A project imports `defineSuite`, `defineMatcher`, `defineParameterType`, `slot`, `response` and the types from `@autometa/autometa`, on every runner, Playwright included. `@autometa/suite-tree` is the package that implements them and exports the same names; import from it directly only when a project depends on no other part of Autometa.

## What the package covers

| Area | Functions and members |
| --- | --- |
| The tree | `defineSuite`, `group`, `module`; `Given`, `When`, `Then`; `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`; `defineParameterType`, `defineMatcher`; `current()` |
| The world | `ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `ready`, `run`, `unique`, `feature`, `scenario`, `step`, `table`, `docString` |
| State | `state`, `slot<T>()`, `response<T>(phrase)`, `world.state`, `state.has(name)`, the node's `state` handles |
| [Fixtures](#fixtures) | `fixtures`, `fixture(...)`, `override(...)`, `packageFixture(...)`, `layers(...)`, and the hooks `BeforeRun`, `AfterRun`, `BeforeAll`, `AfterAll` |
| [Env and requires](#env-and-requires) | `env`, `requires`, `defineEnv(...)`, `e`, the `env` block of the config |
| [Step packs](#step-packs) | `use`, `defineStepPack(...)`, `need()`, a pack's private `state` |

## Nodes

```ts
import { defineSuite } from "@autometa/autometa";

const root = defineSuite({ parameterTypes: [drink], assertions: { matchers: { toBeOnTheMenu } } });
const api = root.group("api", {});
const example = api.module("example", {});
```

| Call | Returns | Notes |
| --- | --- | --- |
| `defineSuite(decl?)` | the root node | one per project. Its path is `root` |
| `root.group(name, decl?)` | a group node | path `<name>`, for example `api` |
| `group.module(name, decl?)` | a module node | path `<group>/<name>`, for example `api/example` |
| `module.module(name, decl?)` | a submodule node | path `<group>/<module>/<name>`, to any depth; the config's `submodules` declares it ([AM2504](../technical/error-codes.md#am2504) otherwise) |

A node is optional. A config group or module with no node is an empty node, not an error: its features run on the nearest ancestor that has one, with that node's steps and hooks. That is the inheritance rule. A node file that never loaded looks the same, so a selected feature on such a node is a warning, [AM2532](../technical/error-codes.md#am2532), that names the node it runs on instead and says how to declare the node. A module that only [`modules.discover`](../technical/configuration.md#discover-groups-and-modules-from-folders) declares, whose folder has no `node.*` file, is the exception: the folder is not asking for a node of its own, so it runs on its parent's with no warning. A project has one root, declared by one `defineSuite()`. A second one from another file is [AM2533](../technical/error-codes.md#am2533); the same file evaluated again (a re-import, or a watch reload) replaces its root.

A node is frozen. It holds `kind`, `name`, `path`, `decl`, the step and hook functions below, `current`, and `state` (the handles of its slots). Names are unique across the tree where they name a parameter type.

**Submodules.** A module declares its own submodules with `module.module(name, decl?)`, at any depth the config declares. The config lists each one under its module's `submodules`, and the features of a submodule sit in its folder. A submodule takes the steps, fixtures and hooks of every node above it, and a step on a nearer node wins, as it does for a module under its group. Hooks run by depth: `Before` from the root down, `After` the other way.

```ts title="autometa.config.ts"
groups: { shop: { root: "src/groups/shop", modules: [{ name: "billing", submodules: ["refunds"] }] } }
```

```ts title="src/groups/shop/node.ts"
export const shop = root.group("shop", {});
export const billing = shop.module("billing", {});
export const refunds = billing.module("refunds", {});   // path shop/billing/refunds
```

```ts title="src/groups/shop/billing/refunds/steps.ts"
import { refunds } from "../../node";

refunds.Then("the refund is recorded", () => {});
```

### What a declaration can hold

| Key | Meaning |
| --- | --- |
| `parameterTypes` | `defineParameterType(...)` values. `{name}` in an expression of this node or any node below it uses them |
| `assertions.matchers` | `defineMatcher(...)` values by name. `ensure(x).<name>(...)` and `is.<name>(...)` on this node and below |
| `assertions.facets` | `defineFacet(...)` values by name. `ensure.<name>` and `ensure.not.<name>` on this node and below; see [`defineFacet`](#definefacet). A plain object is [AM2502](../technical/error-codes.md#am2502) |
| `assertions.mode` | `"hard"` (the default) or `"soft"`. A soft node collects every failed assertion of a step and fails it at the end |
| `tableTypes`, `docStringTypes` | `defineTableType(...)` and `defineDocStringType(...)` values. A step of this node or any node below it names one in its `table` or `docString` option; see [A step's table and doc string](#a-steps-table-and-doc-string). Names are unique across the tree |
| `state` | `{ name: slot<T>() \| response<T>(phrase) }`; see [State](#state) |
| `fixtures` | a method: `fixtures({ fixture, override, layers }) { return { ... } }`; see [Fixtures](#fixtures). An object is [AM2502](../technical/error-codes.md#am2502) |
| `env` | a schema from `defineEnv(...)`, or a function of the parent: `env: (parent) => ({ KEY: parent.KEY.required() })`; see [Env and requires](#env-and-requires) |
| `requires` | a name from `env.requirements` of the config, or a list of keys of this node's env |
| `playwright` | `["page"]` (which gives `context` too) or `["context"]`: the Playwright fixtures the scenarios of this node and below need; see [On Playwright](#on-playwright). Ignored on other runners. Anything else is [AM2502](../technical/error-codes.md#am2502) |
| `use` | a list of step packs from `defineStepPack(...)`; see [Step packs](#step-packs). Anything else is [AM2502](../technical/error-codes.md#am2502) |

## Steps

```ts
Given("a {drink} order", (drink: string, { ensure }) => { /* ... */ });
When("the order is sent", { timeout: 5000 }, async () => { /* ... */ });
Then("the order is ready", function () { this.log("ready"); });
```

`Given`, `When` and `Then` take an expression (a Cucumber expression) or a `RegExp`, optional options, and a handler.

| Option | Type | Meaning |
| --- | --- | --- |
| `timeout` | `number \| DurationString` | the step's own timeout: milliseconds, or a [duration string](#timeouts-and-duration-strings) such as `'30s'` |
| `table` | `tableOf(...)`, `defineTableType(...)` value, `.optional()` | the table the step reads; `table` on its world is typed by it. See [A step's table and doc string](#a-steps-table-and-doc-string) |
| `transpose` | `boolean` | read a vertical table (the keys in its first column) as if its rows and columns were swapped. Needs `table` |
| `docString` | `docStringOf(...)`, `docStringOf.json(schema)`, `defineDocStringType(...)` value, `.optional()` | the doc string the step reads; `docString` on its world is typed by it |
| `perf` | `"setup"` | in a load (`autometa perf`), the step still runs in every iteration and its failures count, but it is listed quietly under its scenario, left out of the step rankings, and its HTTP calls are not tabled as operations. Every other step, a `Given` included, is timed. An ordinary run ignores it |

```ts
When("the nightly report is generated", { timeout: "30s" }, async ({ app }) => { /* ... */ });
```

A step that prepares what a load measures, and is not itself measured, says so with `perf`. A create, read and confirm
cycle writes in its `Given`, so a `Given` is timed unless its definition says otherwise:

```ts
// Run in every iteration of a load, but not ranked: the stock level is not what the load is about.
Given("the café has {word} in stock", { perf: "setup" }, async (drink, { app }) => { /* ... */ });
// Timed: this write is what the load measures.
Given("I have placed an order for {word}", async (drink, { app }) => { /* ... */ });
```

Work done once per virtual user, such as signing in, belongs in a fixture rather than in a set-up step. [Run your suite as a load
test](../../how-to/running/run-a-load-test.md) shows a load from start to end.

**A key the options do not have is refused** when the step is registered, [AM2502](../technical/error-codes.md#am2502), in TypeScript and at run time (so in a JavaScript project, and for options built in a variable too). The message names the step, the key, the nearest option and the five there are:

```ts
Given("a slow cup", { timout: 5000 }, async () => { /* ... */ });
```

```text
AM2502: Given("a slow cup") on "shop": unknown option "timout" (did you mean "timeout"?). The options are timeout, table, transpose, docString and perf.
```

Before, the key was ignored and the step ran with no limit. Every unknown key is in one message, so two typos are fixed in one run. A step's `tags` has its own message (steps take no tags). In TypeScript the same mistake in a variable reads `'timout' is not a step option: the options are timeout, table, transpose, docString and perf`.

**What the step's `timeout` covers.** The limit runs from the moment the step starts to the moment it ends, and the step
is more than its handler. Inside the limit are, in order: building the fixtures the step reads that are not built yet
(a scenario fixture is built on its first read), converting the step's table and doc string through the types it
declares, the handler itself, and waiting for its asynchronous checks (an `ensure` on a matcher whose `check` returns
a promise). A slow fixture factory or a slow table converter therefore counts against the step that first needs it:

```ts
const root = defineSuite({
  fixtures({ fixture }) {
    return { catalogue: fixture(async () => loadCatalogue()) }; // takes about 2s the first time
  },
});

// The first step that reads `catalogue` pays for building it: 2s of the 3s are spent before the handler starts.
root.Given("the catalogue is open", { timeout: "3s" }, async ({ app }) => {
  await app.catalogue.open();
});
```

Give that step a limit that includes the build, or build the fixture earlier (a `feature` or `worker` scope, or a
`Before` hook that reads it). When the limit is up while the step waits, the step fails and its handler does not start.
What was still running is cancelled by its own `signal`, and the two signals differ:

- a table or doc-string converter's `signal` belongs to the step: it aborts when the step ends, and no converter runs
  after that;
- a fixture factory's `signal` belongs to the fixture's scope, not to the step that first read it: it aborts when that
  scope ends. A scenario fixture's factory can go on until the scenario ends, and a `worker` fixture's until the worker
  ends. The step's timeout does not stop fixture work; give a slow factory its own limit if it needs one.

### A RegExp step

A step's text may be a `RegExp`. Its options are the same, and it is bound and reported like any other step. Its capture groups arrive as strings, then the world, with `this` the world. An optional group that did not take part is `undefined`. No parameter type converts a group, even one whose pattern is a type's, so `(\d+)` is the text the feature wrote, not a number.

Its flags are part of the step. `/^the menu$/` and `/^the menu$/i` match different text, so they are two steps with two ids. A node that defines both is not reported as a duplicate ([AM2107](../technical/error-codes.md#am2107)). A feature step that matches both is still ambiguous on that node ([AM2102](../technical/error-codes.md#am2102)), as any two matching definitions are. The id is derived from the flags too (see [Ids](../../concepts/for-tool-authors/project-api.md#ids)), so a flagged RegExp's id is not a repeat of the flagless one's.

```ts
import { defineSuite, type WorldOf } from "@autometa/autometa";

const cafe = defineSuite({});
const orders = cafe.group("orders");
const { Given, Then } = orders;
type Orders = WorldOf<typeof orders>;

// Fixed arity, groups annotated: the form a v0 step has
Given(/^a (\w+) cup of (\d+) shots$/i, (size: string, shots: string, world: Orders) => {
  world.ensure(size.length).toBeGreaterThan(0);
  world.ensure(Number(shots)).toBeGreaterThan(0);
});

// An optional group that did not take part is undefined: annotate it string | undefined
Then(/^the total is (\d+)(?: (cents))?$/, (amount: string, unit: string | undefined, world: Orders) => {
  world.ensure(Number(amount)).toBeGreaterThan(0);
  void unit;
});

// `this` is the world in a function handler too
Then(/^the bill is (\d+)$/, function (this: Orders, amount: string, world: Orders) {
  this.ensure(Number(amount)).toBeGreaterThan(0);
  void world;
});
```

**Annotate the groups.** A `RegExp` does not say how many groups it has, so the typings have one overload per group count, 0 to 9. With several overloads TypeScript does not type an unannotated handler parameter, so write each group's type (`string`, or `string | undefined` for an optional group) and the world's type. A handler with ten or more groups takes them as a rest parameter: `(...args: [...string[], Orders])`, and casts them.

A group annotated as anything but `string` is a type error, since a group is always text: convert it in the handler with `Number(...)`.

If a handler is wrong, the error names the last overload, the text one (`RegExp is not assignable to parameter of type 'string'`), not the handler's own mismatch. Read the handler's parameters against the groups above.

- **Flags.** `g` and `y` are refused when the step is registered, with [AM2502](../technical/error-codes.md#am2502): both keep a position between matches, so the same text would match on one run and not on the next. `i`, `m`, `s` and `u` work as they do in JavaScript.
- **Matching.** The pattern is matched against the whole text the feature gives. Anchor it with `^` and `$`, as the examples do: an unanchored pattern matches any text that contains a match.
- **Reading.** A step's groups are shown, in `autometa steps`, the project manifest and the Messages stream, as `/source/flags` with the pattern type `REGULAR_EXPRESSION`.

A RegExp step that also declares a table or a doc string annotates its world with `StepHandlerWorld<W, O>`, where `O` is the options the step declares. The world it names is the one the step gets, so its `docString` (or `table`) is typed by the declaration and cannot drift from it. Declare the options as a `const` and pass that const's type:

```ts
import { defineSuite, type StepHandlerWorld, type WorldOf } from "@autometa/autometa";

const cafe = defineSuite({});
const orders = cafe.group("orders");
const { When, docStringOf } = orders;
type Orders = WorldOf<typeof orders>;

// A const, so the world's docString is typed by what this step declares
const noteOptions = { docString: docStringOf() };

When(/^I add the note for (\w+)$/, noteOptions, (order: string, world: StepHandlerWorld<Orders, typeof noteOptions>) => {
  void order.length;
  // world.docString is the declared doc string: world.docString.content is a string
  world.ensure(world.docString.content.length).toBeGreaterThan(0);
});
```

- With `docStringOf().optional()`, `docString` is `DocString | undefined`, as for a text step.
- Do not annotate the options with `StepOptions`: its `docString` and `table` are optional, so the world would say the step declares neither.
- A `timeout` written as a duration string needs `as const` (or `satisfies StepOptions`) in a const options object: `{ timeout: "5s" } as const`. Without it the string widens to `string`, which is not a duration string. A `table` or `docString` value needs neither.
- A handler that claims a table or a doc string the options do not declare is an error at the step.

### A step's table and doc string

A step declares the table and the doc string it reads in its options. `tableOf` and `docStringOf` are members of the node, so `tableOf` is typed with the parameter types the node can see (a column can name `"drink"` when the node or an ancestor has that parameter type):

```ts
export const { When, Then, tableOf, docStringOf } = root;

When("I place these orders", { table: tableOf({ drink: "string", shots: "int" }) }, ({ table, app }) => {
  // table.hashes() is { drink: string; shots: number }[]: shots is 2, not "2"
});

When("I post this note", { docString: docStringOf.json(NoteSchema) }, ({ docString }) => {
  // docString.value is the parsed note; docString.content is the text; docString.contentType is "json"
});
```

What the world holds depends on what the step declares:

| The step declares | `table` | `docString` |
| --- | --- | --- |
| nothing | not a table: its type is a message (`'This step declares no table: add { table: tableOf(...) } to its options'`), so `table.hashes()` is a compile error that says what to add. At run time it is `undefined` | the same, with `docStringOf()` |
| `table: tableOf()` | a typed table whose cells are all strings | |
| `table: tableOf({ drink: "string", shots: "int" })` | a typed table: `hashes()` is `{ drink: string; shots: number }[]`, with `column`, `hashesBy` and the `DataTable` accessors | |
| `table: tableOf(...).optional()` | the typed table, or `undefined` when the feature gives none | |
| `table: orderLine` (a `defineTableType` value) | the typed table and its converted `value` | |
| `docString: docStringOf()` | | `{ content: string; contentType: string \| undefined }` |
| `docString: docStringOf.json(Schema)` | | the same, and `value`: the JSON parsed and checked by the schema |
| `docString: docStringOf().optional()` | | the doc string, or `undefined` when the feature gives none |
| `docString: noteType` (a `defineDocStringType` value) | | the same, and `value` as the type converts it |

- **Undeclared means none.** A feature that gives a table to a step that declares none fails the step when it starts, before its handler: [AM2302](../technical/error-codes.md#am2302). A doc string it does not declare is [AM2309](../technical/error-codes.md#am2309). A declared table or doc string the feature does not give (and that is not `.optional()`) is [AM2301](../technical/error-codes.md#am2301) or [AM2309](../technical/error-codes.md#am2309). `autometa verify` and the plan report the same mismatches before a run, at the feature's line, with the same codes and messages: the `resolve` stage binds each step to its definition and checks the table and doc string the feature step has against that definition's options.
- **Registered types.** A table type or doc-string type is registered where a node is declared, and a step of that node or a node below it names it: `defineSuite({ tableTypes: [orderLine], docStringTypes: [orderJson] })`. A step that names one the node and its ancestors do not list is a compile error, and [AM2502](../technical/error-codes.md#am2502) where it is not type-checked. Names are unique across the tree.
- **Conversion** happens before the handler runs, and its errors name the cell: [AM2303](../technical/error-codes.md#am2303) to [AM2312](../technical/error-codes.md#am2312). See the [data tables reference](./data-tables.md#typed-tables).
- **A helper** that takes the world is typed with the node's `World` (`WorldOf<typeof root>`), whatever the calling step declares. The node's world has no `table` or `docString` of its own: a step's handler receives that world plus the two members its options declare (a message type for one it does not), so the world of a step that declares a table, a doc string, both or neither is assignable to it. A helper reads `table` or `docString` only if it is given them: type that parameter with the table, `(table: TypedTable<{ drink: string }>)`.
- **Annotating a handler's world.** A handler that annotates its world, as a [RegExp step](#a-regexp-step) does, takes `StepHandlerWorld<World, typeof options>` for the options it declares: the world the step gets, with the `table` and `docString` those options type. Its options are a `const`, so the annotation is the declaration's own type.
- A [step pack](#step-packs) step takes the same options. `tableOf` and `docStringOf` are exported by `@autometa/suite-tree` and `@autometa/autometa/gherkin` for a pack written before it is attached to a node; the column types they know are the built-in ones.

A step takes no `tags`. TypeScript rejects `{ tags }` on a step as an excess property, and registering a step with `tags` from JavaScript throws [AM2502](../technical/error-codes.md#am2502) with the message `Steps don't take tags.` To get the same effect, do one of these:

- Put the step on the group or module whose features should have it. Scenarios of another group do not see the step at all:

  ```ts
  const slowPayments = root.group("checkout").module("slow-payments");
  slowPayments.When("the order is sent", { timeout: 5000 }, async () => { /* ... */ });
  ```

- Use a hook with `tags`, which does restrict the hook to the scenarios that match:

  ```ts
  root.Before({ tags: "@slow" }, ({ log }) => log("a slow scenario"));
  ```

The handler gets **the expression's parameters in order, then the world**; `this` is the world too. A `{name}` in an expression must be a built-in (`int`, `float`, `number`, `word`, `string`, `bigdecimal`, `biginteger`, `byte`, `short`, `long`, `double`, `{}`) or a parameter type of the node or an ancestor; the types check it, and an unknown name is a compile error naming it.

A parameter type's `regexp` may have the flags `u` and `d`. `g`, `i`, `m` and `y` are AM2502 at `defineParameterType`; `s` and `v` are ignored with the warning [AM2541](../technical/error-codes.md#am2541). `u` is kept: an expression that names a type with it is compiled with `u`, and each of its other types' patterns must then be valid under `u` and mean the same ([regexp flags](../../how-to/steps-and-data/cucumber-expressions.md#regexp-flags-and-accented-text)).

A step is visible to a feature when the step's node is the feature's node or an ancestor of it (`stepScoping: "scoped"`), or to every feature in the project (`"global"`, where a node's own step is still tried before an inherited one). The step on the nearest node wins. Hooks follow the same rule: scoped, a node's hooks reach its features and those below it; global, every hook reaches every feature.

A step of a node outside the feature's chain (only under `"global"`) runs with its own node's world and converts with its own chain's parameter types, even when the feature's chain declares a type of the same name. The runner holds one parameter registry per feature, so the executor registers such a type under a name of its own and writes the step's expression with it: the plan shows `a {size@1} coffee` where the author wrote `a {size} coffee`. The cell types of the table that such a step declares (`tableOf({ size: "size" })`, or the columns of a registered table type) are looked up the same way, in its own chain's parameter types and never the feature's. A definition's reported source (ambiguity reports, undefined-step hints, stack frames) is the line where the author called `Given`, `When`, `Then` or the hook.

## Hooks

| Hook | Runs |
| --- | --- |
| `Before` | before each scenario |
| `After` | after each scenario |
| `BeforeStep` | before each step |
| `AfterStep` | after each step |
| `BeforeFeature` | before a feature file's first scenario |
| `AfterFeature` | after its last |
| `BeforeRule` | before the first scenario of each `Rule:` of a feature file, after `BeforeFeature` |
| `AfterRule` | after the last scenario of each `Rule:`, before `AfterFeature` |
| `BeforeRun`, `AfterRun` | once per run: everything one command runs. Standalone runtime only; on Vitest, Jest and Playwright a feature they reach does not load ([AM2534](../technical/error-codes.md#am2534)), see [Scopes on each host](#scopes-on-each-host) |
| `BeforeAll`, `AfterAll` | once per worker: a test file on Vitest and Jest, the worker process on Playwright, the whole run on standalone (see [Scopes on each host](#scopes-on-each-host)) |

```ts
Before({ tags: "@cafe and not @closed", order: 10 }, (world) => { /* ... */ });
After(function () { this.log("done"); });
```

A hook takes the world (also as `this`); [what is on it, per hook](#where-a-world-is-and-how-things-went) depends on the hook.

`BeforeRule` and `AfterRule` run once for each `Rule:` block of a feature file, around the rule's scenarios and inside the feature's own hooks. A scenario written outside any rule never meets them, and a feature with no rule never runs them. `tags` on a rule hook is matched against the rule's tags and its feature's. The hook's world is the feature world plus `rule`, and a fixture it reads is of feature scope or wider.

```ts
root.BeforeRule({ name: "open the till", tags: "@morning" }, ({ rule, app }) => app.till.open(rule.name));
root.AfterRule(({ rule, cleanup }) => cleanup.add("count the till", () => countTill(rule.name)));
```

### Hook options

Every hook, of all the kinds in the table above, takes the same options: `{ name?, tags?, order?, timeout? }`. The options go before the handler. A hook's name is an option too, never a first argument: `Before("warm cache", fn)` is not accepted.

| Option | Type | Meaning |
| --- | --- | --- |
| `name` | `string`, not empty | names the hook in its failures and timeouts, in the hook events, in the Messages stream (`hook.name`) and in the report. Without one, a failure names the hook's kind and where it was written |
| `tags` | a string | a tag expression: the hook runs only for the scenarios it matches. Anything but a string is [AM2502](../technical/error-codes.md#am2502) |
| `order` | a finite number | where the hook runs among the others (default `5`); see Hook order below. Anything else (`"first"`, `NaN`, `Infinity`) is [AM2502](../technical/error-codes.md#am2502) |
| `timeout` | `number \| DurationString` | how long the hook may run, in milliseconds or as a [duration string](#timeouts-and-duration-strings). A hook with no `timeout` has no limit of its own |

```ts
// A named hook that warms a cache before each scenario, and gives up after ten seconds.
root.Before({ name: "warm cache", timeout: "10s" }, async ({ app }) => {
  await app.cache.warm();
});

// An After hook that must finish in five seconds. If it does not, the scenario fails, and every other After hook still runs.
root.After({ name: "flush metrics", timeout: "5s" }, async ({ app }) => {
  await app.metrics.flush();
});

// A hook that is restricted to some scenarios and runs first.
root.Before({ tags: "@cafe and not @closed", order: 1 }, ({ log }) => log("the cafe is open"));
```

A name, a `timeout` that is not above zero, a malformed string, or a `{ duration, unit }` object is refused when the hook is registered, with [AM2502](../technical/error-codes.md#am2502), and the message says how to write it. The name must be a string with something in it. TypeScript rejects the same things at compile time: `{ name: 42 }`, `{ timeout: "30sec" }`, `{ timeout: { duration: 5, unit: "s" } }` and `Before("warm cache", fn)` do not compile.

**A key a hook does not have is refused** when it is registered, [AM2502](../technical/error-codes.md#am2502), in TypeScript and at run time, for options held in a variable or a spread too (as a step's are). The message names the hook, every unknown key, the nearest option when one is a typo away, and the four there are:

```ts
const slow = { name: "warm cache", timout: 5000 };
Before(slow, warm);
```

```text
'timout' is not a hook option: the options are name, tags, order and timeout
```

That is the compile error. In a JavaScript project the call stops when the file loads:

```text
AM2502: Before(...) on "root": unknown option "timout" (did you mean "timeout"?). The options are name, tags, order and timeout.
```

A key that belongs to a step (`table`, `docString`, `transpose`) is named as such, and `description` is answered with "a hook is named with name":

```text
AM2502: Before(...) on "root": unknown options "tag" (did you mean "tags"?), "table" (a step's option) and "retries". The options are name, tags, order and timeout.
```

**A hook that overruns.** A hook that has not finished when its `timeout` is up fails **exactly as a hook that threw**. A hook that never awaits (a synchronous loop that runs past the limit) fails the same way when it settles over its limit. The hook's `signal` aborts (the code the hook started goes on running, because JavaScript cannot cancel it, but it finds its `signal` aborted). Which hooks run next is the same rule as for a hook that threw: after a failed `Before`, `BeforeStep`, `BeforeFeature` or `BeforeRule` the later hooks of that kind do not run, and every `After`, `AfterStep`, `AfterFeature` and `AfterRule` hook still runs. A `BeforeAll`, `BeforeRun`, `AfterAll` or `AfterRun` that overruns fails the process's set-up or end the way one that threw does; a later feature that waits for the same set-up sees the same failure, and the hook's time counts from when it started, not from when each feature meets it. After a timed-out `Before`, `After` sees `scenario.status` of `'failed'` and the timeout error in `scenario.error`, as it does after a `Before` that threw. All twelve kinds take `timeout`, the process hooks too; none accepts it and ignores it.

The failure names the hook in the words of the tree, with the author's line: the file relative to the project root, written with `/` on every platform, and the line, with no column:

```
Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms
After hook (src/cafe.steps.ts:52) timed out after 5000ms
```

The same name is the hook's description in the executor's hook events, and the `name` of its `hook` message in the Messages stream; a hook with no name has no `name` there. The error a hook threw is not wrapped, so `scenario.error` and `step.error` are what it threw; the hook's name and place identify it in the events and the stream.

### Timeouts and duration strings

A step's and a hook's `timeout` take one form: **milliseconds, or a string with a unit**: `'500ms'`, `'30s'`, `'2m'`, `'1h'` (`'1.5h'` too). It is the form of the config's `test.timeout` and of `ensure.eventually`'s `timeout`, and the type is exported as `DurationString` (`import type { DurationString } from "@autometa/autometa"`).

| Write | Meaning |
| --- | --- |
| `timeout: 5000`, `timeout: "5s"` | five seconds |
| `timeout: "250ms"` | 250 milliseconds |
| `timeout: "2m"`, `timeout: "1h"` | two minutes, one hour |
| `timeout: "30sec"` | refused: `sec` is not a unit |
| `timeout: 0`, `timeout: -5`, `timeout: "0s"` | refused: a timeout is above zero |
| `timeout: { duration: 5, unit: "s" }` | refused. The object form is not accepted: write `'5s'` or `5000` |

**Hook order.** `Before` hooks run the lowest `order` first. On equal `order` the root's run before a group's, and a group's before a module's. `After` hooks run the other way round: the highest `order` first, and on equal `order` a module's run before its group's, and a group's before the root's, so teardown unwinds what setup opened. `order` applies across nodes: a group's `Before({ order: 1 }, ...)` runs before the root's default-order `Before`, and a module's `After({ order: 9 }, ...)` runs before every default-order `After`. Within one node, `Before` hooks run in the order they were registered and `After` hooks in the reverse. [Hooks and lifecycle](../../concepts/lifecycle-and-scopes.md#hook-ordering) shows the order with a complete project.

`cleanup` functions run after every After hook: a scenario's after its `After` hooks, a feature's (added in `BeforeFeature` or `AfterFeature`) after its `AfterFeature` hooks, and a rule's (added in `BeforeRule` or `AfterRule`) after its `AfterRule` hooks.

A hook registered on a node runs for the features of that node and the nodes below it.

## The world

A step handler and a hook handler receive the same world.

| Member | Type | Notes |
| --- | --- | --- |
| `ensure` | `(value, options?) => chain` | the engine of [`@autometa/assertions`](./assertions.md): the whole chain (`.not`, every built-in matcher, `resolves`, `rejects`), `ensure.soft(value)`, `ensure.all(callback)` and `ensure.eventually(...)`, plus one method per matcher on the node and above (on every chain, `.not` and `ensure.soft` ones included) and `ensure.<facet>` and `ensure.not.<facet>` for each declared facet. It is the same `ensure` that `@autometa/autometa` exports, with the node's matchers and the node's mode added |
| `is` | the library's `is`, and `{ <matcher>: (...args) => value }` | matcher values for the expected side of `toEqual`, `toMatchObject` and the other deep comparisons: the library's (`is.objectContaining`, `is.any`, ...) and the node's, at any depth. An asynchronous matcher inside `toEqual` throws [AM2502](../technical/error-codes.md#am2502); use `ensure(x).<matcher>()` |
| `ready(name)` | `(name) => Promise<fixture>` | the fixture, awaited: creates it if nothing has, waits for an asynchronous factory, resolves with what `app.name` reads. On every world, a factory's included. See [Asynchronous factories](#asynchronous-factories). `ready` is a name of the world, so a fixture cannot be called `ready` ([AM2511](../technical/error-codes.md#am2511)) |
| `log(...values)` | `Logger` | a line in the step's report, at `info` level, formatted as the console formats it and masked. `log.debug`, `log.info`, `log.warn` and `log.error` write at their own level |
| `attach(name, data, options?)` | `(string, string \| Uint8Array \| unknown, AttachOptions?) => void` | text, bytes or JSON; `options` is `{ mediaType?, fileName? }`, see [Media types](#media-types). On a scenario's worlds: a step's, a scenario hook's, a scenario-scoped fixture's |
| `skip(reason)` | `(string) => never` | ends the scenario unfinished: `scenario.status` is `'pending'` to its hooks and in events, and the run's report shows it with the reason (pending in the standalone runtime, skipped under Vitest and Playwright, passed under Jest). On a scenario's worlds: a step's, a scenario hook's, a scenario-scoped fixture's |
| `signal` | `{ aborted: boolean }` | aborted when the step ends |
| `cleanup.add(label, fn)` | `(string, () => unknown) => void` | runs after the scenario, after the After hooks, last added first. Added in `BeforeFeature` or `AfterFeature`, it runs after the feature's last scenario and its `AfterFeature` hooks, in the same order; added in `BeforeRule` or `AfterRule`, it runs after the rule's last scenario and its `AfterRule` hooks. All run; failures are reported together. A cleanup added by a step or a scenario hook runs with that step's node and scenario restored, so `world.state` and the handles of a node or a pack (`pack.state.x.get()`) read the scenario it ran in; a callback left behind after that step (or the cleanup) ended gets no context, [AM2510](../technical/error-codes.md#am2510) |
| `feature` | `{ name: string; tags: readonly string[]; uri: string }` | the feature file, read-only. On every world of feature scope or narrower: steps, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, `BeforeRule`, `AfterRule`, and the factory of a feature- or scenario-scoped fixture. Not on a `BeforeAll`, `BeforeRun`, worker- or run-scoped world. See [Where a world is](#where-a-world-is-and-how-things-went) |
| `rule` | `{ name: string; tags: readonly string[] }` | the `Rule:` the hook runs for, read-only: its name, and its tags together with its feature's (what a rule hook's `tags` is matched against). On the world of `BeforeRule` and `AfterRule` only: not on a step's, a scenario hook's, a feature hook's or a fixture factory's world. `rule` is a name of the world, so a fixture cannot be called `rule` ([AM2511](../technical/error-codes.md#am2511)) |
| `scenario` | `{ name: string; tags: readonly string[]; startedAt: Date; example?: { index: number; values: Readonly<Record<string, string>> } }` | `example` only for a row of a scenario outline. In `After` it also has `status` and `error` |
| `step` | `{ text: string; keyword: string; type: StepType; line: number }` | `keyword` is the word as written in the feature file (`"Given"`, `"And"`, `"*"`, or the dialect's word), `type` is what the step is ([`step.type`](#where-a-world-is-and-how-things-went)), `line` its 1-based line. In `AfterStep` it also has `status` and `error` |
| `table` | what the step's `table` option declares | the step's table, typed by its declaration: a typed table, `undefined` when declared `.optional()` and the feature gives none, and a message type (not a table) when the step declares none. See [A step's table and doc string](#a-steps-table-and-doc-string) |
| `docString` | what the step's `docString` option declares | an object: `content` (the text), `contentType` (what follows the opening quotes, or `undefined`) and, when the declaration converts it, `value`. A message type when the step declares none |
| `state` | the node's slots | property syntax, `state.has(name)`; see [State](#state). Not on the world of `BeforeFeature`, `AfterFeature`, `BeforeRule` and `AfterRule` |
| `run` | `{ readonly id: string; readonly worker: number }` | the run's identity, on every world, run fixtures and `BeforeRun` included. `id` is 13 lower-case letters and digits, the same in every process of the run and the `id` of `testRunStarted` in the [Messages stream](../technical/messages.md); `worker` is the number of the process the code runs in, `0` when the run has no workers; it can be higher than the number of workers, because a standalone worker that replaces one that ended gets a new number. Read-only and frozen. A fixture cannot be called `run` ([AM2511](../technical/error-codes.md#am2511)). See [Unique test data](../../how-to/steps-and-data/unique-test-data.md) |
| `unique` | `{ int(name?): number; id(name?): string }` | values no other call of the run makes, on every world of worker scope or narrower (worker, feature and rule hooks, worker-, vu- and feature-scoped fixtures, and everything of a scenario); not on `BeforeRun` or a run fixture. `unique.int()` is an integer from 1 to 2147483646; `unique.id()` is `<run id>-<worker>-<proc>-<n>` in lower-case letters, digits and `-` (`proc` is five random characters chosen once for the process), and never collides with another id of any run; `unique.int()` never collides inside a run on the standalone runtime, and is very unlikely to on Vitest, Jest and Playwright ([what is guaranteed](../../how-to/steps-and-data/unique-test-data.md#what-is-guaranteed)). Without a name each call is a new value; with one, the same value for as long as the scope the world is for (scenario, rule, feature, virtual user or worker), and each scope has its own names ([every scope has its own names](../../how-to/steps-and-data/unique-test-data.md#every-scope-has-its-own-names)). A name is a non-empty string ([AM2502](../technical/error-codes.md#am2502)); an integer range that is used up is [AM2536](../technical/error-codes.md#am2536). A fixture cannot be called `unique` |
| `page`, `context`, `request`, `browserName` | Playwright's `Page`, `BrowserContext`, `APIRequestContext` and browser name | on Playwright only; see [On Playwright](#on-playwright). A fixture cannot be called any of the four ([AM2511](../technical/error-codes.md#am2511)) |

### On Playwright

On Playwright, the world of a scenario (a step's, a scenario hook's, a scenario-scoped fixture's) has the running test's own fixtures:

| Member | There for | Declared |
| --- | --- | --- |
| `request` | every scenario | no |
| `browserName` | every scenario | no |
| `page` | scenarios of a node that declares it, and of the nodes below | `playwright: ["page"]` |
| `context` | the same | `playwright: ["page"]`, or `["context"]` for a context without a page |

```ts
export const board = root.group("board", { playwright: ["page"] });

board.When("the board is opened", async ({ page }) => {
  await page.goto("/board");
});

board.Then("the board has a heading", async function () {
  await this.page.getByRole("heading").waitFor();
});
```

- The types come from `import "@autometa/playwright-loader/world"`, once, in the suite's root. It adds them to every world of the TypeScript program, whatever a node declares.
- Reading `page` or `context` where the scenario's node does not declare it throws [AM2538](../technical/error-codes.md#am2538). Reading any of the four on another runner throws [AM2539](../technical/error-codes.md#am2539).
- A feature-, worker- or run-scoped fixture or hook does not have them.
- A `provide` dep can name one, as it names `env` or `log`: `deps: ["page"]` on a scenario-scoped provider.

[Runners](../../how-to/running/runners.md) has the setup and the two handler styles in full.

### Media types

`attach(name, data, options?)` stores the attachment with a media type, and a reporter shows it by that type. The media type is the first of these that applies:

1. `options.mediaType`, when given;
2. for text and bytes, the one the name's extension gives, from this table (the extension is read without regard to case, from the last segment of the name);
3. otherwise what the data is: text is `text/plain`, bytes are `application/octet-stream`;
4. anything else (an object, a number, `null`) is `application/json`, whatever the name says.

| Extension | Media type | Extension | Media type |
| --- | --- | --- | --- |
| `.png` | `image/png` | `.html` | `text/html` |
| `.jpg`, `.jpeg` | `image/jpeg` | `.xml` | `application/xml` |
| `.gif` | `image/gif` | `.csv` | `text/csv` |
| `.webp` | `image/webp` | `.txt`, `.log` | `text/plain` |
| `.svg` | `image/svg+xml` | `.zip` | `application/zip` |
| `.pdf` | `application/pdf` | `.json` | `application/json` |

`fileName` is the name a reporter saves the attachment under. Like `name`, it is masked by the redactor ([Secrets](#secrets)). A screenshot taken on a failed step, with its media type and file name written out:

```ts title="src/suite.ts"
import { AfterStep } from "./suite";

AfterStep(async ({ step, attach, app }) => {
  if (step.status === "failed") {
    // `.png` in the name is enough; the options say it outright here.
    attach(`failure-${step.line}`, await app.browser.screenshot(), {
      mediaType: "image/png",
      fileName: `failure-${step.line}.png`,
    });
  }
});
```

An attachment whose name ends in `.png` before this change was stored as `application/octet-stream`; it is `image/png` now.

### Where a world is, and how things went

`feature`, `rule`, `scenario` and `step` tell a step or a hook where it is, and two hooks are also told how things went. They are read-only. Which member is on which world is in the types, so reading one a world does not have is a compile error. The object follows the types: a worker-scoped fixture's world has no `scenario` (`"scenario" in world` is `false`), and code that is not type-checked reads `undefined` there. What a world's type leaves off is not part of the contract. One place where the object has more than its type: a `Before` or `After` hook is handed the same object as its node's steps, so `step`, `table` and `docString` are on it. Do not read them there: they may go in a minor release.

| World of | `feature` | `scenario` | `scenario.example` | `step` | `status` and `error` |
| --- | --- | --- | --- | --- | --- |
| a step, a pack's step | yes | `name`, `tags`, `startedAt` | outline rows only | `text`, `keyword`, `type`, `line` | no |
| `Before` | yes | `name`, `tags`, `startedAt` | outline rows only | not on the world | no |
| `BeforeStep` | yes | `name`, `tags`, `startedAt` | outline rows only | `text`, `keyword`, `type`, `line` | no |
| `AfterStep` | yes | `name`, `tags`, `startedAt` | outline rows only | `text`, `keyword`, `type`, `line` | **on `step`** |
| `After` | yes | `name`, `tags`, `startedAt` | outline rows only | not on the world | **on `scenario`** |
| `BeforeFeature`, `AfterFeature` | yes | not on the world | | not on the world | no |
| `BeforeRule`, `AfterRule` | yes, and **`rule`** (`name`, `tags`) | not on the world | | not on the world | no |
| a feature-scoped fixture's factory | yes | not on the world | | not on the world | no |
| a scenario-scoped fixture's factory | yes | `name`, `tags`, `startedAt` | outline rows only | not on the world | no |
| `BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`, worker- and run-scoped factories | not on the world | not on the world | | not on the world | no |

**`feature`.** `name` is the feature's name, `tags` the tags written on the feature itself (a scenario's tags are in `scenario.tags`, with the feature's), and `uri` the feature file's path **relative to the project root, with `/` between folders on every platform**: `"features/shop/orders.feature"`, never `C:\...\orders.feature`. It is the key the project manifest lists the feature under, so it is safe to key a map or name a file with.

**`rule`.** On the world of `BeforeRule` and `AfterRule` only. `name` is the rule's name as written after `Rule:`, and `tags` are its feature's tags followed by the rule's own (outer first, as in `scenario.tags`), the tags a rule hook's `tags` option is matched against. Both are frozen. A scenario's or a step's world has no `rule` (read `scenario.tags`, which carries the rule's tags too), and neither has a feature hook's.

**`scenario.example`.** Present only when the scenario is one row of a scenario outline, and then it is `{ index, values }`: `index` counts from 0 in the row's own `Examples` table (the first row of a second `Examples:` table is `0` again), and `values` has the row's cells by header, as written, not converted: `{ size: "large", shots: "3" }`. A plain scenario has no `example` key at all.

**`scenario.startedAt`.** A `Date`: when the scenario's first `Before` hook, or its first step, started. Nothing the scenario did is older, so a check can be bounded by it without a slot and a hook of its own. It is one moment for the whole scenario, a retry has its own, and each read of `scenario` gives a new `Date`:

```ts
Then("the order was recorded by this scenario", ({ state, scenario, ensure }) => {
  ensure(state.order.createdAt).not.toBeBefore(scenario.startedAt);
});
```

The clock is this process's `Date.now()`: a time another machine stamped can be ahead of it or behind.

**`step.keyword` and `step.line`.** `keyword` is the word as written in the feature file, trimmed: `"Given"`, `"And"`, `"But"`, `"*"`, or the feature's own language's word. Its type is `string`, not a union of the English keywords. `line` is the step's 1-based line in the feature file. A background step reports its line in the `Background`; a step of an outline row reports its line in the outline, not in the `Examples` table.

**`step.type`.** What the step is, whatever word it is written with: `"context"` (Given), `"action"` (When), `"outcome"` (Then) or `"unknown"`, typed as `StepType`. `And` and `But`, and a language's own words for them, take the type of the step before them, counted over everything the scenario runs: the feature's `Background`, the rule's `Background`, then the scenario's steps. `*` is `"unknown"`, and so is an `And` or `But` that follows a `*` or has no step before it. This is the rule of Cucumber's own pickle compiler. Read `type`, not `keyword`, when a step should behave differently as setup:

```gherkin
Given an open till
And a cup on the counter       # keyword "And", type "context"
When the barista pours
And the customer pays          # keyword "And", type "action"
* the radio plays              # keyword "*", type "unknown"
```

```ts title="src/suite.ts"
BeforeStep(({ step, log }) => {
  if (step.type === "context") {
    log(`setting up: ${step.text}`);
  }
});
```

#### How a step ended: `AfterStep`

In `AfterStep`, `step` also has `status` and, when the step threw, `error`:

```ts
AfterStep(async ({ step, scenario, attach, log }) => {
  if (step.status === "failed") {
    log(`${step.keyword} ${step.text} (line ${step.line}) failed`);
    attach("failure", String(step.error));
  }
});
```

| `step.status` | The step |
| --- | --- |
| `'passed'` | ran and did not throw |
| `'failed'` | threw, or ran past its timeout; `step.error` is what it threw |
| `'pending'` | called `skip(reason)` |
| `'skipped'` | did not run. Part of the type for the steps that come after a failure; a step that does not start has no `AfterStep` hook, so no hook is told this today |

The union grows as the product grows (a new status is an addition, not a break). **Compare with `'passed'`, do not enumerate:** `if (step.status !== "passed")` keeps working, a `switch` that lists the four of today does not know the fifth.

`AfterStep` runs after a step that failed, as it does after one that passed, so a hook can take a screenshot of the page at the moment of failure:

```ts
import { AfterStep } from "./suite";

AfterStep(async ({ step, attach, app }) => {
  if (step.status === "failed") {
    attach(`failure-${step.line}.png`, await app.browser.screenshot());
  }
});
```

An `AfterStep` hook that throws, after a step that failed, reports both failures, the step's first.

#### How a scenario ended: `After`

In `After`, `scenario` also has `status` and, when it failed or ended with no verdict, `error`. The status is the outcome of the `Before` hooks and the steps, and **it is fixed before the first `After` hook runs**: a later `After` hook sees what an earlier one saw, even when the earlier one threw.

```ts
import { After } from "./suite";

After(async ({ scenario, feature, app, log }) => {
  if (scenario.status !== "passed") {
    log(`${feature.uri}: "${scenario.name}" ended ${scenario.status}`);
    await app.diagnostics.dump(scenario.name);
  }
});
```

| `scenario.status` | The scenario |
| --- | --- |
| `'passed'` | its `Before` hooks and its steps passed |
| `'failed'` | a `Before` hook or a step threw; `scenario.error` is what it threw (a step's own error, not the runner's report of it). A failed `Before` hook ends the scenario before any step: `status` is `'failed'` and no `AfterStep` hook ran |
| `'pending'` | a step or a `Before` hook called `skip(reason)` |
| `'skipped'` | in the type, as for a step; the scenario's hooks do not run for a scenario that never started. A scenario with no steps of its own is one: it is skipped with the reason `no-steps` and its hooks do not run ([A scenario with no steps](../../guide/authoring.md#a-scenario-with-no-steps)) |
| `'inconclusive'`, `'judge-error'`, `'budget-exceeded'` | a step called `endScenario` ([Statuses and outcomes](../technical/statuses.md)): the evidence did not decide, the grader failed, or a budget ran out. None is green. `scenario.error` is the signal the step threw, and its message starts with the status |

`error` is the value that was thrown, as it was thrown: not a copy, not redacted, not an `Error` if the code threw something else, so it is `unknown`. It stays in your process. What you write out with it is redacted as everything else is: `log`, `attach` and an error a hook throws go through the redactor ([Secrets](#secrets)), and a secret in `step.error.message` is masked in all three. Writing the object somewhere else (a file you open yourself, a call to another service) is not covered.

`status` and `error` are on `step` in `AfterStep` and on `scenario` in `After` and nowhere else: `Before`, `BeforeStep`, a step and a fixture's factory have no `status`, so reading one is a compile error.

#### A feature fixture that reads `feature`

A feature-scoped fixture is built once per feature file, and its factory has `feature`:

```ts
const root = defineSuite({
  fixtures: () => ({
    // One screenshot folder per feature file: features/shop/orders.feature -> artifacts/features/shop/orders
    artifacts: fixture(
      ({ feature }) => join("artifacts", feature.uri.replace(/\.feature$/u, "")),
      { scope: "feature" }
    ),
  }),
});

root.BeforeFeature(({ feature, log }) => log(`${feature.name}: ${feature.tags.join(" ")}`));
```

#### An outline row in a hook

```ts
Before(({ scenario, app }) => {
  if (scenario.example) {
    // Scenario Outline: ... with Examples | size | shots |
    app.till.preset(scenario.example.values["size"]!, Number(scenario.example.values["shots"]));
  }
});
```

For set-up shared by every row of an outline, use a feature-scoped fixture; there is no `BeforeScenarioOutline` hook.

A failed assertion is an `EnsureError` of `@autometa/assertions`, with `matcher`, `actual` and `expected`, and the library's message: the matcher call, `Expected:` and `Received:`, and a diff when a value is an object or an array. A matcher of the node fails the same way (`expect(received).toBeEven()`, `Expected value to pass toBeEven()`, `Received: 3`), or with the `message` its `check` returned. Where the chain or the matcher names the subject (`{ label }`, `.as()`, `subject`), the first line says the name, `ensure(cups).toBeEven()`, in place of `expect(received)`. `error instanceof EnsureError` is true for the world's `ensure` and the imported one alike.

In a node with `assertions: { mode: "soft" }` the first failure does not stop the step: the step fails at its end with an `EnsureAggregateError` (`2 assertions failed`, each failure numbered, with its own text, in `failures`). A step's own thrown error is listed last. A failed check ends its own chain: `ensure(x).a().b()` reports `a` and does not run `b`, and `.value` of a chain whose check failed throws that failure and ends the step. Write one statement per check, or `ensure.soft(x)`, to report every check:

```ts
ensure(reply).toHaveStatus(200).toHaveHeader("etag");   // reports toHaveStatus only; toHaveHeader does not run
ensure(reply).toHaveStatus(200);                         // one statement per check: both are reported
ensure(reply).toHaveHeader("etag");
ensure.soft(reply).toHaveStatus(200).toHaveHeader("etag"); // or a soft chain: every check runs, no `.value`
```
 Only the node's `ensure` is soft: the imported `ensure` stays hard. `toEqual` compares as the library does: a property that is `undefined` equals a missing one, and a hole in a sparse array equals `undefined`; use `toStrictEqual` for the strict comparison.

An asynchronous matcher (`check` returns a promise) leaves a chain that can be awaited, at that link or any later one: `await ensure(id).toBeStored()` waits there and fails at that line. One that is not awaited is still waited for before the step ends. A matcher's definition exposes `check`, so one matcher can [compose another](../../how-to/assertions/domain-matchers.md#compose-another-matcher).

A key beside `check` is refused, [AM2502](../technical/error-codes.md#am2502). The message belongs to the verdict `check` returns, not to the definition:

```text
AM2502: defineMatcher: unknown key "message" (check returns the message, with its verdict). The keys are check and subject.
```

## `defineParameterType`

```ts
const money = defineParameterType({
  name: "money",
  regexp: /\$(\d+)\.(\d{2})/,
  transformer: (dollars, cents) => Number(dollars) * 100 + Number(cents),
});
```

`regexp` is one `RegExp` or an array. The transformer gets the regexp's capture groups as strings (the whole match when there are none), and may be asynchronous: the handler receives the value.

`resolve` is optional. It is given what the transformer returned and the step's world, runs when the step does, may be asynchronous, and its result is the step's argument:

```ts
const order = defineParameterType({
  name: "order",
  regexp: /the (\w+) order/,
  transformer: (nickname) => nickname,
  resolve: (nickname, world: WorldOf<typeof root>) => world.state.orders.get(nickname),
});
export const counter = root.group("counter", { parameterTypes: [order] });
```

The world is typed `any` until annotated. See [read the scenario with `resolve`](../../how-to/steps-and-data/cucumber-expressions.md#read-the-scenario-with-resolve) for errors, events and `verify`. It applies to table cells and mapped HTTP step tables too. The name must not contain `{`, `}`, `(`, `)`, `\` or `/`, and is unique across the tree ([AM2502](../technical/error-codes.md#am2502) when it is not).

A key the definition does not take is refused, [AM2502](../technical/error-codes.md#am2502). Cucumber's `useForSnippets` and `preferForRegexpMatch` are not options here, and `transform` beside `transformer` is a typo:

```text
AM2502: defineParameterType("drink"): unknown keys "useForSnippets" and "transform" (did you mean "transformer"?). The keys are name, regexp and transformer.
```

### What a transformer gets

A transformer is a pure function of the text it matches. It receives the regexp's capture groups as strings, and nothing else: not the world, and not any state of the run. Conversion happens before the step's handler runs, so the world the step will have does not exist yet. A value that depends on the run is looked up in the step, where the world is:

```ts
const cents = defineParameterType({
  name: "cents",
  regexp: /\d+\.\d{2}/,
  transformer: (text) => Math.round(Number(text) * 100),
});

const { Then } = root.group("checkout", { parameterTypes: [cents] });

// `rates` is a fixture the node or an ancestor declares (see Fixtures). The step reads it; the transformer does not.
Then("the total in {word} is {cents}", (currency: string, cents: number, { app, ensure }) => {
  ensure(cents).toBe(app.rates.toCents(currency));
});
```

Table and doc-string converters are different: they receive the world, by design ([data tables](./data-tables.md)).

## `defineMatcher`

```ts
const toBeBetween = defineMatcher({
  check: (actual: number, low: number, high: number) => ({ pass: actual >= low && actual <= high }),
});
```

`check` returns `{ pass: boolean, message?, actual?, expected? }` or a promise of it (`MatcherVerdict`). The first parameter is the value under test and the rest are the arguments the call passes. Declare it on a node (`assertions: { matchers: { toBeBetween } }`), or have a [package fixture bring it](#a-package-fixture-that-brings-assertions), and call `ensure(5).toBeBetween(1, 10)`, `ensure(5).not.toBeBetween(1, 10)` or `is.toBeBetween(1, 10)`.

`message` says why a check failed. It is text, or a function of whether the check was negated, and it replaces the generic `Expected value to pass ...` line of the failure when the check fails:

```ts
const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({
    pass: MENU.includes(actual),
    message: (negated) => `${actual} is ${negated ? "" : "not "}on the menu (${MENU.join(", ")})`,
  }),
});
```

`check` may also return `actual` and `expected`, which say what a failure shows. `Received:` is `actual` when the verdict has the key, and the whole subject when it does not (an `actual` of `undefined`, such as a missing header, prints no `Received:` line and never the subject); `Expected:` is `expected`, and is left out when there is none. Return them when the subject is large or carries what must not be printed. Both are only read when the check fails:

```ts
type Reply = { status: number; request: { headers: Record<string, string> } };

const toHaveStatus = defineMatcher({
  check: (actual: Reply, expected: number) => ({
    pass: actual.status === expected,
    actual: actual.status,   // not the reply, which carries its request's headers
    expected,
  }),
});

// ensure(reply).toHaveStatus(200) fails with:
//   Expected: 200
//   Received: 500
```

### `Narrowing`: what a matcher proves

`defineMatcher<S, A, N>` takes a third type parameter, `N extends Narrowing`, for a matcher that proves something about its subject. It defaults to `never`: a matcher that does not name one is exactly as it was. The type `MatcherDef<S, A, N, Async>` has the same default (`Async`, whether `check` is asynchronous, defaults to `boolean`: not said), so a matcher annotated `MatcherDef<number>` or `MatcherDef<number, [n: number]>` never narrows; a list that accepts matchers of every kind is `AnyMatcherDef` (`MatcherDef<any, any, any, any>`). `Narrowing` is `{ subject; args; to }`, and a matcher says what it proves by extending it, writing `to` in terms of `this['subject']` (the type the chain holds) and `this['args']` (the arguments of the call, captured as literals):

```ts
import { defineMatcher, type Narrowing } from "@autometa/autometa";

type Reply = { status: 200; data: string } | { status: 404; reason: string };
type WithStatus<R, S> = R extends { status: S } ? R : never;

interface StatusNarrowing extends Narrowing {
  readonly to: WithStatus<this["subject"], this["args"][0]>;
}

const toHaveStatus = defineMatcher<{ status: number }, [expected: number], StatusNarrowing>({
  check: (actual, expected) => ({ pass: actual.status === expected, actual: actual.status, expected }),
});

// declared on a node: assertions: { matchers: { toHaveStatus } }
Then("the order is created", ({ state, ensure }) => {
  const body = ensure(state.reply).toHaveStatus(200).value.data;   // `.value` is the 200 member: `data` is a string
});
```

The narrowing is on the chain the matcher returns, and that chain is only used after the check passed:

| Chain | The subject after the matcher |
| --- | --- |
| `ensure(x).m()` | narrowed. On a node in soft mode and inside `ensure.all` too: there a failed check is collected, the chain ends (what is chained after it does not run), and `.value` of it throws the failure |
| `ensure(x).not.m()` | as it was (a pass proves the opposite) |
| `ensure(x).m()` inside a facet, and a chain a facet method returns (`ensure.<facet>.last().m()`, under `ensure.not` too) | as it was (the facet is read both ways, so its chain says neither; `ensure.always(x)` in a facet is the plain chain and narrows) |
| `ensure.soft(x).m()` | as it was (a soft chain runs every check, and has no `.value`) |

On a node in soft mode a narrowed `.value` is safe to read:

```ts
// the reply is a 500, in a node with assertions: { mode: "soft" }
When("the order is read", ({ state, ensure }) => {
  ensure(state.reply).toHaveStatus(200).value.data.length;
  // the step fails with the status failure, listed once: the chain ended at the failed check, `.value` threw it,
  // so there is no "Cannot read properties of undefined"
});
```

The node's own matchers stay on the narrowed chain, offered by the narrowed subject: after `toHaveStatus(404)` the chain is a `404` reply, and a matcher that needs `data` is not offered. Nothing changes at run time: the type is the only thing a narrowing adds. A matcher that narrows gives its verdict synchronously: an asynchronous `check` with a `Narrowing` is a compile error, because the chain is returned before the verdict arrives. An asynchronous matcher without a `Narrowing` is as it was, and never narrows: `.value` after it is the subject as it was, and a matcher chained after it runs at once (the step or block waits for its verdict).

```ts
const toBeStored = defineMatcher<{ status: number }, [where: string]>({
  check: async (actual, where) => ({ pass: await store.has(where, actual.status) }),   // fine: it names no Narrowing
});
const toHaveStatus = defineMatcher<{ status: number }, [expected: number], StatusNarrowing>({
  check: async (actual, expected) => ({ pass: actual.status === expected }),
  // compile error: Property 'pass' is missing in type 'Promise<...>' but required in type 'MatcherVerdict'
});
```

`Narrowing` is for package authors writing matchers that prove something; a project's own matchers rarely need it.

A node's matcher is on every view of the chain, the same as a built-in: `.not`, `ensure.soft`, `ensure.all`, `each`, `map`, `pluck`, `prop`, `toSatisfyAll`, `toSatisfyAny`, `resolves` and `ensure.eventually`, and one that takes a built-in's name replaces it in all of them. An asynchronous `check` is waited for: by the `ensure.all` block it started in (which then returns a promise to await), by `resolves` and `eventually`, or by the step. The engine's hook for this is `extendEnsure` in [`@autometa/assertions`](./assertions.md#adding-matchers-extendensure).

The types keep the node's matchers where the chain moves: after `as`, `map`, `pluck` and `prop`, and on the chain `each`, `toSatisfyAll` and `toSatisfyAny` give their callback. `ensure(menu.data).pluck("drink").toSatisfyAll((d) => d.toBeOnTheMenu())` type-checks. After a built-in matcher that compares (`toHaveLength`, `toEqual`, ...) the chain's type is the assertions package's own, so put the node's matchers first or start a new chain.

A matcher is not named like a member of the chain the engine uses itself (`not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then`, and its internals such as `fail` and `state`; the error lists them all): [AM2502](../technical/error-codes.md#am2502). A name a built-in matcher has is allowed, and the node's matcher is the one that runs on that node.

## `defineFacet`

A **facet** is a namespace of related assertions on `ensure`: `ensure.response.hasStatus(200)`. `defineFacet` is the only way to declare one, and a plain object in `assertions.facets` is refused ([AM2502](../technical/error-codes.md#am2502)) with a message that says to wrap it.

```ts title="src/suite.ts"
import { defineFacet, defineSuite, type FacetContext } from "@autometa/autometa";

// Written on the context's `ensure`: it negates by itself.
const response = defineFacet(({ ensure, world }: FacetContext<{ app: { client: Client } }>) => ({
  hasStatus: (code: number) => ensure(world.app.client.lastResponse.status).toBe(code),
}));

export const root = defineSuite({
  assertions: { facets: { response } },
  fixtures({ fixture }) {
    return { client: fixture(() => new Client()) };
  },
});
```

```ts
Then("the status is {int}", (code, { ensure }) => ensure.response.hasStatus(code));              // passes when it is `code`
Then("the status is not {int}", (code, { ensure }) => ensure.not.response.hasStatus(code));      // passes when it is not
```

`defineFacet(factory)` takes a function of the facet's context and returns the object of methods that `ensure.<name>` is.

| Context member | Type | Meaning |
| --- | --- | --- |
| `ensure` | `(value, options?) => chain`, and `ensure.always` | this world's `ensure`, so it follows the node's [assertion mode](../../how-to/assertions/assertion-plugins.md#soft-assertions) (a soft node collects the failure). Under `ensure.not.<facet>` it is already negated: `ensure(x)` is `ensure(x).not`. It has the [domain matchers the context names](#a-facet-that-uses-domain-matchers). Its chain is a `FacetChain`: it is negated or not by how the facet is read, so no matcher narrows it and `.value` is the subject as given. `ensure.always(x)` is never negated: it is the plain chain, for a precondition that must hold either way and for a value the facet reads back (`ensure.always(body).toBeDefined().value`) |
| `isNot` | `boolean` | `false` for `ensure.<facet>`, `true` for `ensure.not.<facet>`. For a check written by hand, since `ensure` already knows |
| `world` | what the annotation says; `{}` with none | the world `ensure` belongs to: the running step's or hook's, for the node it runs on |
| `log`, `attach`, `skip`, `unique`, `run`, `cleanup`, `scenario`, `feature`, `is` | as on [the world](#the-world) | that world's own, so a need says only what the suite adds (`app`, `state`). `is` has the library's matcher values and those the context names |

Not every world has all of them, though the context's type says so, since a facet is written apart from where it is read:

| Member | Missing from a facet read in |
| --- | --- |
| `attach`, `skip`, `scenario` | a feature, rule, `BeforeAll` or `BeforeRun` hook (and its `After` form), or a fixture wider than a scenario |
| `feature` | a `BeforeAll`, `AfterAll`, `BeforeRun` or `AfterRun` hook, or a worker- or run-scoped fixture |
| `unique` | a `BeforeRun` or `AfterRun` hook, or a run-scoped fixture |

The facet is built there and works until it uses a missing one, which fails with [AM2510](../technical/error-codes.md#am2510), naming the facet, the member and the scope. A factory may take any of them from the context wherever it is read. `env`, `state`, `app` and `signal` are the suite's or the running step's: ask for them in the need and read them from `world` (read `world.signal` inside the method, since it is the running step's).

```ts
const receipts = defineFacet(({ ensure, attach, unique, world }: FacetContext<{ app: { till: Till } }>) => ({
  printed: () => {
    const receipt = world.app.till.receipt(unique.id("order"));
    attach("receipt", receipt);
    ensure(receipt).toBeDefined();
  },
}));
```

A need that declares a built-in still works, and reads it from `world`.

**A method may return its chain.** `at: (path: string) => ensure(read(path))` lets a step go on: `ensure.json.at("total").toBeGreaterThan(0)`, and `ensure.not.json.at("total").toBe(0)`. The chain is the same type both ways and proves nothing either way. Annotate it as `FacetChain<T>` (exported by `@autometa/autometa`) if you write the return type out. To read a narrowed value in a step, assert on the value itself: `ensure(value).toBeDefined().value`.

**One factory, two polarities.** `ensure.<facet>` is the factory's result with `isNot: false`, and `ensure.not.<facet>` its result with `isNot: true`. The factory runs lazily, the first time a polarity is read, and once for each world and polarity. It does not run for a step that never reads the facet. A world is one scenario's (or hook's) world for one node, so state the facet keeps in the factory's closure belongs to that scenario.

**A facet needs a world.** The facet types what it reads of `world` by annotating its context, `FacetContext<Need>`, with the members it needs. It does not name the suite's own world type, because a facet declared for the root cannot: `WorldOf<typeof root>` would depend on the facet that the root declares, a circular initializer (TS7022). The need is checked against the node the facet is declared on, the way [a step pack's `need<T>()`](#step-packs) is: where the node does not provide it, `ensure.<facet>` is not the facet but a message type, and using it is a compile error that names the facet and what is missing:

```text
facet response needs app.client, which this node does not provide
```

The check is made where the facet is used and not where it is declared, because what a node's own `fixtures() { ... }` method provides is not known while the declaration is being checked. A facet on a group or module may also annotate with `FacetContext<WorldOf<typeof root>>`. `FacetContext` and `defineFacet` are exported by `@autometa/autometa`.

A facet written by hand, for a check `ensure` cannot say, reads `isNot`:

```ts
const lists = defineFacet(({ isNot }) => ({
  isEmpty(list: readonly unknown[]) {
    if ((list.length === 0) === isNot) {
      throw new Error(`expected the list ${isNot ? "not " : ""}to be empty`);
    }
  },
}));
```

#### A facet that uses domain matchers

A facet is written apart from the nodes that declare it, so its context says which domain matchers it uses, as the second type argument of `FacetContext`. They are then on `ensure` and `ensure.always`, in `each` and `toSatisfyAll` callbacks too, under the facet's polarity: `ensure(drink).toBeOnTheMenu()` is negated under `ensure.not.menu`, and `ensure.always` never is.

```ts
import { toBeOnTheMenu } from "./matchers";

const menu = defineFacet(({ ensure }: FacetContext<{}, { toBeOnTheMenu: typeof toBeOnTheMenu }>) => ({
  serves: (drinks: string[]) => ensure(drinks).toSatisfyAll((drink) => drink.toBeOnTheMenu()),
}));

export const root = defineSuite({ assertions: { matchers: { toBeOnTheMenu }, facets: { menu } } });
```

A node that declares the facet without the matcher gets the need's error, `facet menu needs is.toBeOnTheMenu, which this node does not provide`. The node's matcher has to take every subject and every argument list the named one does, or the error says so: one that needs another argument, or checks another kind of value, gives `facet menu needs is.toBeOnTheMenu with the subject, arguments and narrowing its context names, which this node does not provide`. A matcher that [narrows](#narrowing-what-a-matcher-proves) has to prove as much on the node too, since `ensure.always(value).toExist().value` is typed by the named one: a node's matcher that proves nothing, or less, gives the same error. At run time a facet's `ensure` has every matcher of the node, named or not.

**Names.** `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` are members of `ensure` (or reserved for it: `http` is the facet that [a package fixture brings](#a-package-fixture-that-brings-assertions)) and a facet a node declares cannot take them. A facet name is declared once down a branch: a node below cannot replace an inherited facet. Both are compile errors, and [AM2502](../technical/error-codes.md#am2502) when the declaration is not type-checked.

## `current()`

```ts
// src/support/clock.ts
import { root } from "../suite";

export const logNow = (): void => root.current().log("at the till");
```

A helper that reaches a fixture awaits it with `ready`, because the step that calls the helper does not name the fixture:

```ts
// src/support/orders.ts
export const saveOrder = async (order: Order): Promise<void> => {
  const db = await root.current().ready("db");
  await db.insert(order);
};
```

`node.current()` returns the world of the step that is running, so a helper that is not handed the world can use it. Outside a step it throws [AM2502](../technical/error-codes.md#am2502). So does a call made while a fixture's factory runs, in the factory or in a helper it calls. `current()` is the step's world, which can read what the fixture may not (a fixture of a narrower scope, or of its own or a later layer), and a factory is handed its own world. Use that one, and pass it to a helper that needs it:

```ts title="src/suite.ts"
fixtures({ fixture }) {
  return {
    db: fixture((world) => openDb(world), { scope: "worker" }),   // not () => openDb(), with root.current() inside openDb
  };
}
```

What a fixture returns is not its factory: a method of a page object that a step calls later runs in that step, and `current()` there is the step's world. A [facet](#definefacet) is not such a helper: it is handed its world as `ctx.world`.

`current()` answers a step or a hook of its own node, or of a node below it. A step has the world of the node that declares it, whichever feature it runs in, so `shop.current()` called while a step of the root or of another group runs would hand back a world without what `shop` declares. It throws [AM2502](../technical/error-codes.md#am2502) instead. Import `current` from the node the helper is for, or from one above every step that calls it: the root's answers them all.

```ts title="src/groups/shop/till.ts"
import { shop } from "./shop";

export const openTill = () => shop.current().app.till.open();   // AM2502 in a step of the root, or of another group
```

It also throws once the step has ended: in a promise nobody awaited, in a timer, in a listener on something that was opened while the step ran. Await the work before the step ends, and give a listener what it needs when you register it. A cleanup added with `cleanup.add` in a step is given the step back, so `current()` works in it.

## State

A node declares **slots** in `state`. A slot holds one value of a scenario, is empty when the scenario starts, and is dropped when it ends.

```ts
import { response, slot } from "@autometa/autometa";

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
| `response<T>(phrase)` | a slot for the response of one call | a frozen `{ kind: "response", phrase }`. The phrase is non-empty ([AM2502](../technical/error-codes.md#am2502) when it is not). It is recorded in the node's `decl.own.state` and named in [AM2507](../technical/error-codes.md#am2507) |

A node sees the slots it declares and the slots of its ancestors. A sibling's and a descendant's are not visible.

### `world.state`

| Use | Result |
| --- | --- |
| `state.placed = value` | stores `value`. The type must be the slot's |
| `state.placed` | the stored value. Before anything set it: [AM2507](../technical/error-codes.md#am2507) |
| `state.has("placed")` | `true` when the slot was set (even to `undefined`). The name must be a slot the node sees: [AM2502](../technical/error-codes.md#am2502) otherwise |
| `state.other = value` for an undeclared name | throws a `TypeError` (the state object takes no new properties); a compile error in TypeScript |

Slots are not enumerable, so `{ ...state }` and printing the object never read them. `state` is a member of the world in steps, in `Before`, `After`, `BeforeStep` and `AfterStep`, and of `this`. It is **not** a member of the world of `BeforeFeature` and `AfterFeature`, which run once per feature file: the types leave it off, and reading it there is [AM2510](../technical/error-codes.md#am2510).

A scenario's state is kept on the runner's own world for that scenario, and the runner makes a world for each scenario, so nothing is shared between scenarios. There is no state in a worker's or a run's world.

### `state` in a fixture factory

A scenario-scoped fixture's factory (the default: `fixture(factory)` with no `{ scope }`, a plain function, an `override(factory)`) receives the same `state` a step has: the slots the node declares and those it inherits, typed by the slots.

```ts
const orders = root.group("orders", {
  state: { basket: slot<Basket>() },
  fixtures({ layers }) {
    return layers(
      // `state.basket` is this node's own slot, typed `Basket`
      { checkout: ({ state }) => new Checkout(() => state.basket) },
    );
  },
});
```

A fixture of `feature` scope or wider has no `state`, since there is no scenario yet (see [Scopes](#scopes)). Reading a slot nothing has set is [AM2507](../technical/error-codes.md#am2507), as in a step.

### The node's `state` handles

`const { state } = orders` gives a handle for each slot the node sees:

| Call | Result |
| --- | --- |
| `state.placed.get()` | the value of the running scenario's slot ([AM2507](../technical/error-codes.md#am2507) when unset) |
| `state.placed.set(value)` | stores it |
| `state.placed.has()` | whether it is set |

A handle finds the running scenario itself, so a helper needs no world. It works in a step or hook of the node that declares the slot, or of a node below it. From anywhere else (no running step, a feature hook, the factory of a worker, run or feature fixture, a node that does not see the slot) it throws [AM2510](../technical/error-codes.md#am2510).

### Redeclaring a slot

A descendant may declare a slot its ancestor declared, as the same slot: both declarations name one value. The type check holds the second declaration to the first's type (`state slot customer is inherited with another type: use the same type, or pick another name`). At run time the node compares what it holds, the kind and a response's phrase: a `response(...)` where the ancestor has a `slot()` (or the reverse), or another phrase, is [AM2509](../technical/error-codes.md#am2509). Siblings may use a name for slots of different types and kinds.

`has` is the name of `state.has(...)` and cannot be a slot: a compile error, and [AM2508](../technical/error-codes.md#am2508) when the declaration is not type-checked.

### What `response(...)` does today

A `response<T>(phrase)` slot behaves as a `slot<T>()` that carries its phrase. The phrase is recorded in the declaration and names the slot in errors. Matching a `{response}` parameter in step text and stamping the phrase on the HTTP client's ledger entries need the parameter type and the client, which are later work; the phrase is what they will use.

## Step packs

```ts
import { defineStepPack, need, slot } from "@autometa/autometa";

const orderSteps = defineStepPack(
  "order-steps",
  { requires: { world: need<{ http: Http }>(), parameterTypes: [drink] }, state: { order: slot<Order>() } },
  ({ Given, When, Then, state }) => { /* steps */ }
);

export const bills = api.module("bills", { use: [orderSteps] });
```

| Call | Returns | Notes |
| --- | --- | --- |
| `defineStepPack(name, options, register)` | a pack | `options` is `{}` or holds `requires` and `state`. `register` runs once, immediately. A pack's steps take the same options as a node's, refused the same way: `Given("a slow cup", { timout: 5000 }, fn)` in the pack `cafe` is `AM2502: Given("a slow cup") in the step pack "cafe": unknown option "timout" (did you mean "timeout"?). The options are timeout, table, transpose, docString and perf.` |
| `defineStepPack(node, name, register)` | an anchored pack | takes the world and the parameter types of `node` as they are, and attaches to `node` and the nodes below it |
| `defineStepPack(node, name, { state }, register)` | an anchored pack with state | as above, with private state |
| `need<T>()` | a marker | `requires.world`: what a pack's steps read from the world. Checked at the node the pack is attached to |
| `pack.state.<slot>` | `get()`, `has()` | the pack's read-only handles; see below. `set` is on `state` in the `register` callback only |

**`requires`** has two keys. `world: need<T>()` is a type: a node whose world is not assignable to `T` does not compile with the pack in `use`, and the message names the missing members (`step pack http-status needs http, statusCode, which this node does not provide`). The node's world includes what the node's own `fixtures()` declares, so a node can meet the need itself ([an example](../../guide/suite-tree.md#a-need-the-node-provides-itself)). `parameterTypes` is a list of `defineParameterType` values the expressions of the pack use: the node or a node above it must register them. Run time checks this part only ([AM2528](../technical/error-codes.md#am2528)); a type is gone at run time. An anchored pack has no `requires`: its need is the anchor's world, without `ensure` and `is`. A node below the anchor has every matcher and facet the anchor has, and may add its own, so it still takes the pack.

**An anchored pack and the node's matchers.** The pack's steps are typed with the anchor's whole world, so they see the anchor's matchers and not a module's. A module below the anchor that adds a matcher of its own still takes the pack:

```ts
import { defineMatcher, defineStepPack } from "@autometa/autometa";
import { admin } from "./groups/admin/node";

const isUpperCase = defineMatcher({ check: (actual: string) => ({ pass: actual === actual.toUpperCase() }) });

// the pack uses the built-in matchers only: its steps see the anchor's matchers, not the module's
export const adminExtras = defineStepPack(admin, "admin-extras", ({ Then }) => {
  Then("the reply is {string}", (text: string, { ensure }) => {
    ensure(text).toBe(text.trim());
  });
});

// `reports` adds a matcher; `admin-extras` still attaches, because the pack's need leaves out `ensure` and `is`
export const reports = admin.module("reports", {
  assertions: { matchers: { isUpperCase } },
  use: [adminExtras],
});
```

**`register` is synchronous.** A function that returns a promise is [AM2502](../technical/error-codes.md#am2502) (and a type error): register every step before it returns, and do asynchronous work inside the steps.

**What `register` receives.** `Given`, `When` and `Then`, and `state` (the same handles as `pack.state`). Nothing else: a pack holds steps, so no hooks and no fixtures. A step's world holds `ensure`, `is`, `log`, `signal`, `cleanup`, `scenario`, `attach`, `skip`, `step`, and `table` and `docString` (what the step declares), what `requires.world` names, and `ready(name)` for the fixtures the pack asked for (the awaited read, as on any world). It has no `state` and no `env`: a pack that reads an environment variable declares it with `need`, or reads a fixture the node builds from it.

**`use`.** `use: [pack, ...]` on any node. Each pack registers its steps on that node, as if the node had written them: they follow the node's `stepScoping` rule (the root's to every feature, a group's to its features and modules, a module's to its own features), run with the world of that node, and convert with the parameter types of that node's chain. Every node that lists a pack registers its own copy of the steps, owned by that node, so a group that overrides a fixture and lists the pack again runs the steps with its own world; the nearer copy wins as for any inherited step, and copies on different nodes are not twins. A pack is identified by its object: the same pack twice on one node is one attachment, and two different packs with one name on a chain are [AM2527](../technical/error-codes.md#am2527).

**Private state.** A `state` entry is a `slot<T>()` or a `response<T>(phrase)`. The store belongs to the pack and the scenario: every attachment of the pack on a chain reads and writes the same one, and the next scenario starts empty. Pack slots are never on `world.state`, and the node's `state` does not list them. `pack.state.<slot>` has `get()` and `has()` and no `set`: the pack's own steps write, through `state` in `register`, and everything else reads. `get()` works from a step or hook that runs on a node with the pack attached on its chain; anywhere else it is [AM2510](../technical/error-codes.md#am2510). An unset read is [AM2507](../technical/error-codes.md#am2507), and the message names the pack.

**In the model and the plan.** A pack's step is a step of the node the pack is attached to, with `pack: "<name>"` in its definition. A duplicate or an ambiguity ([AM2107](../technical/error-codes.md#am2107), [AM2102](../technical/error-codes.md#am2102) and the other plan messages that describe a step) is reported as for any step, and the message names the pack. A pack's steps are not in the unused report ([AM2109](../technical/error-codes.md#am2109)). `autometa steps` shows `[node, pack name]`.

## Fixtures

A fixture is a value a node builds for the steps and hooks beneath it: a client, a database handle, a clock. A node declares them with a `fixtures` method; its steps read them from `app`.

```ts title="src/groups/cafe/node.ts"
import { root } from "../../suite";

export const cafe = root.group("cafe", {
  fixtures({ fixture, override }) {
    return {
      till: () => new Till(),                                        // one per scenario
      menu: fixture(() => loadMenu(), { scope: "worker" }),          // one per worker: a test file on Vitest and Jest, the worker process on Playwright
      http: override(({ http }) => withBaseUrl(http, "/cafe")),      // replaces the inherited http (see below)
    };
  },
});
```

`fixtures` must be a method (an object is [AM2502](../technical/error-codes.md#am2502)). It is called once, when the node is created, and gets the kit `{ fixture, override, layers }`.

| Function | What it declares |
| --- | --- |
| a plain factory | a scenario-scoped fixture: built on first read in a scenario, torn down when the scenario ends |
| `fixture(factory, { scope })` | the same, with a scope: `"run"`, `"worker"`, `"vu"`, `"feature"` or `"scenario"` (the default) |
| `fixture(factory, { scope: "run" })` | one value for the whole run, and the value is [data](#a-run-fixtures-value-is-data): a function, a class instance or a `Map` in it is a compile error, and [AM2535](../technical/error-codes.md#am2535) at run time |
| `override(factory)` | replaces an inherited fixture of the same name and keeps its scope |
| `override(factory, { scope })` | replaces it and may widen the scope (`scenario` to `worker`). Narrowing is a compile error and [AM2512](../technical/error-codes.md#am2512) at run time |
| `packageFixture(factory, { scope })` | a fixture that is placed at the top of the world (`world.<name>`) next to `app`, so that a step pack's fixtures do not collide with a project's. [`httpClient`](./http-client.md#the-httpclient-fixture) is built on it |
| `packageFixture(factory, { scope, assertions })` | the same, and it [brings matchers and facets](#a-package-fixture-that-brings-assertions) to the node that declares it and every node below |
| `layers({...}, {...})` | up to four objects, in order. A fixture in a layer reads the node's inherited fixtures and those of the layers above it |

A key an options argument does not take is refused, [AM2502](../technical/error-codes.md#am2502): `fixture`, `override` and `packageFixture` take `scope` (and `packageFixture` also `assertions`). The message names the call and the nearest option when the key is a typo:

```text
AM2502: fixture(factory, options): unknown option "lazy". The only option is scope.
AM2502: override(factory, options): unknown option "scop" (did you mean "scope"?). The only option is scope.
AM2502: packageFixture(factory, options): unknown option "lazy". The options are scope and assertions.
```

### A package fixture that brings assertions

For package authors. A package that gives a project a fixture often gives it assertions about what the fixture produces: a client and a matcher for its replies, a page and a facet for what is on it. `packageFixture` takes them in an `assertions` option, so a project writes nothing but the fixture:

```ts title="@acme/till: src/index.ts"
import { defineFacet, defineMatcher, packageFixture } from "@autometa/autometa";

export const tillMatchers = {
  toBeOpen: defineMatcher({ check: (actual: Till) => ({ pass: actual.open }) }),
  toHaveTotal: defineMatcher({
    check: (actual: Till, expected: number) => ({ pass: actual.total === expected, actual: actual.total, expected }),
  }),
};

const takings = defineFacet(({ ensure }) => ({
  today: (till: Till) => ensure(till.takings).toBeGreaterThan(0),
}));

export const tillFixture = (options: TillOptions) =>
  packageFixture(({ env }) => new Till(env.TILL_URL, options), {
    scope: "worker",
    assertions: { from: "@acme/till", matchers: tillMatchers, facets: { takings } },
  });
```

```ts title="a project: src/suite.ts"
export const root = defineSuite({
  fixtures() {
    return { till: tillFixture({ currency: "EUR" }) };
  },
});

// in any step on the root, or on a node below it:
Then("the till is open and has taken nothing", ({ till, ensure }) => {
  ensure(till).toBeOpen().toHaveTotal(0);
  ensure.not.takings.today(till);
});
```

The node that declares the fixture has the matchers and facets as if it had declared them in its own `assertions`, and every node below inherits them. They are on the chain and on `is` (`is.toBeOpen()`) like any matcher of the node, and `ensure.takings` is typed like any facet. The fixture's key and its scope do not matter. A node with no such fixture has none of them, and a tree of a project that never uses the package pays nothing: a node that has no bringing fixture is type-checked exactly as before.

| `assertions` key | What it takes |
| --- | --- |
| `from` | the package's name (`"@acme/till"`). Required, and not empty. It tells two fixtures of one package apart from two packages that clash |
| `matchers` | an object of [`defineMatcher`](#definematcher) values: the same objects the package exports, never copies |
| `facets` | an object of [`defineFacet`](#definefacet) values |

Only `packageFixture` takes the option. `fixture(...)` and `override(...)` do not: TypeScript rejects the key, and a call that is not type-checked fails with [AM2502](../technical/error-codes.md#am2502) ("only a package fixture brings assertions; declare yours in the node's `assertions`"). An `override(...)` of a package fixture brings nothing of its own, and what the fixture it replaces brought stays: it was brought to the node that declared the fixture, which is above the override.

**When a name is brought twice, or is already there.** A name is on a chain once:

| The name is brought, and ... | What happens |
| --- | --- |
| another fixture of the same `from` on the chain brings it too (two clients, or the package loaded twice, once as ESM and once as CommonJS) | one matcher, and the first stays. Silent |
| the node or an ancestor declares the **same value** in `assertions` (a tree that opted in with `...tillMatchers` and has the fixture too) | one matcher. Silent |
| the node or an ancestor declares a **different value** under that name | [AM2502](../technical/error-codes.md#am2502), naming the fixture, its `from` and the node. If the declared one is the package's own, drop it from `assertions` there: the fixture brings it |
| another package (a different `from`) brings it | [AM2502](../technical/error-codes.md#am2502), naming both fixtures |
| a node **below** the one that has it declares it | the usual inherited-name error: "is inherited. A matcher cannot be replaced; pick another name" (a compile error, and [AM2502](../technical/error-codes.md#am2502) when not type-checked), with where it was brought from |

A brought matcher may not take a name `ensure` chains keep for themselves (`not`, `value`, `tap`, ...), and a brought facet may not be called `soft`, `all`, `eventually`, `not`, `always` or `world`: the package fixture is refused when it is declared, with [AM2502](../technical/error-codes.md#am2502). `http` is the one name a facet cannot take on a node and a package fixture can: it is kept for the facet `@autometa/http` brings. `httpClient()` is the first package fixture of this kind: it brings `toHaveStatus`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` (the same `httpMatchers` object `@autometa/autometa` exports, never copies) and the `http` facet (`ensure.http.last(...)`), with `from` `"@autometa/http"`; a tree with no client opts in to the matchers with `assertions: { matchers: { ...httpMatchers } }`, which the fixture then treats as the same value, silently ([HTTP assertions](./assertions.md#http-assertions)). `toHaveStatus` is also the first matcher that narrows (see [`Narrowing`](#narrowing-what-a-matcher-proves)). A brought facet's need of the node's world is checked where the fixture is declared, as a facet declared in `assertions` is. A facet that is written as `defineFacet(({ world }: FacetContext<{ app: { clock: Clock } }>) => ...)` needs `app.clock` of the node that declares the fixture (its own `fixtures`, an earlier layer, or what it inherits). A node that does not have it gets `ensure.today` as a compile error that names the facet and what is missing (`facet today needs app.clock, which this node does not provide`), the same text as for a declared facet. The check is made by the compiler only, for brought and declared facets alike: nothing is checked when the suite runs, so a call that is not type-checked reaches the facet and fails in it. A facet can need the fixture that brings it (`FacetContext<{ till: Till }>`): the fixture is on the node that declares it, so that need is always met.

What a node brought is recorded where the tree is read: the node's `own.matchers` and `own.facets` hold what it brought as well as what it declared (so the executor and `format-failure` read one list), and its declaration, which the collector reads, lists the names in `matchers` and `facets` and adds `brought`, by the fixture's key, with the package and the names:

```ts
root.decl.own.matchers;   // ["toBeOpen", "toHaveTotal"]
root.decl.own.brought;    // { till: { from: "@acme/till", matchers: ["toBeOpen", "toHaveTotal"], facets: ["takings"] } }
```

A fixture that added nothing, because every name was already there, is not listed.

The cafe example has a small one to read and run: `printerFixture()` in [`examples/suite-tree-cafe/src/printer.ts`](https://github.com/Bendat/autometa/blob/main/examples/suite-tree-cafe/src/printer.ts) is a package fixture written as a package would write it, with a matcher (`toFitTheTape`) and a facet (`ensure.tape.shows`). The `api/tabs` module declares `printer: printerFixture()` and nothing in its `assertions`, and [`receipts.feature`](https://github.com/Bendat/autometa/blob/main/examples/suite-tree-cafe/src/groups/api/tabs/receipts.feature) has steps that use both.

### What a factory receives

A factory receives the world a fixture can read, with `app` holding the fixtures visible where the factory is declared: the inherited ones and those of earlier layers. Not its own layer, a later layer, or itself.

```ts
fixtures({ layers }) {
  return layers(
    { orders: () => new OrdersRepo() },
    { client: ({ app }) => new OrdersClient(app.orders) },   // reads "orders", from the layer above
  );
}
```

This is the same rule a function parameter has: a layer is a position in the node, and reading later is a compile error. The error names the layer:

```text
this is layer 1 of the node, and it reads only the fixtures its node inherits: a fixture declared in this layer or a later one cannot be read here
```

Because a fixture reads only what is declared before it, no cycle can be written. It also means an override and a fixture that depends on it must be in different layers. A fixture that reads a name its own layer overrides is [AM2518](../technical/error-codes.md#am2518) on its first read, because it would get the inherited value, not the override beside it.

```ts
fixtures({ layers, override }) {
  return layers(
    { http: override(({ http }) => withBaseUrl(http, "/cafe")) },
    { client: ({ app }) => new CafeClient(app.http) },        // reads the overridden http
  );
}
```

A factory's world has `env`, `app`, `log`, `signal`, `cleanup`, `ensure`, `is`, `ready` and `run` at every scope, `unique` at every scope but `run`, `feature` at feature and scenario scope, and `state`, `scenario`, `attach` and `skip` at scenario scope. It never has `step`, `table` or `docString`: a fixture is built once and outlives the step that read it first.

### Scopes

| Scope | Lives for | Reads |
| --- | --- | --- |
| `run` | the whole run: everything one command runs. Its value is [data](#a-run-fixtures-value-is-data). The standalone runtime keeps it, with or without workers; a host where no process is the whole run refuses it ([AM2534](../technical/error-codes.md#am2534)) | `run` |
| `worker` | one worker | `run`, `worker` |
| `vu` | one virtual user of a [load](../../how-to/running/run-a-load-test.md#sign-in-once-per-virtual-user): from their first read until the load ends. On every other run, one worker | `run`, `worker`, `vu` |
| `feature` | one feature file | `run`, `worker`, `feature` |
| `scenario` | one scenario | all |

`vu` and `feature` stand side by side within a worker, so neither reads the other, and an `override` cannot turn one into the other ([AM2512](../technical/error-codes.md#am2512)). A user keeps their fixtures from one feature file to the next, and every user shares a feature file's. A `vu` factory has no `state`, `scenario` or `feature`, as a `worker` factory has none. No hook is `vu`-scoped.

In a load each user has an instance of their own, also when several users share a process. Users are told apart by their load group and their number in it, so what a warm-up built is kept into the measured load. The smoke iteration is a user of its own.

A run-scoped fixture that starts the services a run needs on the standalone runtime is written up in [Start the services a run needs](../../how-to/running/services-for-a-run.md). A fixture depends only on fixtures of its own scope or a wider one. TypeScript reports a read of a narrower one, with a message naming both; [AM2513](../technical/error-codes.md#am2513) is the run-time check for what the types cannot see, such as a narrower fixture handed on unchanged. A worker or run fixture's world has no `state`, no scenario and no `cleanup` of a scenario. `current()` and the state handles do not step around the rule: `current()` in a factory is [AM2502](../technical/error-codes.md#am2502), and a handle in the factory of a worker, run or feature fixture is [AM2510](../technical/error-codes.md#am2510).

The plan also warns when a fixture's factory, or a process hook (`BeforeRun`, `AfterRun`, `BeforeAll`, `AfterAll`), names a narrower fixture in its text ([AM2531](../technical/error-codes.md#am2531)): the warning names the node, the fixture or hook, and both scopes, and a warning is exit 4 under `verify --strict`. The run errors with [AM2513](../technical/error-codes.md#am2513) when the read happens, so a warning that is a false alarm (a word in a string, a variable with a fixture's name) costs nothing at run time.

A worker-, vu- or feature-scoped fixture mints collision-free ids for what it seeds with [`unique`](../../how-to/steps-and-data/unique-test-data.md#seed-data-once-for-a-feature). A name lasts as long as the fixture's scope:

```ts
menu: fixture(({ unique }) => ({ id: unique.id("menu") }), { scope: "feature" }),   // one id for the whole feature
```

### A run fixture's value is data

A `run` fixture is made once, for the whole run, and everything that reads it gets that one value: a step, a hook, a narrower fixture, the `AfterRun` hooks, and the fixture's own `cleanup`. So its value is **data**. What counts as data is the same on every host and with any number of workers, so a suite never passes with one worker and fails with four.

| Is data | Is not data |
| --- | --- |
| `string`, `number`, `boolean`, `bigint`, `null`, `undefined` | a function, a symbol |
| `Date`, `Uint8Array` that owns its whole buffer | an instance of a class: a client, a connection, a `Map`, a `Set`, a promise, an `Error` |
| an array of data | an object with a getter or a setter, or a symbol key |
| a plain object of data (its prototype is `Object.prototype` or none) | an object that contains itself |
| | a non-enumerable property (`Object.defineProperty` without `enumerable: true`) |
| | a `Proxy` |
| | bytes that are part of a larger buffer (`subarray`), or of a shared or resizable one: copy them, `bytes.slice()` |
| | bytes that are sealed or not extensible |

Build the live object in a `worker` fixture, from the data. A run fixture returns what a worker needs to build it (an address, a token, ids), and what only the teardown needs stays in the factory's closure and ends with `cleanup.add`:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // Data: built once, the same value for every reader.
      cafe: fixture(
        async ({ cleanup }) => {
          const server = await startCafe();                 // live, and it stays here
          cleanup.add("stop the café", () => server.stop());
          return { url: server.url, adminToken: server.adminToken, menuIds: server.menuIds };
        },
        { scope: "run" }
      ),
      // Live: one client per worker, built from the data.
      client: fixture(({ app }) => new CafeClient(app.cafe.url, app.cafe.adminToken), { scope: "worker" }),
    };
  },
});
```

Three things follow:

1. **It is checked when the factory finishes**, before anyone reads the value. One walk over the value stops at the first member that is not data, and the fixture fails with [AM2535](../technical/error-codes.md#am2535), which names the path (`cafe.client is a CafeClient (a class instance)`) and says what to write instead. Every read repeats that failure, as it does for any fixture whose factory threw ([AM2515](../technical/error-codes.md#am2515)). What the factory opened with `cleanup.add` before it returned is still closed. `structuredClone` is not the check: it copies a class instance without its methods and says nothing.
2. **It is frozen**, deeply. A step that writes to it gets JavaScript's own `TypeError` ("Cannot assign to read only property") at the line that wrote, and there is no update channel. A `Date` is frozen too, but freezing does not stop `setTime` and the other setters, and a non-empty `Uint8Array` cannot be frozen: a change to either changes that process's copy only. Treat both as read-only.
3. **It is typed.** `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with `RunData<T>`, which is also exported as a type. A function member, a class with methods, a `Map`, a `Set`, a promise or a symbol is a compile error at the factory, and the value is read-only wherever it is read:

```ts
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      ok: fixture(() => ({ url: "http://127.0.0.1:4010", seeded: [{ id: 1, at: new Date() }] }), { scope: "run" }),
      // @ts-expect-error  a function member cannot be run data
      stop: fixture(() => ({ url: "x", stop: () => undefined }), { scope: "run" }),
      // @ts-expect-error  a class with methods cannot be run data
      client: fixture(() => new CafeClient("x"), { scope: "run" }),
    };
  },
});
```

A class that has fields and no methods looks like a plain object to the compiler, so the types cannot refuse it and AM2535 does at run time. The same goes for an `override` of a run fixture that names no scope: it keeps the scope, and the run-time check applies. The other scopes (`worker`, `vu`, `feature`, `scenario`) hold anything.

`BeforeRun` produces nothing by itself: a hook returns nothing and has no slot that outlives it. What set-up produces for others to read is a run fixture's value, and a `BeforeRun` that needs it reads the fixture. Today a run fixture is built by the standalone runtime only ([AM2534](../technical/error-codes.md#am2534) on the other hosts), and the rule is checked wherever a run fixture is built.

### Creation and teardown

A fixture is created on its first read, once per scope: every read in the same scope gets the same value. It is torn down when its scope ends, last created first, so a fixture is undone before the ones it read. A factory registers a teardown with `cleanup.add(label, fn)` on the world it receives:

```ts
db: fixture(async ({ cleanup }) => {
  const db = await connect();
  cleanup.add("close the db", () => db.close());
  return db;
}, { scope: "worker" }),
```

Every teardown runs; failures are reported together. A factory that throws fails every later read in its scope with [AM2515](../technical/error-codes.md#am2515).

A `vu` fixture in a load is the exception: the failure lasts for the iteration it happened in. At the start of the user's next iteration, what the failed factory had registered with `cleanup.add` is undone and the next read builds the fixture again. A factory that has not settled is not a failure, so the user's next read waits for it.

While a scope unwinds, a teardown can still read the fixtures of that scope that are ready, so a cleanup can use the client it cleans up with. A fixture is undone before the ones it read, so they are still there when its cleanup runs:

```ts
repo: ({ app, cleanup }) => {
  const db = app.db;                         // read in the factory, so it is created first
  cleanup.add("empty the repo", () => app.db.truncate("repo"));   // runs before db is closed
  return new Repo(db);
},
```

Nothing is created while a scope unwinds: a teardown that reads a fixture that was never read in that scope gets [AM2516](../technical/error-codes.md#am2516). Once the unwinding is over the scope is closed, and a read, or a `cleanup.add` from a callback that outlives the scope, is [AM2516](../technical/error-codes.md#am2516) too, so a cleanup is never dropped silently.

A factory's `signal` belongs to the scope the fixture lives in: it aborts when that scope starts to end, not when the step that happened to read the fixture ends. A factory that opens something slow can pass it on (`fetch(url, { signal })`). A fixture that is still being created when its scope ends is waited for a short while (two seconds); after that it is abandoned, the other teardowns run, and the end of the scope reports `AM2515` naming the fixture. What the factory had registered with `cleanup.add` by then is undone at once, before the scope's other teardowns; what it registers after that is undone if it ever finishes, and a failure of that late cleanup is reported as a process warning with code `AM2515`, because the scope has already reported. Nothing runs twice.

A step's own `cleanup.add` and a fixture's teardown run in one order, last added first, and a step's cleanup reads the fixtures the step read the same way: `cleanup.add("void the order", () => app.till.void())` finds `till` while the scenario unwinds, because it is ready. A name the step never read is not created then (AM2516).

A fixture name is a plain identifier (letters, digits, `_`, `$`, not starting with a digit), because a step finds its fixtures by the names in its text: `orderService`, not `'order-service'` ([AM2511](../technical/error-codes.md#am2511)).

### Scopes on each host

A scope's fixtures live in a store that the executor keeps for it. The stores and what ends them:

| Scope | Store | Ends |
| --- | --- | --- |
| `scenario` | the scenario's world | after the scenario's `After` hooks, in one order with the scenario's `cleanup.add` |
| `feature` | the feature's environment | after the feature's `AfterFeature` hooks and the cleanups they registered |
| `vu` | the virtual user; with no load, the worker's store | when the host ends the worker, before the `AfterAll` hooks: every user's at once, each last created first |
| `worker`, `run` | the process (with workers, the run's store is the command's process: see below) (kept as [shared state](../../concepts/for-tool-authors/shared-state.md), so two copies of the package agree) | when the host ends the worker: `AfterAll` hooks, the worker's fixtures, `AfterRun` hooks, the run's fixtures. That is the last root-level `afterAll` of the test file on Vitest and Jest, the worker's own teardown on Playwright, and the end of the run on standalone |

A run is everything one command runs, so only a host that can do something once for all of it can honour `run` and `BeforeRun` / `AfterRun`. The standalone runtime can: one process is the whole run, and with workers the command's process stays with it from start to end. Vitest, Jest and Playwright run each test file apart from the others, in one process or in several, so they do not: a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches does not load there, and fails with [AM2534](../technical/error-codes.md#am2534) before any scenario. The check is on what is declared, not on what is read or run: a `run` fixture of a node in the feature's chain (or of a node that owns a step or hook the feature sees), declared with `fixture`, `override(..., { scope: "run" })` or `packageFixture`, and every `BeforeRun` or `AfterRun` among the feature's hooks, whatever their `tags`. One error lists them all. `worker`, `BeforeAll` and `AfterAll` are never refused; on those hosts they are what `run` and `BeforeRun` / `AfterRun` used to be.

What each host makes of a run and a worker. A worker is the widest thing a host itself keeps for a test's own state in one process, and `worker` scope, `BeforeAll` and `AfterAll` mean once for that:

| Host | The run | A worker is | `worker` fixtures, `BeforeAll` and `AfterAll` last for |
| --- | --- | --- | --- |
| Standalone (`autometa run --standalone`, one worker) | the one process: `run` fixtures and `BeforeRun` / `AfterRun` once for the whole run | the one process | the whole run, across all feature files |
| Standalone with `--workers` above `1` | the command's process: `BeforeRun` there before any worker starts, `AfterRun` there after the last one ends, a `run` fixture built there and copied to each worker | one worker process, which runs a queue of whole feature files | every feature file that worker runs, until it ends |
| Vitest | no process is the whole run: refused, AM2534 | one test file, which is one feature file | that test file |
| Jest | no process is the whole run: refused, AM2534 | one test file, which is one feature file | that test file |
| Playwright | no process is the whole run: refused, AM2534 | the worker process, for as long as Playwright keeps it | every feature of every spec file the worker runs, until its last test, or until a failed test makes Playwright end it and start another |

Vitest and Jest give a test nothing wider than a file that it can end, so the file is their worker in every setting. Vitest with `isolate: false` (or one fork or thread) may reuse module state from one file to the next, but it ends a worker from outside: nothing a suite registered runs then, so a store that lived that long could never be torn down, and `AfterAll` would not run. Each file still builds its own `worker` fixtures and runs its own `BeforeAll` and `AfterAll`. Jest with `--runInBand` is one process, but gives each file its own module registry and globals, so a file is all a store can see. Playwright has a worker of its own, in the sense `{ scope: "worker" }` is borrowed from: the runtime ends the stores in the teardown of one automatic, worker-scoped fixture, so they end when Playwright ends the worker. After a failed test Playwright ends that worker (`AfterAll` and the fixtures' cleanup run then) and starts another for the tests that are left, which builds its own.

**What a portable suite may count on.** A `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host: on Playwright it does, on Vitest and Jest it does not. A fixture that must be new for each feature file is `{ scope: "feature" }`, with `BeforeFeature` / `AfterFeature`: on every host that is exactly the life `worker` had on Playwright in the release candidates.

**The run with workers.** The command's process runs every `BeforeRun` hook that a feature with something to run reaches, in the usual order, before it starts a worker, and the workers start with the environment as it is then. A run fixture is built in that process on the first read by anyone, once, and each worker that reads it is sent a copy: the value is data, so the copy is the same value, frozen the same way, and `log` in its factory writes to the terminal. In a worker the read waits, so it is read as an [asynchronous fixture](#asynchronous-factories) is, whatever its factory returns. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A `BeforeRun` hook that failed fails the features that reach it, in whichever worker runs them; what it threw is written once, under its name.

A host says which it is through the `host` option of `featureEntry` (`{ name, wholeRun, worker, run }`): `worker` is the words for what a worker is on that host, which AM2534 uses ("one test file" when left out), and `run` is how a process that is not the whole run reaches what is, so that nothing is refused (the standalone runtime's workers give it). Vitest and Jest pass `wholeRun: false` and `worker: "one test file"`, Playwright passes `wholeRun: false` and `worker: "one worker process"`, and the standalone runtime passes `wholeRun: true`. A caller that leaves it out is its own run, as it always was ([Running without the CLI](../../concepts/for-tool-authors/running-without-the-cli.md)).

For something that must happen once for every file on those hosts, such as starting a service or seeding a database, use the host's own global setup and hand what it made to the suite through env.

`BeforeRun` (standalone only) runs once per run, before any feature runs, with and without `--workers`. `BeforeAll` runs once per worker (once per process on standalone), before the first feature's `BeforeFeature` hooks. A failed one fails every feature that needs it. `AfterAll` and `AfterRun` run once per worker (the run, on standalone), when the host ends it, for the features that ran, and they run even when a `BeforeAll`, `BeforeRun` or `BeforeFeature` hook failed: the feature's after-hooks always run, and it is those that hand `AfterAll` and `AfterRun` to the end of the host. If no scenario of a feature runs, none of its hooks do, and a fixture nobody read is never built.

#### When a feature or process hook fails

A failed set-up hook fails the scenarios that depend on it, and a failed tear-down hook fails the run. The hooks are `BeforeFeature`, `BeforeRule`, `BeforeRun` and `BeforeAll` (set-up), and `AfterFeature`, `AfterRule`, `AfterAll` and `AfterRun` (tear-down).

| Hook that threw | Scenarios | Run |
| --- | --- | --- |
| `BeforeFeature` | every scenario of that feature fails with the hook's error, and runs none of its own hooks or steps; the other features are not affected | fails (standalone: exit code 1) |
| `BeforeRule` | every scenario of that rule fails with the hook's error, and runs none of its own hooks or steps; the feature's other scenarios and its other rules are not affected | fails (standalone: exit code 1) |
| `BeforeRun`, `BeforeAll` | every scenario of every feature that needs the hook fails with the same error, and runs none of its own hooks or steps | fails |
| `AfterFeature`, `AfterRule`, `AfterAll`, `AfterRun` | keep their results: the failure belongs to no scenario | fails, and the standalone summary names the hook. On Playwright it is an error outside any test: Playwright prints the hook's error with its stack, counts it as "1 error was not a part of any test", and exits with code 1, with every scenario still passed |

A failed set-up hook does not stop what ends the scenario: each scenario's own `After` hooks still run, as they do when a scenario's own `Before` hook fails, and see the scenario as failed with the hook's error. The feature's `AfterFeature` hooks, and the `AfterAll` and `AfterRun` hooks it handed to the end of the process, run too.

In a standalone run a failed `BeforeRun` is written once, under its name and its node, and each scenario it reaches says which hook stopped it, with and without `--workers`:

```text
✗ BeforeRun "open the till" of "root"
  Error: the till would not open
Feature: Orders
  ✗ Scenario: an order is taken (1 ms)
    ○ Given an order is placed
    Error: BeforeRun "open the till" of "root" failed, so this scenario did not run. Its error is reported once, under that hook.
```

A failed `BeforeAll` is named in each scenario it fails, as a failed line with the hook's name, or `BeforeAll hook` when it has none, and where it is written:

```text
  ✗ Scenario: an order is taken (1 ms)
    ✗ BeforeAll: open the till  src/suite.ts:7
        Error: the till would not open
    ○ Given an order is placed
```

A value either hook threw that is not an `Error` (`throw "till is jammed"`) is shown as what it says. With `--format messages`, the failed case of a `BeforeAll` has a message that starts with `BeforeAll hook "open the till" (src/suite.ts:7) failed`. A failed `BeforeRun` is one run hook with its error, and each case it reached has the line above ([A run with workers](../technical/messages.md#a-run-with-workers)).

In a standalone run (`autometa run --standalone`) a failed `AfterAll` shows as a line under the summary. The counts are the scenarios', so they still read as passed, and the exit code is 1:

```text
Environment: default | Total: 3 | Passed: 3 | Duration: 11 ms
✗ AfterAll (src/suite.ts:7) failed: the stub service would not stop
```

A failed `BeforeAll` shows as failed scenarios, each with the hook's error, and the same exit code:

```text
Environment: default | Total: 3 | Failed: 3 | Duration: 9 ms
```

On Playwright, a failing `AfterAll` runs in the worker's teardown, after the last test, so it does not fail the last test of a feature as it did when each feature ended its own worker stores; Playwright reports it as an error that belongs to no test, and the run fails. With `--format messages`, the failed scenarios are failed test cases carrying the hook's error, and `testRunFinished` has `success: false` for either kind, with a `message` naming each failed tear-down hook. Vitest and Jest report the same failures in their own way: Vitest does not run the scenarios of a feature whose set-up hook failed and fails its file; Jest fails each scenario with the hook's error.

The process after-hooks end in teardown order, whichever feature reports them first: a higher `order` first, then the deeper node (a module before its group, a group before the root), then the one registered last. `AfterAll` hooks end first, then the worker's fixtures, then `AfterRun` hooks, then the run's fixtures. A hook that sets no `order` ends after those that do.

A feature that a host runs again in the same module (Playwright's `--repeat-each`) gets feature-scoped fixtures of its own each time: the store of the run before ended with it, and a new one is made before the next `BeforeFeature` hooks.

#### `onHostEnd` of `@autometa/executor`

The worker and run scopes end through `onHostEnd(handler)`, which a library can use for work of its own that has to wait for the end of what the host runs. A feature that can use those scopes calls it with the function that ends them; the executor hands the end to the runtime once for each feature, which runs every registered handler after the host's last test (60 second timeout, handlers in the order they were added, failures reported together). A runtime that has `afterWorker(handler, timeout?)` gets it there (Playwright: the teardown of its worker fixture); one that has not gets a root-level `afterAll` of the test file, which is the end of a worker on Vitest and Jest.

```ts
import { onHostEnd } from "@autometa/autometa/executor";

onHostEnd(async () => {
  await pool?.close();     // runs after the last test of the file or worker
  pool = undefined;
});
```

A handler is called once for each feature that registered it, possibly at the same moment (Vitest 1.x runs the hooks of one suite in parallel), and again for a later file of the same worker. Make it safe to call twice: do nothing when there is nothing to end, and share the work that is already running. The suite tree does this, so `AfterAll` and `AfterRun` run once however many features a file has, and a failure of the end is reported by the first caller only: the other root `afterAll` hooks of the file resolve once the ending is over, so a failing `AfterAll` is one failure, not one per feature.

A `BeforeAll` or `BeforeRun` whose timeout comes while its fixtures are still being prepared does not run its handler, and fails with [AM2520](../technical/error-codes.md#am2520). The outcome of those hooks is kept for the process, so every later feature fails with the same error.

### Asynchronous factories

A read of `app.db` is synchronous, and a factory may be `async`. What Autometa promises about them is four rules.

1. **Named reads are waited for.** Before a step, a hook, a declared-data converter or a fixture's factory starts, Autometa waits for every fixture that the function's own text reads as a property (`app.db`, `world.http`, `this.app.db`) or as a destructured key (`({ app: { db } })`, `({ http })`), at a scope the function may read, and for what those fixtures' factories read the same way. "Its own text" is the text of the function that was registered, as the host's compiler left it.
2. **`await ready(name)` always works.** `world.ready(name)` creates the fixture if nothing has, waits for it, and resolves with the value the plain read gives. It does not read anybody's text. It is on every world (step, hook, factory, pack step), so a helper or a page object calls `await current().ready("db")`, and a handler behind a wrapper calls `await world.ready("db")`. In a factory, `ready` is the factory's own (`async ({ ready }) => (await ready("stub")).url`): `current()` is refused there. It follows every rule the plain read follows: the scope rule ([AM2513](../technical/error-codes.md#am2513)), layers ([AM2514](../technical/error-codes.md#am2514)), a shadowed name ([AM2518](../technical/error-codes.md#am2518)), an ended scope ([AM2516](../technical/error-codes.md#am2516)), and a factory that failed rejects with that failure ([AM2515](../technical/error-codes.md#am2515)). A name the world does not see is AM2514, with the names it does see; a name that is not a string is [AM2502](../technical/error-codes.md#am2502). A synchronous fixture resolves as well, so a helper need not know which kind it has.
3. **Once ready, ready for the scope.** A fixture is created once in its scope, and a plain read anywhere in that scope returns it once it is ready. A helper must not count on another step having read the fixture first: run alone, its scenario may be the first in the worker.
4. **Nothing else is promised.** A fixture whose name appears in the text any other way (a string, a comment, an unrelated variable or property) may be created before the function starts. Which of those are is not part of the contract: it differs between compilers, and so between hosts, and may change in a minor release. Nobody may rely on it, in either direction.

A plain read that was not waited for is [AM2517](../technical/error-codes.md#am2517), and its message names the way out. An AM2517 is not kept as the fixture's failure: a later step that names the fixture waits for it and reads it.

### Classes as fixtures

A fixture can be a class with declared dependencies. The [how-to](../../how-to/steps-and-data/compose-fixtures-from-classes.md) walks through it; this is the list.

```ts
import { named, provide, token, injectable, inject, type Provided } from "@autometa/autometa";
```

| Call | What it is |
| --- | --- |
| `provide(Class)` | a fixture built from the class: `new Class(...deps)`, with the deps read from `static deps` (or the decorator). The scope is `static scope` (`scenario` when it has none) |
| `provide(Class, { deps, scope })` | the same, with the deps and the scope written at the call. The options win over the class |
| `static create(...deps)` on the class | called instead of `new`, sync or async, and awaited. `deps` must match its parameters, and the constructor may be private, so the instance is built whole and its fields are `readonly` |
| `provide.factory(factory, { deps, scope })` | a function of its deps, sync or async, in the same graph. A `run` factory returns [data](#a-run-fixtures-value-is-data) |
| `named(node, name)`, `named<typeof node>()(name)` | the token of a fixture or a world member (`env`, `log`, `signal`, `cleanup`, `scenario`, `feature`, `state`, `attach`), typed from the node. The second form takes the node as a type only |
| `token<T>(name)` | the same, with a type you write |
| `Provided<typeof token>` | the type a token (or a class) stands for: `export type Env = Provided<typeof env>`, so a constructor takes `env: Env` |
| `@injectable({ deps, scope })` | a class decorator: the same declaration as `static deps` and `static scope`. A [standard decorator](../../how-to/steps-and-data/compose-fixtures-from-classes.md#decorators) |
| `@inject(dep) accessor field` | an accessor decorator: the field is given the instance of `dep` once the instance is built, through `new` or through `static create`. It is not readable inside the constructor (a dep the constructor needs is a constructor parameter). The class must be `@injectable()`. Under a plain `new` the field is `undefined`, so a unit test assigns it. A subclass inherits what its base's decorators declare: the nearest `deps` and `scope` win, and the accessors of the whole chain are given |

A dep is a class (its own token) or a token. `deps` is the tuple of what the constructor takes, in order, and the compiler checks it: a tuple that does not fit the constructor is an error at `provide(Class)` that lists both the parameters and the deps. A class with no `static deps` and no `deps` option is not checked by the compiler; a node refuses, when it is declared, a constructor (or `create`) that takes more parameters than there are deps ([AM2502](../technical/error-codes.md#am2502)).

What the engine does with a class:

- It reads the deps when the node is declared, against what the class's layer sees: the node's inherited fixtures and those of the layers above. A class is found by the class it was provided from, and still found when its name is overridden below. A dep nothing provides, one in the class's own or a later layer, or one that two names provide is refused, [AM2514](../technical/error-codes.md#am2514) and [AM2502](../technical/error-codes.md#am2502).
- It builds the class when a step or another fixture reads it, after it has built and awaited the deps. A class nobody reads is not built.
- It calls `static create(...deps)` when the class has one, and `new Class(...deps)` when not, and awaits what `create` returns before the instance is readable. It registers `dispose()` or `[Symbol.asyncDispose]()` as a cleanup of the fixture, which runs before the cleanups of what the class was built from. A `create` that throws is the fixture's failure ([AM2515](../technical/error-codes.md#am2515)), and has no instance to dispose.
- The scope rules are the engine's: a worker class that reads a scenario fixture is [AM2513](../technical/error-codes.md#am2513) (and a plan warning). A class at `run` scope is a compile error, and [AM2535](../technical/error-codes.md#am2535) if it gets past the compiler: an instance is not data.

A step reads an instance as `app.name`, like any fixture. There is no `app.get(Class)`: a step is waited for by the fixtures its text names, and a class token in a call is not text the engine can find.

### Errors

| Code | When |
| --- | --- |
| [AM2511](../technical/error-codes.md#am2511) | a name is redeclared without `override(...)`, is in two layers, overrides nothing, is a built-in name of the world, or is not a plain identifier |
| [AM2512](../technical/error-codes.md#am2512) | an override narrows a scope |
| [AM2513](../technical/error-codes.md#am2513) | a fixture or hook reads a fixture of a narrower scope |
| [AM2514](../technical/error-codes.md#am2514) | a fixture reads one that is in its own or a later layer, or itself, or `ready(name)` names a fixture the reader does not see, or a class's `deps` name one its layer cannot see |
| [AM2515](../technical/error-codes.md#am2515) | a factory threw, or never finished before its scope ended; every read in that scope repeats the error |
| [AM2516](../technical/error-codes.md#am2516) | a read, or a `cleanup.add`, after the scope ended |
| [AM2517](../technical/error-codes.md#am2517) | an asynchronous fixture was read before it was ready |
| [AM2518](../technical/error-codes.md#am2518) | a fixture reads a name that its own layer overrides |
| [AM2520](../technical/error-codes.md#am2520) | a step or hook ended (timed out) while its fixtures were being prepared, so its handler did not run |
| [AM2535](../technical/error-codes.md#am2535) | a `run` fixture's value is not [data](#a-run-fixtures-value-is-data): a function, a class instance or another thing that cannot be copied to every worker |


## Env and requires

```ts
import { defineEnv, e, type EnvOf } from "@autometa/autometa";
```

`defineEnv(shape)` returns a schema; `schema.extend((parent) => shape)` returns one that adds keys and refines inherited ones. `env` on a node takes either a schema or a function of the parent's handle, and `world.env` is typed per node: the keys of the node and of every node above it, each as the builder says. `EnvOf<typeof schema>` is that type for a schema.

### Builders

| Builder | Parses | Type |
| --- | --- | --- |
| `e.string()` | any text | `string` |
| `e.url()` | a URL with a scheme and `//` | `string` |
| `e.int()` / `e.number()` / `e.port()` | a whole number / a finite number / 1 to 65535 | `number` |
| `e.bool()` | `true`, `false`, `1`, `0`, `yes`, `no`, `on`, `off`, in any case | `boolean` |
| `e.enum(values)` | one of a non-empty list of strings | the union of the values (`as const`) |
| `e.duration()` | `500ms`, `30s`, `2m`, `1h`, `1d` | milliseconds |
| `e.list(item, { sep })` | text split on `sep` (`,`), each part by `item` | `Item[]` |
| `e.json(schema?)` | JSON text, checked by a Standard Schema when given | the schema's output, or `unknown` |
| `e.from(schema)` | the raw text through a Standard Schema | the schema's output |

A variable is required until `.optional()` (type `T \| undefined`) or `.default(value)`. `.required()` removes a default, including one inherited from the parent. `.secret()` marks it for redaction. `.narrow(guard)` checks the parsed value and takes the guard's type. A default is checked when the schema is declared, by the builder and then the guard: one the key would refuse is [AM2521](../technical/error-codes.md#am2521) naming the node and the key. A default that is text is parsed like a value from a file. Values are deeply frozen and an object default is copied per node. `e.list(item)` is typed `readonly O[]`, and every item must pass the item's own `.narrow(...)` guards (a failure names the item's index); `e.json(schema)` / `e.from(schema)` give a deep-readonly value (`DeepReadonly<O>`, exported from `@autometa/env`), so a mutation is a compile error.

An optional key with no value is **absent** from `env` (`"KEY" in env` is `false`), and reads as `undefined`.

### Refining an inherited key

A node's `env` function receives the parent's keys as refinement handles. `parent.KEY` has `required()`, `default()`, `narrow()` and `secret()`, and no way to widen a type or lift a secret. A key the parent has must be written through its handle (otherwise [AM2521](../technical/error-codes.md#am2521)), a handle only fits the key it came from, and a schema made for another node does not fit (the type error names the key).

### Where the values come from

`.env`, `.env.<profile>`, `.env.local`, `.env.<profile>.local` (the `.local` files are skipped when `CI` is `true` or `1`), then the process environment. A later layer wins; a blank value (empty or only spaces) counts as not set. Files are UTF-8 or UTF-16, with or without a byte-order mark. On win32 the process environment is matched case-insensitively. `${NAME}` in a file takes the process environment first, then an earlier line of the file, then an earlier file. A quote left open is [AM2524](../technical/error-codes.md#am2524) with the file and line. `<profile>` is the profile in use (`-e`, or `AUTOMETA_ENVIRONMENT`); under `default` no profile file is read. The files are in the project root, which is where the config is. A profile whose name could not be part of a file name reads no profile file, and a warning (`AutometaEnvWarning`) says so once.

The values of one process are read once and parsed the first time a node's `env` is asked for. Resolution is lazy and in-process: each worker process reads the files itself.

A key that is missing, or does not parse, throws [AM2524](../technical/error-codes.md#am2524) when the node's first step, hook or fixture asks, naming every such key of the node and where each other value came from, with a `note:` line for anything that changed what was read (a `.local` file skipped in CI). A secret's value is never in the report, nor in the text of a schema issue: it says where the schema objected.

### `requires`

| Value | Meaning |
| --- | --- |
| `["A", "B"]` | every key is set in the profile; each must be a key of the node's env ([AM2522](../technical/error-codes.md#am2522) otherwise) |
| `"name"` | the set `env.requirements.name` of the config: a key, `{ allOf: [...] }` or `{ anyOf: [...] }`. A name the config lacks is [AM2523](../technical/error-codes.md#am2523) |

A scenario whose node, or any node above it, does not meet its `requires` is **skipped**: its hooks do nothing and its first step marks the scenario pending with `"<node>" requires env <keys>, which the profile "<profile>" does not set`. With `env.onMissing: "fail"` in the config (or in a profile) the scenario fails with [AM2525](../technical/error-codes.md#am2525) instead. `requires` is checked before the node's env is validated, so a key that is both required and listed skips.

A node's process hooks (`BeforeRun`, `BeforeAll`, `AfterAll`, `AfterRun`) are gated by its own `requires` and those of the nodes above it: they do not run, and neither does the `After` half of one that did not start. A hook declared on an ancestor that is not gated still runs. A key of a requirement set (at any depth of nested `allOf` and `anyOf`) that no env of the node declares is looked up in the files and the process, and the plan warns with [AM2526](../technical/error-codes.md#am2526).

On Vitest and Playwright such a scenario is reported as skipped, with its reason. The standalone runtime prints it as pending, with its reason, and the summary counts it under `Pending`; a run with only passed, skipped and pending scenarios exits `0`. Jest cannot skip a test that is running, so it shows a pass; the scenario events say skipped. `skip(reason)` in a step is reported the same way.

### Secrets

A secret key is read by name and is not enumerable on `env`. When a node's env is first resolved its secrets join a redactor of the process (masking is always on, whatever `--format` is), which replaces each value (of six characters or more; a shorter one is not masked and the key is named in the warning [AM2530](../technical/error-codes.md#am2530)) with `‹KEY›` in: an error that leaves a step, a hook or a fixture factory (asynchronous ones included), and `log(...)` and `attach(...)` text and name, so what a report holds from a step is masked. `attach(name, bytes)` is masked too: the bytes are searched for the secret as the text it is written in (as written, URL-encoded, base64) and the match is replaced with the mask's bytes, whether or not the bytes are valid UTF-8. A secret stored in another encoding (UTF-16, compressed or encrypted data) is not found. What a step prints itself with `console.log` is masked where Autometa captures the console: on the standalone runtime (unless `test.console` is `inherit`) and on Playwright. Vitest and Jest capture it themselves, and nothing masks it there. The model of a tree holds names and flags only: `JSON.stringify` of a node's declaration shows `{ required, secret, hasDefault }` per key, never a value. The redactor is one function, `redactError` of `@autometa/env`, applied to every error that leaves a step, a hook or a cleanup, so nothing an error carries is left out: `message`, `stack`, `cause` (recursively, a cycle included), `actual`, `expected`, `label`, the failures of an aggregate (`ensure.all`, a soft node, and `ensure.soft` in a hard node, which the step reports when it ends), the `AM5001` of an assertion nobody awaited, the reason of a pending scenario and any other field of the error, whichever realm the error came from, and errors from cleanup and teardown, and the process warning of a fixture that finished after its scope ended (AM2515). The error keeps its class, `name` and `code`. The tree masks a copy of the error: the error the step threw is left as it was thrown, so `step.error` in `AfterStep` and `scenario.error` in `After` hold the value with its secret in it (in your process only), while what the step is reported with (the console, the messages, the report) is the masked copy. It masks the value as written, trimmed, JSON-escaped, URL-encoded and base64. A secret whose default is not text is hidden too. A secret list or JSON document is also masked piece by piece (each string item or leaf, at the six-character minimum), and an aggregate's `failures[i].error` is followed. A value inside an error is copied with the secret masked (arrays, plain objects, instances of your own classes, maps, sets and bytes), so what the step still holds is not changed; a value that cannot be copied (a `URL`, a stream) is replaced by its masked text when that holds a secret, and what is nested deeper than 64 levels by a note. Not masked: what is printed to the console on Vitest and Jest, or with `test.console: "inherit"`, and a secret that was split or transformed; log strings, not whole objects.

### Config

```ts
env: {
  requirements: { payments: { allOf: ["TOKEN", "URL"] }, gateway: { anyOf: ["STRIPE_KEY", "ADYEN_KEY"] }, one: "KEY" },
  onMissing: "skip",   // or "fail"
}
```

`env` is part of a profile, so `environments.ci.env.onMissing` overrides the default's; `requirements` merge by name across profiles.

## Errors

| Code | When |
| --- | --- |
| [AM2502](../technical/error-codes.md#am2502) | an invalid declaration (a `state` entry that is not a slot, a `use` or a pack that is not valid, and a `packageFixture` `assertions` option that is not valid or clashes with another, included), `current()` outside a step, after its step ended, in a step of another node, or in a fixture's factory, an asynchronous matcher inside `toEqual`, `state.has(name)` with an unknown name |
| [AM2503](../technical/error-codes.md#am2503) | retired: a project that mixed a tree with the rc builder, which is removed |
| [AM2504](../technical/error-codes.md#am2504) | a node the config does not declare |
| [AM2506](../technical/error-codes.md#am2506) | a feature on a tree that has no executor in the process |
| [AM2507](../technical/error-codes.md#am2507) | a state slot, or a pack's slot, read before anything set it |
| [AM2508](../technical/error-codes.md#am2508) | a state slot named `has` |
| [AM2509](../technical/error-codes.md#am2509) | a state slot redeclared as another kind, or with another phrase |
| [AM2510](../technical/error-codes.md#am2510) | state used outside a scenario, or through a handle of a node or a pack that does not see the slot; a facet using `attach`, `skip`, `scenario`, `feature` or `unique` where the world has none |
| [AM2521](../technical/error-codes.md#am2521) | an env declaration that is not valid: an inherited key redefined, a refinement under another key, a bad default |
| [AM2522](../technical/error-codes.md#am2522) | a `requires` that is neither a name nor a list of keys of the node's env |
| [AM2523](../technical/error-codes.md#am2523) | a `requires` that names a requirement set the config does not define |
| [AM2524](../technical/error-codes.md#am2524) | a node's env that cannot be resolved: missing keys, or values that do not parse |
| [AM2525](../technical/error-codes.md#am2525) | a `requires` that is not met, under `onMissing: "fail"` |
| [AM2526](../technical/error-codes.md#am2526) | a warning: a requirement set lists a key no env of the node declares |
| [AM2527](../technical/error-codes.md#am2527) | two different step packs with one name on one chain |
| [AM2528](../technical/error-codes.md#am2528) | a step pack attached to a node that lacks a parameter type it needs, or that is outside its anchor |
| [AM2532](../technical/error-codes.md#am2532) | a warning, from the project: a selected feature runs on a config group or module with no node |
| [AM2533](../technical/error-codes.md#am2533) | a second `defineSuite()` from another file while a root is registered (a load error, exit code 3) |

## Running a tree

A tree runs through `featureEntry` of `@autometa/project`, so every host (standalone, Vitest, Jest, Playwright) and the Messages stream run it with no adapter of its own. The executor builds, for each feature, a runner environment from the steps and hooks the feature can see, and hands the steps and hooks to the scope plan with their ids from the model. `createTreeEnvironment(request)` is exported for a host that builds environments itself.
