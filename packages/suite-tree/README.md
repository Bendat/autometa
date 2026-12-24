# @autometa/suite-tree

The suite tree: the nodes of a project (the root, its groups and their modules), what each declares, and the
functions that register steps and hooks on them.

This package is internal. Use it through `@autometa/autometa`, which re-exports what a project needs
(`defineSuite`, `defineParameterType`, `defineMatcher`, `slot`, `response`, `fixture`, `override`, `packageFixture`). Its API can change in any release until the suite tree
is announced.

```ts
// src/suite.ts
import { defineMatcher, defineParameterType, defineSuite } from "@autometa/autometa";

export const statusCode = defineParameterType({
  name: "statusCode",
  regexp: /\d{3}/,
  transformer: (text) => Number(text),
});

export const toBeISODate = defineMatcher({
  check: (actual: string) => ({ pass: !Number.isNaN(Date.parse(actual)) }),
});

export const root = defineSuite({
  parameterTypes: [statusCode],
  assertions: { matchers: { toBeISODate } },
});
export const { Given, When, Then } = root;
```

```ts
// src/groups/cafe/node.ts
import { root } from "../../suite";

export const cafe = root.group("cafe");
export const { Given, When, Then } = cafe;
```

## What runs today

Slices 1 to 4 of the plan: nodes, steps and hooks on them, parameter types, table and doc-string types, matchers and
facets, **state** (`slot<T>()`, `response<T>(phrase)`, `world.state`, `state.has(name)` and the handles
`node.state.x.get()` and `.set(value)`), **fixtures** (`fixtures({ fixture, override, packageFixture, layers })`, read
as `app.name`, with the scopes `run`, `worker`, `vu` (one virtual user of a load), `feature` and `scenario`, created on first read and torn down with
their scope), and **the executor that runs a tree**. A project written this way runs on the standalone runtime, Vitest,
Jest and Playwright with no adapter of its own. A step receives its parameters and then a world (`ensure`, `is`,
`log`, `attach`, `skip`, `signal`, `cleanup`, `scenario`, `step`, and `table` and `docString` when the step declares them); the hooks are `Before`,
`After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, `BeforeRule` and `AfterRule`, and, per process, `BeforeRun`, `BeforeAll`,
`AfterAll` and `AfterRun` (a run is everything one command runs, so `BeforeRun`, `AfterRun` and `run` fixtures load only on the
standalone runtime; Vitest, Jest and Playwright refuse a feature that reaches them with `AM2534`; a `run` fixture's value is data, and a function or
class instance in it is `AM2535`). The worker and run scopes end through `onHostEnd` of `@autometa/executor`, which a feature
registers when it can use them, and which a worker is depends on the host: one test file on Vitest and Jest, the
worker process on Playwright, the whole run on the standalone runtime.

**Tables and doc strings** (`{ table: tableOf(...), transpose, docString: docStringOf(...) }` in a step's options, and
`tableTypes` and `docStringTypes` on a node): a step declares the table and the doc string it reads, and `table` and
`docString` on its world are typed by the declaration and converted before the handler runs. A step that declares none
has none: a feature that gives it a table fails it with `AM2302`, a doc string with `AM2309`, and reading the member is a
compile error. `node.tableOf` and `node.docStringOf` take the node's parameter types as column types.

```ts
export const { When, tableOf, docStringOf } = root;

When("I place these orders", { table: tableOf({ drink: "string", shots: "int" }) }, ({ table }) => {
  table.hashes(); // { drink: string; shots: number }[]
});
When("I leave a note", { docString: docStringOf.json(NoteSchema) }, ({ docString }) => {
  docString.value; // the parsed, checked note
});
```

**Env and requires** (`defineEnv`, `e`, `env`, `requires`): a node declares the variables it reads, with types, defaults
and secrets, and a step gets them as `world.env`, typed per node. Values come from `.env`, `.env.<profile>`,
`.env.local` and the process environment; secrets are masked in errors, `log` and `attach`. A scenario whose node
`requires` a key the profile does not set is left pending, or failed with `onMissing: "fail"`. See `@autometa/env`.

**Step packs** (`defineStepPack`, `need`, `use`): a set of steps written once and attached to any node that can run them.
A pack says what it needs of the node (`need<{ http: Http }>()`, parameter types) and the compiler names what is
missing where it is attached. A pack can keep state of its own that is never on the world, reachable from its steps and
through `pack.state`. Attached at the root, a group or a module, its steps follow the node's scoping rule.

A project written as a tree is a worked example in `examples/suite-tree-cafe`. The user guide is "Write a project as a
suite tree" and the reference "Suite tree: reference", both in the documentation website.

Projects import these functions from `@autometa/autometa` on every runner, Playwright included; `@autometa/autometa`
re-exports this package.

## Types

Every claim about the types is a file in `type-tests/`, compiled by the package's tests with the real package
types: a failing `@ts-expect-error` fails the test. `type-tests/stress/gen.mjs` generates a 300-step suite to
measure the cost of type-checking it.
