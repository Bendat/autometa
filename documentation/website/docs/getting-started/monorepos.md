---
sidebar_position: 4
---

# Monorepos: groups, modules, and isolated worlds

Autometa supports monorepo-style test suites by letting you:

- Keep a shared baseline (common steps + shared world parts).
- Split **world + app** per “thing under test” (apps, APIs, bounded contexts).
- Run only a subset via the CLI (`-g/--group` and `-m/--module`).
- List the groups and modules for CI with [`autometa list`](../reference/cli.md#autometa-list), so a pipeline builds one job per group straight from the config.
- Check that every step resolves in the group it is used in, and find steps defined in the wrong place, with [`autometa steps`](../reference/cli.md#autometa-steps) ([guide](./check-your-steps.md)).

This page maps to the patterns in `examples/modules-examples`.

## 1) Choose your layout

### Monolithic (one app, one world)

- One `stepsEnvironment` for everything.
- A single world shape + composition root.
- Simplest setup; good for one API/app.

### App-based (group per app/API)

- One `stepsEnvironment` per app via `baseRunner.group("<group>")`.
- Each group can extend the world shape and wire its own `App.compositionRoot(...)`.
- Great for Nx/Nest monorepos where each app is a separate API.

### Use-case based (modules within a group)

- Keep one group per app, then split features/steps into modules like `orders`, `reports`, `orders/cancellations`.
- Optional step visibility scoping (`modules.stepScoping: "scoped"`) so a feature only “sees” root + its group + its module steps.
- Great when one app has many bounded contexts and you want isolated vocabularies.

## 2) Isolate worlds and apps with `group(...)`

Start with a minimal shared world + a derivable runner:

```ts title="src/autometa/base-runner.ts"
import { CucumberRunner } from "@autometa/runner";

export interface BaseWorld {
  readonly state: Record<string, unknown>;
}

export const baseRunner = CucumberRunner.builder<BaseWorld>()
  .withWorld({ state: {} })
  .derivable();
```

Create one steps environment per group (app):

```ts title="src/groups/brew-buddy/autometa.steps.ts"
import { App } from "@autometa/runner";
import { baseRunner } from "../../autometa/base-runner";
import { BrewBuddyApp } from "./app";
import type { BrewBuddyWorld } from "./world";

const runner = baseRunner
  .group("brew-buddy")
  .extendWorld<BrewBuddyWorld>({ brewBuddy: { seen: [] } })
  .extendApp(App.compositionRoot(BrewBuddyApp, { deps: [] }));

export const stepsEnvironment = runner.steps();
```

The CLI loads all step modules, then picks the right `stepsEnvironment` for each feature by group.

### Shared steps and hooks are inherited by groups

A group environment inherits the steps and hooks registered on the environment it was derived from. Register shared steps and hooks on the base runner's own `steps()` surface and every `baseRunner.group(...)` environment sees them, with no per-group installer:

```ts title="src/autometa/common.steps.ts"
import { baseRunner } from "./base-runner";

const { Given, BeforeScenario } = baseRunner.steps();

BeforeScenario("mark scenario start", ({ world }) => {
  world.state["common:started"] = true;
});

Given("the common steps are loaded", function () {
  this.state["common:loaded"] = true;
});
```

Things to know:

- **Where to register.** Inheritance follows the builder the group was created from. `baseRunner.group("x")` inherits from `baseRunner.steps()`. A `baseRunner.fork()` is an isolated copy and does not feed groups, so register shared steps on `baseRunner` itself (a nested `group("a").group("b")` inherits from both `a` and the root).
- **Load the module.** Registration happens when the module runs, so the file must be loaded: list it (or a file that imports it) in `roots.steps`.
- **Only root-level definitions are inherited.** Steps and hooks registered directly on the environment are shared. Definitions declared inside an explicit `feature(...)`/`rule(...)` scope are not.
- **Precedence.** If a group defines a step with the same text as an inherited one, the group's definition wins. Inherited hooks run before the group's own hooks that have the same `order`, for `Before*` and `After*` hooks alike (so a root `AfterScenario` runs before a group `AfterScenario`), and each hook runs once per scenario. Pass an explicit `order` to change this: `Before*` hooks run lowest order first, `After*` hooks highest order first.
- **Scoped steps keep working.** Inherited definitions keep the file they were declared in, so with `modules.stepScoping: "scoped"` a step declared in a root file is visible to every feature, exactly as if it had been registered in the group.
- **Installers still work.** A helper such as `installCommonSteps(env)` that is still called against both the root and a group does not create duplicates: definitions registered from the same call site are collapsed, and the group's own registration is kept. You can delete the installer at your own pace.
- **Worked example.** See [one root, two groups](#worked-example-one-root-two-groups) below.
- **What is not shared.** Worlds, apps and parameter types are configured per builder. A group copies the builder's world, app and `parameterTypes(...)` when it is first created, then evolves independently. Parameter types registered imperatively on the root environment after that are not copied.

### Worked example: one root, two groups

The example below has a root environment and two groups, `shop` and `backoffice`. It shows which steps and hooks
each group sees, how a group overrides an inherited step, and how `order` decides between inherited and group hooks.

```ts title="src/autometa/base-runner.ts"
import { CucumberRunner } from "@autometa/core/runner";

export interface BaseWorld {
  signedInAs?: string;
  session?: string;
  /** What ran in this scenario, in order. */
  lifecycle: string[];
}

// Configure shared world, app, assertion plugins and parameter types BEFORE any
// group(...) call: a group copies them when it is first created.
export const baseRunner = CucumberRunner.builder<BaseWorld>()
  .withWorld<BaseWorld>(() => ({ lifecycle: [] }))
  .derivable();
```

```ts title="src/autometa/root.steps.ts"
import { baseRunner } from "./base-runner";

// The base runner's own environment. Everything registered here is inherited
// by every baseRunner.group(...) environment.
export const stepsEnvironment = baseRunner.steps();
const { Given, Then, BeforeScenario, AfterScenario, ensure } = stepsEnvironment;

BeforeScenario("root setup", ({ world }) => {
  world.lifecycle.push("root:before");
});

AfterScenario("root teardown", ({ world }) => {
  world.lifecycle.push("root:after");
});

Given("I am signed in as {string}", (user: string, world) => {
  world.signedInAs = user;
  world.session = "generic-session";
});

Then("the hooks so far were {string}", (expected: string, world) => {
  ensure(world.lifecycle.join(", ")).toBe(expected);
});
```

```ts title="src/groups/shop/autometa.steps.ts"
import { baseRunner, type BaseWorld } from "../../autometa/base-runner";

interface ShopWorld {
  cart: string[];
}

export const stepsEnvironment = baseRunner
  .group("shop")
  .extendWorld<ShopWorld>({ cart: [] })
  .steps();

const { Given, When, Then, BeforeScenario, AfterScenario, ensure } = stepsEnvironment;
type World = BaseWorld & ShopWorld;

// Default order (5), the same as the root hook, so the inherited root hook runs first.
BeforeScenario("shop setup", ({ world }) => {
  world.lifecycle.push("shop:before");
});

AfterScenario("shop teardown", ({ world }) => {
  world.lifecycle.push("shop:after");
});

// Same text as the root step: in shop features this definition wins.
Given("I am signed in as {string}", (user: string, world: World) => {
  world.signedInAs = user;
  world.session = `shop-session-for-${user}`;
});

When("I add {string} to my cart", (item: string, world: World) => {
  world.cart.push(item);
});

Then("I am using a shop session", (world: World) => {
  ensure(world.session).toBe(`shop-session-for-${world.signedInAs}`);
});
```

```ts title="src/groups/backoffice/autometa.steps.ts"
import { baseRunner } from "../../autometa/base-runner";

export const stepsEnvironment = baseRunner.group("backoffice").steps();
const { Then, BeforeScenario, AfterScenario, ensure } = stepsEnvironment;

// order 1 is lower than the root hook's default 5, so this runs BEFORE the
// inherited root BeforeScenario.
BeforeScenario(
  "open audit window",
  ({ world }) => {
    world.lifecycle.push("backoffice:before");
  },
  { order: 1 }
);

AfterScenario("close audit window", ({ world }) => {
  world.lifecycle.push("backoffice:after");
});

Then("I am using the generic session", (world) => {
  ensure(world.session).toBe("generic-session");
});
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features/**/*.feature"], // hoisted features (optional)
      // root.steps.ts must be loaded for the shared registrations to happen.
      steps: ["src/autometa/root.steps.ts", "src/groups/**/autometa.steps.ts"],
    },
    modules: {
      relativeRoots: {
        features: [".features/**/*.feature"],
        steps: ["steps/**/*.steps.ts"],
      },
      groups: {
        shop: { root: "src/groups/shop", modules: ["checkout"] },
        backoffice: { root: "src/groups/backoffice", modules: ["reports"] },
      },
    },
  },
});
```

The features use the root step and each group's own steps:

```gherkin title="src/groups/shop/checkout/.features/checkout.feature"
Feature: Checkout

  Scenario: Shop sign-in overrides the root step
    Given I am signed in as "ada"
    When I add "flat white" to my cart
    Then I am using a shop session
    And the hooks so far were "root:before, shop:before"
```

```gherkin title="src/groups/backoffice/reports/.features/reports.feature"
Feature: Reports

  Scenario: Backoffice uses the inherited root step
    Given I am signed in as "grace"
    Then I am using the generic session
    And the hooks so far were "backoffice:before, root:before"
```

What each environment sees:

| | Root (`baseRunner.steps()`) | `shop` group | `backoffice` group |
| --- | --- | --- | --- |
| `Given I am signed in as {string}` | root definition | **shop definition** (overrides the root one) | root definition (inherited) |
| `Then the hooks so far were {string}` | yes | yes (inherited) | yes (inherited) |
| `When I add {string} to my cart` | no | yes | no: `No step definition matched` |
| `Then I am using a shop session` | no | yes | no |
| `Then I am using the generic session` | no | no | yes |
| Hooks that run, in order | `root:before`, `root:after` | `root:before`, `shop:before`, `root:after`, `shop:after` | `backoffice:before`, `root:before`, `root:after`, `backoffice:after` |

Reading the hook order:

- **Equal `order`: inherited first.** The shop hooks and the root hooks all have the default order `5`, so the
  inherited root hook runs first, for `BeforeScenario` and for `AfterScenario` alike.
- **Explicit `order` wins over inheritance.** The backoffice `BeforeScenario` sets `order: 1`, so it runs before the
  inherited root hook. Its `AfterScenario` keeps the default order, so the root `AfterScenario` runs first. To run a
  group's `After*` hook before an inherited one, give it a **higher** `order` (`After*` hooks run highest order
  first).
- **Each hook runs once per scenario.** Inherited hooks are not duplicated, even when the same installer function
  registers them on both the root and the group.

Overriding:

- **Steps** are overridden by registering the same expression text in the group. The group's own definitions are
  matched before inherited ones, so the first match is the group's. Other groups keep the root definition.
- **Hooks** cannot be replaced by a group: an inherited hook always runs. Use `order` to place group hooks around it,
  or give the root hook `tags` so it only runs where it is wanted.
- **Group-local steps stay in their group.** Using a `shop` step in a `backoffice` feature fails that step with
  `No step definition matched`; the inherited root steps before it still pass.


### Group apps and assertion plugins

A group can compose its own app on top of the base app with `.extendApp(App.compositionRoot(...))`. The group's
composition root can depend on services that only the base composition root registers, and the group's worlds get
the **group's** app, even though the base builder already registered one with `.app(...)`. Groups that do not call
`extendApp` get the base app.

Assertion plugins registered on the base builder survive `.extendWorld(...)` and `.extendApp(...)`, so
`ensure.<facet>` stays typed and available in group steps without calling `.assertionPlugins(...)` again.

```ts title="src/autometa/base-runner.ts"
import { App, CucumberRunner } from "@autometa/core/runner";
import type { AssertionPlugin } from "@autometa/core/assert";

export class AuditLog {
  readonly entries: string[] = [];
  record(...entries: string[]) {
    this.entries.push(...entries);
  }
}

export class PlatformApp {
  constructor(public readonly audit: AuditLog) {}
}

export interface BaseWorld {
  lifecycle: string[];
}

const lifecycle: AssertionPlugin<BaseWorld, { is(expected: string[]): void }> =
  ({ ensure }) =>
  (world) => ({
    is(expected) {
      ensure([...world.lifecycle], { label: "scenario lifecycle" }).toStrictEqual(expected);
    },
  });

export const baseRunner = CucumberRunner.builder<BaseWorld>()
  .withWorld<BaseWorld>(() => ({ lifecycle: [] }))
  .app(
    App.compositionRoot(PlatformApp, {
      deps: [AuditLog],
      setup: (compose) => {
        compose.registerClass(AuditLog);
      },
    })
  )
  // After .app(...): withWorld and app replace the world and reset assertion facets.
  .assertionPlugins({ lifecycle })
  .derivable();
```

```ts title="src/groups/shop/autometa.steps.ts"
import { App } from "@autometa/core/runner";
import { AuditLog, baseRunner, type BaseWorld } from "../../autometa/base-runner";

class CartService {
  readonly items: string[] = [];
}

class ShopApp {
  constructor(
    public readonly cart: CartService,
    public readonly audit: AuditLog // registered by the base composition root
  ) {}
}

interface ShopWorld {
  cart: string[];
}

export const stepsEnvironment = baseRunner
  .group("shop")
  .extendWorld<ShopWorld>({ cart: [] })
  .extendApp(
    App.compositionRoot<typeof ShopApp, BaseWorld & ShopWorld>(ShopApp, {
      deps: [CartService, AuditLog],
      setup: (compose) => {
        compose.registerClass(CartService);
      },
    })
  )
  .steps();

const { Then, ensure } = stepsEnvironment;

Then("the shop app is wired", (world) => {
  ensure(world.app).toBeInstanceOf(ShopApp); // not PlatformApp
  ensure(world.app.audit).toBeInstanceOf(AuditLog); // resolved from the base container
  ensure.lifecycle.is([]); // the base runner's plugin, still typed (no hooks are registered in this snippet)
});
```

Each scenario still gets a fresh world and a fresh app, in the root and in every group.

## 3) Add modules for targeted runs (and scoped steps)

Configure module roots and declarations in `autometa.config.ts`:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    roots: {
      features: ["src/features/**/*.feature"], // hoisted features (optional)
      steps: ["src/autometa/root.steps.ts", "src/groups/**/autometa.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      relativeRoots: {
        features: [".features/**/*.feature"],
        steps: ["steps/**/*.steps.ts"],
      },
      groups: {
        backoffice: {
          root: "src/groups/backoffice",
          modules: ["reports", { name: "orders", submodules: ["cancellations"] }],
        },
      },
    },
  },
});
```

With this shape, Autometa can:

- Expand `relativeRoots` into real `roots.*` entries under each selected module directory.
- Filter module expansion via the CLI (`-g/-m`).
- Scope step visibility by file location when `stepScoping: "scoped"`.

## 4) Scoping hoisted features into a module

If a feature file lives outside any group/module folder (“hoisted”), you can still opt into scoped steps.

```gherkin
@scope(backoffice:reports)
Feature: ...
```

That matches the tag parser used by the CLI (`@scope:<...>`, `@scope=<...>`, or `@scope(<...>)`).

### Hoisted feature scoping modes

By default, hoisted features **must** declare scope via `@scope(...)`. You can configure this:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    modules: {
      hoistedFeatures: {
        // "tag" (default): hoisted features need @scope(...)
        // "directory": infer group/module from the feature's directory under roots.features
        scope: "tag",
        // When true (default), error if inference doesn't match a declared group/module
        strict: true,
      },
    },
  },
});
```

Note: `@scope(<group>)` assigns the feature to a group, but it does **not** intentionally “downgrade” a feature that already lives under a module directory (path-based module inference still applies).

## 5) CLI workflow

See `Reference → CLI` for full syntax, but the common monorepo flows are:

```bash
# Run everything in a group (often "an app")
autometa run -g backoffice

# Run one module in a group (unambiguous suffix)
autometa run -g backoffice -m reports

# Run a deep module (exact id)
autometa run -m backoffice:orders:cancellations
```

If you also pass explicit feature patterns, note that `-g/-m` affects module/step loading but does not automatically rewrite your patterns.
