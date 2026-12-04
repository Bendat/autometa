---
sidebar_position: 2
---

# API Reference

## CucumberRunner

The `CucumberRunner` class is the entry point for configuring your test environment. It uses a builder pattern to compose your world, application, and assertion plugins.

### `CucumberRunner.builder()`

Creates a new `RunnerBuilder` instance.

```ts
import { CucumberRunner } from "@autometa/runner";

const runner = CucumberRunner.builder();
```

### `RunnerBuilder` Methods

#### `.withWorld(factory)`

Defines the world factory used to create worlds for execution scopes.

- **factory**: A function or class that returns the world object.
- **Returns**: A new builder instance typed with the new world.

```ts
runner.withWorld(() => ({ count: 0 }));
```

Notes:

- A fresh **scenario world** is always created per scenario.
- Autometa may also create **feature/rule/scenario-outline** worlds when you register hooks for those scopes (`BeforeFeature`, `BeforeRule`, `BeforeScenarioOutline`, etc.).
- When a higher-scope world exists, the next nested scope receives it as `context.parent` in your world factory.

If you want selected values copied from the parent world into the child world, opt-in via `WORLD_INHERIT_KEYS`:

```ts
import { WORLD_INHERIT_KEYS } from "@autometa/runner";

runner.withWorld({
  baseUrl: "",
  [WORLD_INHERIT_KEYS]: ["baseUrl"],
});
```

#### `.app(compositionRoot)`

Registers an application composition root. This is useful for dependency injection and managing shared services.

- **compositionRoot**: A class or factory function that creates your application container.
- **Returns**: A new builder instance where the world has an `app` property.

```ts
runner.app(CompositionRoot);
```

#### `.group(key)`

Returns (and caches) a derived builder for a group/domain key, taken as a fork of this builder at first access. Call `.derivable()` on the base builder first for typing.

- **Steps and hooks are inherited.** The group's `steps()` environment includes the steps and hooks registered at the root level of the environment it was derived from, including ones registered after the group was created. Definitions keep their source file, so `modules.stepScoping: "scoped"` visibility is unchanged, and a definition installed on both the parent and the group by the same call site is collapsed into one. The group's own steps take precedence over inherited ones that match the same text, and hooks run once. See [Monorepos](../getting-started/monorepos.md#shared-steps-and-hooks-are-inherited-by-groups).
- `.fork()` is an isolated copy and does not inherit.

```ts
interface BaseWorld {
  lifecycle: string[];
  signedInAs?: string;
}

const baseRunner = CucumberRunner.builder<BaseWorld>()
  .withWorld<BaseWorld>(() => ({ lifecycle: [] }))
  .derivable();

// Shared: every group environment sees these.
const root = baseRunner.steps();
root.BeforeScenario("root setup", ({ world }) => world.lifecycle.push("root:before"));
root.Given("I am signed in as {string}", (user: string, world) => {
  world.signedInAs = user;
});

// Group: inherits the root step and hook, adds its own, overrides by text.
const shop = baseRunner.group("shop").extendWorld<{ cart: string[] }>({ cart: [] }).steps();
shop.BeforeScenario("shop setup", ({ world }) => world.lifecycle.push("shop:before")); // runs after "root setup"
shop.Given("I am signed in as {string}", (user: string, world) => {
  world.signedInAs = `shop:${user}`; // wins over the root definition in shop features
});

// Calling baseRunner.group("shop") again returns a builder over the same cached group state.
```

Hook order between inherited and group hooks follows `order`: with equal `order`, inherited hooks run first for both
`Before*` and `After*`; `Before*` hooks run lowest order first and `After*` hooks highest order first. A full example
with two groups is in [Monorepos](../getting-started/monorepos.md#worked-example-one-root-two-groups).

#### `.extendWorld(value)` / `.extendApp(app)`

Compose on top of the current world or app instead of replacing it (`extendWorld` shallow-merges, extension keys win; `extendApp` runs the earlier app factory first, and the returned or registered app wins). Both preserve the assertion facets set by `.assertionPlugins(...)` / `.assertions(...)`, so you can call them in any order relative to those. `withWorld` and `app` replace the world, so they reset the facets.

When `App.compositionRoot(...)` is used with `extendApp`, the composition root's own app is the result, even if an earlier `.app(...)` already registered a different one.

#### `.assertionPlugins(plugins)`

Registers custom assertion plugins for `ensure(...)`.

- **plugins**: An object where keys are plugin names and values are plugin factories.
- **Returns**: A new builder instance with the plugins available on `ensure`.

```ts
runner.assertionPlugins({
  myPlugin: (world) => (actual) => ({
    toBeAwesome: () => console.log(actual, "is awesome"),
  }),
});
```

#### `.parameterTypes(definitions)`

Registers Cucumber parameter types. Calls append, so you can call it more than once.

- **definitions**: A `ParameterTypeDefinition[]` (each entry has a `name`, a `pattern` and an optional `transform`).
- **Returns**: A new builder instance.

```ts
import { autometaParameterTypes } from "@autometa/cucumber-expressions";

runner
  .parameterTypes([
    {
      name: "color",
      pattern: /red|blue|green/,
      transform: (value) => String(value).toUpperCase(),
    },
  ])
  // The opt-in v0 preset: {boolean}, {bool}, {date}, {ordinal}, {text}.
  .parameterTypes(autometaParameterTypes);
```

Type the handler arguments with `.expressionMap<{ color: string; date: Date }>()`. See
[Cucumber Expressions](../getting-started/cucumber-expressions.md) for the built-in types and the preset.

#### `.steps()`

Finalizes the configuration and returns the steps environment. This object contains `Given`, `When`, `Then`, hooks, and `ensure`.

```ts
export const { Given, When, Then } = runner.steps();
```

#### `.bindingsTS()`

Returns the decorator-based environment for use with TypeScript experimental decorators.

```ts
export const { Binding, Given, When, Then } = runner.bindingsTS();
```

## DtoBuilder

`DtoBuilder` provides a fluent interface for creating test data objects (DTOs) with default values and overrides.

### `DtoBuilder.forInterface<T>(options)`

Creates a builder factory for an interface.

- **options**:
  - `defaults`: An object defining default values or factories for properties.

```ts
import { DtoBuilder } from "@autometa/dto-builder";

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

The `ensure` function is the entry point for assertions. It can be extended with plugins.

```ts
import { ensure } from "./step-definitions";

ensure(value).toBe(expected);
```

### Built-in Assertions

(List some common assertions here if available, or link to `@autometa/assertions` docs if they exist separately)

## StepRuntimeHelpers (docstrings, tables, metadata)

Steps can access runtime helpers via `world.runtime`, which provides access to docstrings, tables, and step metadata.

```ts
import { Given } from "./step-definitions";

Given("the request payload is defined", (world) => {
  world.state.payload = world.runtime.consumeDocstringTransformed();
});
```

Docstring media types (text block types) are preserved and can be transformed via `configureStepDocstrings`:

```ts
import { configureStepDocstrings } from "@autometa/runner";

configureStepDocstrings({
  transformers: {
    json: (raw) => JSON.parse(raw),
  },
});
```

Full reference and examples: see `documentation/website/docs/reference/step-runtime.md:1`.
