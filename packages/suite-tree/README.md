# @autometa/suite-tree

The suite tree: the nodes of a project (the root, its groups and their modules), what each declares, and the
functions that register steps and hooks on them.

This package is internal. Use it through `@autometa/core`, which re-exports what a project needs
(`defineSuite`, `defineParameterType`, `defineMatcher`, `slot`, `response`). Its API can change in any release until the suite tree
is announced.

```ts
// src/suite.ts
import { defineMatcher, defineParameterType, defineSuite } from "@autometa/core";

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

Slices 1 and 2 of the plan: nodes, steps and hooks on them, parameter types, table and doc-string types, matchers and
facets, **state** (`slot<T>()`, `response<T>(phrase)`, `world.state`, `state.has(name)` and the handles
`node.state.x.get()` and `.set(value)`), and **the executor that runs a tree**. A project written this way runs on the standalone runtime, Vitest,
Jest and Playwright with no adapter of its own. A step receives its parameters and then a world (`ensure`, `is`,
`log`, `attach`, `skip`, `signal`, `cleanup`, `scenario`, `step`, `table`, `docString`); the hooks are `Before`,
`After`, `BeforeStep`, `AfterStep`, `BeforeFeature` and `AfterFeature`.

The other slots of a declaration (`env`, `requires`, `fixtures`, `use`) have their final types already, so a
declaration compiles, and each stops with `AM2501` until its slice arrives. `BeforeRun`, `AfterRun`, `BeforeAll` and
`AfterAll` stop a feature with `AM2505` until the scoped world exists.

A project written as a tree is a worked example in `examples/suite-tree-cafe`. The user guide is "Write a project as a
suite tree" and the reference "Suite tree: reference", both in the documentation website.

Import the package as `@autometa/suite-tree` in a project that runs under Playwright: the ES module build of
`@autometa/core` does not load in a plain Node ES module process.

## Types

Every claim about the types is a file in `type-tests/`, compiled by the package's tests with the real package
types: a failing `@ts-expect-error` fails the test. `type-tests/stress/gen.mjs` generates a 300-step suite to
measure the cost of type-checking it.
