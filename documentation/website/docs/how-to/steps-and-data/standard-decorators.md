---
title: "Standard decorators in step files"
sidebar_label: "Use standard decorators"
description: "Write the classes your steps use with standard decorators and accessor fields, and run them on the standalone runtime, Vitest, Jest and Playwright."
slug: /how-to/steps-and-data/standard-decorators
---

# Standard decorators in step files

Standard decorators and `accessor` fields work in the classes your step files import, on every host: the standalone runtime (`autometa run`), Vitest, Jest and Playwright. This page writes one decorated class and runs it on each.

Standard decorators are the TC39 form TypeScript 5 compiles when `experimentalDecorators` is off. They need no `reflect-metadata`. A standard decorator is called with the thing it decorates and a `context` object; a legacy one has no context.

## Before you start

- A project with a [suite tree](../../guide/suite-tree.md) and TypeScript 5 or newer.
- `experimentalDecorators` off in the `tsconfig.json` that covers your step files (its default). With it on, the compiler gives every host legacy decorators instead, and a decorator written for the standard form is called with the wrong arguments.
- A host new enough to lower decorators:

| Host | Compiler | Works from |
| --- | --- | --- |
| Standalone runtime | the esbuild that `@autometa/cli` brings | any `@autometa/cli`: the compiler comes with it |
| Vitest | Vite's esbuild | Vite 5.3 (esbuild 0.21), so Vitest 2 and later, or Vitest 1 on Vite 5.3; up to Vitest 4 on Vite 7 |
| Jest | your TypeScript transform (the example uses `typescript`'s `transpileModule`) | TypeScript 5.0 |
| Playwright | Playwright's own Babel transform | Playwright 1.51, the oldest the loader supports |

## Write the decorators

A decorator checks for its `context`, so a host that compiled the file the legacy way fails the scenario instead of recording the wrong thing:

```ts title="src/decorators.ts"
const labels = new WeakMap<object, string>();

export const labelOf = (cls: object): string | undefined => labels.get(cls);

/** A class decorator: gives the class a label, read back with `labelOf(cls)`. */
export function labelled(label: string) {
  return function <Class extends abstract new (...args: never[]) => unknown>(cls: Class, context: ClassDecoratorContext<Class>): void {
    if (context?.kind !== "class") throw new Error("@labelled was called as a legacy decorator");
    context.addInitializer(function () {
      labels.set(this, `${label} (${String(context.name)})`);
    });
  };
}
```

A decorator for an `accessor` field returns the accessor's replacement `get` and `set`:

```ts title="src/decorators.ts"
const auditLog: string[] = [];

export const audit = (): readonly string[] => [...auditLog];

/** A decorator for an `accessor` field: every write is recorded in the audit log. */
export function audited<This, Value>(
  target: ClassAccessorDecoratorTarget<This, Value>,
  context: ClassAccessorDecoratorContext<This, Value>
): ClassAccessorDecoratorResult<This, Value> {
  return {
    get() {
      return target.get.call(this);
    },
    set(value) {
      auditLog.push(`${String(context.name)}=${String(value)}`);
      target.set.call(this, value);
    },
  };
}
```

## Use them in a class

```ts title="src/till.ts"
import { audited, labelled } from "./decorators";

@labelled("Till")
export class Till {
  @audited accessor total = 0;

  ringUp(amount: number): void {
    this.total += amount;
  }
}
```

A step reads the class back:

```ts title="src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";
import { audit, labelOf } from "./decorators";
import { Till } from "./till";

export const root = defineSuite({
  state: { till: slot<Till>() },
});

export const { Given, When, Then } = root;

Then("the till class is labelled {string}", (label: string, { ensure }) => {
  ensure(labelOf(Till)).toBe(label);
});

Given("a till", ({ state }) => {
  state.till = new Till();
});

When("{int} is rung up", (amount: number, { state }) => {
  state.till.ringUp(amount);
});

Then("the audit log reads {string}", (expected: string, { ensure }) => {
  ensure(audit().join(", ")).toBe(expected);
});
```

```gherkin title="src/features/decorated-fixtures.feature"
Feature: Standard decorators in a step file's classes

  Scenario: A class decorator labels the class
    Then the till class is labelled "Till (Till)"

  Scenario: An accessor decorator sees every write
    Given a till
    When 3 is rung up
    And 4 is rung up
    Then the audit log reads "total=3, total=7"
```

## Run it on each host

The same feature runs on all four. `examples/standard-decorators` in the repository holds this project with a config for each host.

```bash
pnpm exec autometa run --standalone
```

```text
Feature: Standard decorators in a step file's classes
  ✓ Scenario: A class decorator labels the class (8 ms)
  ✓ Scenario: An accessor decorator sees every write (4 ms)
Environment: default | Total: 2 | Passed: 2 | Duration: 22 ms
```

Under Vitest, Jest and Playwright the commands are the ones for that host (`pnpm exec vitest run`, `pnpm exec jest`, `pnpm exec playwright test`; see [Runners & loaders](../running/runners.md)), and the scenarios pass the same way.

What each host does with the file:

- **Standalone.** The CLI bundles your files with esbuild, which lowers decorators and `accessor` fields for any `builder.target` below `esnext` (the default is `node20`). The preflight that reads your step files before the run, and the `steps`, `verify` and `env check` commands, compile a file that has decorators with the same esbuild, so a file means the same in the check and in the run.
- **Vitest.** The `autometa()` plugin sets Vite's `esbuild.target` to `es2022` when your config sets none, because Vite's own default (`esnext`) leaves decorators as they are and Node cannot read them. A target you set is kept.
- **Jest.** Your transform decides. TypeScript 5 emits standard decorators when `experimentalDecorators` is off.
- **Playwright.** Playwright's own transform lowers them.

## Legacy decorators

A `tsconfig.json` with `experimentalDecorators: true` gives you legacy decorators from esbuild, as it does from `tsc`: the standalone runtime and Vitest both read it. Decorators from a library written for the legacy form then work, and decorators written for the standard form, like the two above, do not. One compilation uses one form, so a project does not mix them.

## Limits

- `builder.target` set to `esnext` (or a target that lists decorators as supported) leaves decorators in the bundle, and Node fails to parse it. Leave the target at its default or name a Node version.
- esbuild does not emit `emitDecoratorMetadata`. A library that reads `design:type` metadata needs a compiler that does.
- Vite 8 compiles TypeScript with Oxc, which leaves standard decorators in the code. The Vitest plugin's peer range stops at Vitest 4 (Vite 7) for that reason.
- The check that runs before the run, and the `steps`, `verify` and `env check` commands, find the `tsconfig.json` of a file themselves. A `builder.tsconfig` in `autometa.config.ts` is used by the run's bundle and not by them.

## Related

- [Runners & loaders](../running/runners.md)
- [DTO builder decorators](../../reference/api/dto-builder.md#property-decorators), which are standard decorators too
- [Check your steps](../checking/check-your-steps.md)
