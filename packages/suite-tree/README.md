# @autometa/suite-tree

The suite tree: the nodes of a project (the root, its groups and their modules), what each declares, and the
functions that register steps and hooks on them.

This package is internal. Use it through `@autometa/core`, which re-exports what a project needs
(`defineSuite`, `defineParameterType`, `defineMatcher`). Its API can change in any release until the suite tree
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

Slice 1 of the plan: nodes, steps and hooks on them, parameter types, table and doc-string types, matchers and
facets. The other slots of a declaration (`env`, `requires`, `state`, `fixtures`, `use`) have their final
types already, so a declaration compiles, and each stops with `AM2501` until its slice arrives.

## Types

Every claim about the types is a file in `type-tests/`, compiled by the package's tests with the real package
types: a failing `@ts-expect-error` fails the test. `type-tests/stress/gen.mjs` generates a 300-step suite to
measure the cost of type-checking it.
