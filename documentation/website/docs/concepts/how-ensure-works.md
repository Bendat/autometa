---
title: "How ensure works"
sidebar_label: "How ensure works"
description: "One assertion engine, what a node adds to it, and where a failed check goes."
slug: /concepts/how-ensure-works
---

# How ensure works

What happens to a check when it fails, and why does the `ensure` in a step do more than the one you import?

## One engine

`ensure(value)` returns a chain of matchers. The chain a step receives on its world and the `ensure` you import from `@autometa/autometa` are the same engine. The world's adds what the step's node and the nodes above it declare: their matchers, their facets and their assertion mode. Import `ensure` in code that is not a step, such as a helper or a fixture factory.

## Where a failure goes

A plain check throws at its first failure, and the step stops there. The other forms collect:

```mermaid
flowchart TD
    Fail["A check fails"] --> Block{"Inside ensure.all?"}
    Block -- yes --> All["The block collects it and throws once at its end"]
    Block -- no --> Soft{"ensure.soft?"}
    Soft -- no --> Throw["Thrown now"]
    Soft -- yes --> Step{"A step is running?"}
    Step -- yes --> End["Collected; the step fails when it ends"]
    Step -- no --> Throw
```

A node declared with `assertions: { mode: "soft" }` makes its world's `ensure` collect in the same way, in its hooks too.

A soft failure is never lost: where nothing can collect it, it is thrown.

## Checks that take time

`resolves`, `rejects` and `ensure.eventually` finish later, so they must be awaited. A forgotten `await` would otherwise be a check that cannot fail. When a step or a hook ends, a check of this kind that was started and never awaited fails it ([AM5001](../reference/technical/error-codes.md#am5001)). The same end stops an `eventually` that is still polling. Outside a step or a hook, for example in a module's top level, always await these yourself: nothing checks that you did.

## A worked example

Two soft checks in one step:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();

root.Then("the till is balanced", ({ ensure }) => {
  ensure.soft(9.5, { label: "takings" }).toBe(12);
  ensure.soft(1, { label: "refunds" }).toBe(0);
});
```

Both run, and the step fails once, naming both:

```text title="Output"
EnsureAggregateError: 2 assertions failed

1) toBe [takings]
...
2) toBe [refunds]
...
```

With `ensure(...)` in place of `ensure.soft(...)`, only the first would be reported.

## Where this shows up

- [ensure and matchers](../reference/api/assertions.md): every matcher, `soft`, `all` and `eventually`.
- [Assertion plugins](../how-to/assertions/assertion-plugins.md): matchers and facets of your own.
- [Diagnostics and failures](./diagnostics-and-failures.md): why a failed check has no error code.
