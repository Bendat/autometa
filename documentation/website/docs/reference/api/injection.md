---
title: "Dependency injection"
sidebar_label: "Dependency injection"
description: "Register classes, values and factories in a container, and share or separate instances between parent and child containers."
slug: /reference/api/injection
---

# Dependency injection

This reference describes the container: what you register in it, what it resolves, and which container owns an instance when containers have children.

## Import

Everything on this page comes from `@autometa/autometa`: `createContainer`, `createToken`, `Scope` and the errors.

## Containers

`createContainer()` returns a new container. `container.createChild()` returns a container that falls back to its parent for registrations and is disposed with it.

A registration is found by an identifier: a class, a token from `createToken<T>(description)`, or a string.

| Method | Registers or returns |
| --- | --- |
| `registerClass(target, options?)` | A class under itself. `deps` lists the identifiers passed to the constructor, in order; `props` lists properties to set afterwards |
| `registerValue(identifier, value, options?)` | A value |
| `registerFactory(identifier, factory, options?)` | A function that makes the instance from the container it is given |
| `registerToken(token, target, options?)` | A token bound to a class or an arrow function |
| `resolve(identifier)` | The instance, from this container's registration or the nearest parent's |
| `tryResolve(identifier)` | The instance, or `undefined` when it cannot be made |
| `resolveAll(identifier)`, `resolveByTag(tag)` | Every matching instance, this container's first |
| `isRegistered(identifier)` | Whether this container or a parent has a registration |
| `dispose()` | Disposes the children and this container's singletons, then drops its registrations |

## Scopes

The `scope` option says how long an instance is kept and which container keeps it.

| Scope | Instances | Default for |
| --- | --- | --- |
| `Scope.TRANSIENT` | A new one on every resolve | `registerClass`, `registerFactory`, `registerToken` |
| `Scope.SINGLETON` | One per registration, owned by the container that registers it and shared with its children | `registerValue` |
| `Scope.REQUEST`, `Scope.SESSION`, `Scope.SCENARIO` | One per resolving container, until that container is disposed | |

## Singletons and child containers

A singleton belongs to the container that registers it, whichever container asks for it first:

- every child, and every child of a child, gets the same instance;
- it is built from the registrations that its own container can see, so a registration made only on a child does not change it;
- only its own container's `dispose()` disposes it.

To give a child its own instance, built from the child's registrations, register the singleton on the child too.

## Example

A parent's singleton, shared with a child:

```ts title="integration/how-to/till.ts" file=examples/cafe-guide/integration/how-to/till.ts region=shared
import assert from "node:assert/strict";
import { createContainer, createToken, Scope } from "@autometa/autometa";

interface Cashier {
  name: string;
}
const Cashier = createToken<Cashier>("cashier");

class Till {
  closed = false;
  constructor(readonly cashier: Cashier) {}
  dispose(): void {
    this.closed = true;
  }
}

// The café has one till. Each visit has a child container of its own.
const cafe = createContainer();
cafe.registerValue(Cashier, { name: "Sam" });
cafe.registerClass(Till, { scope: Scope.SINGLETON, deps: [Cashier] });

const visit = cafe.createChild();
visit.registerValue(Cashier, { name: "Maya" });

// The till is registered on the café, so the café builds it and every visit shares it.
assert.equal(visit.resolve(Till), cafe.resolve(Till));
// The café sees only its own registrations: the visit's cashier does not reach the till.
assert.equal(visit.resolve(Till).cashier.name, "Sam");

// Disposing a visit leaves the café's till open.
await visit.dispose();
assert.equal(cafe.resolve(Till).closed, false);
```

The same file goes on to register the till on a child, which gives that child its own:

```ts title="integration/how-to/till.ts" file=examples/cafe-guide/integration/how-to/till.ts region=own
// This visit registers the till too, so it has its own, built from what the visit can see.
const counter = cafe.createChild();
counter.registerValue(Cashier, { name: "Maya" });
counter.registerClass(Till, { scope: Scope.SINGLETON, deps: [Cashier] });

const ownTill = counter.resolve(Till);
assert.notEqual(ownTill, cafe.resolve(Till));
assert.equal(ownTill.cashier.name, "Maya");

// Each container disposes the singletons it registers.
const sharedTill = cafe.resolve(Till);
await counter.dispose();
assert.equal(ownTill.closed, true);
assert.equal(sharedTill.closed, false);

await cafe.dispose();
assert.equal(sharedTill.closed, true);
```

## Errors

Both errors extend `DependencyInjectionError`.

| Error | Thrown when |
| --- | --- |
| `UnregisteredDependencyError` | Neither the container nor a parent has a registration for the identifier, or a parent's singleton depends on one that only a child has |
| `CircularDependencyError` | An identifier depends on itself; the message shows the path |

## Limits

- Constructor arguments come from the `deps` list; the container reads no types from the class.
- `dispose()` calls the `dispose()` of cached singletons only. Instances of the other scopes are dropped.
- `resolveAll` and `resolveByTag` leave out a registration that fails to resolve.

## See also

- [Dependency injection in listeners](../technical/events.md#dependency-injection-in-listeners)
