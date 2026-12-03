---
sidebar_position: 2
---

# Hooks & Lifecycle

Autometa provides a rich set of hooks to manage the lifecycle of your tests. These hooks allow you to execute code at specific points in the test execution process.

## Execution Order

This diagram shows the execution order of Autometa hooks during a single feature run:

```mermaid
sequenceDiagram
  participant Feature
  participant Rule
  participant Outline as ScenarioOutline
  participant Scenario
  participant Step

  Feature->>Feature: BeforeFeature
  alt Feature has Rule blocks
    loop each Rule
      Rule->>Rule: BeforeRule
      Note over Rule,Scenario: Scenarios may also be Scenario Outlines
      loop each Scenario / Example
        Outline->>Outline: BeforeScenarioOutline (optional)
        Scenario->>Scenario: BeforeScenario
        loop each Step
          Step->>Step: BeforeStep
          Step->>Step: Step definition
          Step->>Step: AfterStep
        end
        Scenario->>Scenario: AfterScenario
        Outline->>Outline: AfterScenarioOutline (optional)
      end
      Rule->>Rule: AfterRule
    end
  else No Rule blocks
    loop each Scenario / Example
      Outline->>Outline: BeforeScenarioOutline (optional)
      Scenario->>Scenario: BeforeScenario
      loop each Step
        Step->>Step: BeforeStep
        Step->>Step: Step definition
        Step->>Step: AfterStep
      end
      Scenario->>Scenario: AfterScenario
      Outline->>Outline: AfterScenarioOutline (optional)
    end
  end
  Feature->>Feature: AfterFeature
```

Suite-level setup/teardown (run once per test process) is intentionally handled by your **host runner** (Vitest/Jest/Playwright) or by modules you load via `roots.support` / `roots.hooks` (see below).

## Hook Ordering

Hook ordering is determined by:

1. `order` (lower runs first for `Before*`, higher runs first for `After*`)
2. scope depth (more nested hooks run first for `Before*`, and last for `After*`)

By default, hooks have an order of `5`.

```ts
BeforeScenario("start a stub server", ({ world }) => {
  void world;
}).order(1);
```

You can also set `order` via the options object:

```ts
BeforeScenario(
  "start a stub server",
  ({ world }) => {
    void world;
  },
  { order: 1 }
);
```

## Worlds Per Scope

Autometa always creates a fresh **scenario world** per scenario. It can *also* create “persistent” worlds for higher scopes, but only when needed:

- **Feature world**: created when you register `BeforeFeature`/`AfterFeature` hooks.
- **Rule world**: created when you register `BeforeRule`/`AfterRule` hooks.
- **Scenario outline world**: created when you register `BeforeScenarioOutline`/`AfterScenarioOutline` hooks.

When a persistent world exists, it becomes the `parent` world for the next nested scope (feature → rule → scenario outline → scenario).

This means:

- Feature hooks run with a **feature world**
- Rule hooks run with a **rule world**
- Scenario outline hooks run with a **scenario outline world**
- Scenario hooks + step definitions run with a **scenario world**

If you never register feature/rule/outline hooks, those worlds are never created—so scenarios run with just the scenario world.

```mermaid
flowchart TD
  FeatureWorld["Feature world (optional)"] --> RuleWorld["Rule world (optional)"]
  RuleWorld --> OutlineWorld["Scenario outline world (optional)"]
  OutlineWorld --> ScenarioWorld["Scenario world (always)"]
  FeatureWorld -. context.parent .-> RuleWorld
  RuleWorld -. context.parent .-> OutlineWorld
  OutlineWorld -. context.parent .-> ScenarioWorld
```

### Accessing parent worlds from a scenario

Autometa does not automatically add typed `world.feature` / `world.rule` properties. Instead:

- Your `.withWorld(...)` factory receives `context.parent` when a parent world exists.
- A non-enumerable `world.ancestors` array is attached, containing the parent world and its parents (nearest-first).

If you want selected values copied from the parent world into the child world, opt-in via `WORLD_INHERIT_KEYS`:

```ts
import { WORLD_INHERIT_KEYS } from "@autometa/runner";

export const worldDefaults = {
  baseUrl: "",
  [WORLD_INHERIT_KEYS]: ["baseUrl"] as const,
};
```

Because persistent worlds can be shared across many scenarios (including concurrent runs), treat them as read-only unless you intentionally want shared state.

## Hook Arguments

All hooks receive an object containing the `World` and other context information.

```ts
BeforeScenario(({ world, scope, metadata }) => {
  console.log(`Starting scenario: ${scope.name}`);
});
```

- **`world`**: The current scenario's world instance.
- **`scope`**: Information about the current scope (feature, scenario, etc.).
- **`metadata`**: Additional metadata about the hook execution.

## Registering Hooks

Hooks come from your exported `stepsEnvironment` (typically from `src/step-definitions.ts`):

```ts
// src/step-definitions.ts
export const stepsEnvironment = runner.steps();

export const {
  BeforeFeature,
  AfterFeature,
  BeforeRule,
  AfterRule,
  BeforeScenarioOutline,
  AfterScenarioOutline,
  BeforeScenario,
  AfterScenario,
  BeforeStep,
  AfterStep,
} = stepsEnvironment;

BeforeScenario(({ world }) => {
  world.db.connect();
});

AfterScenario(({ world }) => {
  world.db.disconnect();
});
```

## Hook Tags (Filtering)

A hook with `tags` only runs when the effective tags of the thing it is running for match. Hooks without tags run every time.

```ts
BeforeScenario(({ world }) => {
  world.db.seed();
}, { tags: ["@database"] });

AfterScenario(({ world }) => {
  world.db.cleanup();
}, { tags: ["@database and not @readonly"] });

// Equivalent to passing `tags` in the options; arguments are appended.
BeforeScenario(({ world }) => world.cache.warm()).tags("@cache", ["@perf"]);
```

**Semantics**

- Each entry in `tags` is a [Cucumber tag expression](https://github.com/cucumber/tag-expressions): `@a`, `not @a`, `@a and not @b`, `(@a or @b) and @c`.
- Entries are combined with **OR**: the hook runs if any entry matches. Use `and` inside a single expression when all tags are required.
- For scenario and step hooks (`BeforeScenario`, `AfterScenario`, `BeforeStep`, `AfterStep`) the effective tags are the feature, rule, scenario or outline, and example tags merged, including tags written in the `.feature` file and tags set on the scope in code.
- For `BeforeFeature`/`AfterFeature`, `BeforeRule`/`AfterRule` and `BeforeScenarioOutline`/`AfterScenarioOutline`, the hook is matched against the tags of that scope and its ancestors (a rule inherits the feature's tags).
- Blank entries are ignored.

Scenario selection itself is still controlled via `test.tagFilter` in `autometa.config.ts`.

## Hook Failures

- **Before hooks are fail-fast.** If a `Before*` hook throws, the remaining `Before*` hooks of that phase (and the scenario body) are skipped.
- **After hooks always all run.** `AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule` and `AfterFeature` hooks each run even when an earlier hook in the same phase threw, so cleanup is never skipped by an unrelated failing cleanup. A single failure is rethrown as-is; several failures are combined into one error whose `cause` is the array of individual errors. Teardown errors are also reported alongside a failure from the scenario itself.

## Hook and Step Timeouts

Hooks and steps accept a `timeout` option, either milliseconds or a `[value, unit]` tuple (`"ms"`, `"s"`, `"m"`, `"h"`).

```ts
BeforeScenario(async ({ world }) => {
  await world.db.seed();
}, { timeout: [10, "s"] });

Given("the report is generated", async (world) => {
  await world.reports.waitForCompletion();
}, { timeout: 5_000 });
```

- If the handler has not settled when the timeout elapses, it fails with an `ExecutionTimeoutError` naming the hook (type, description and source) or the step (keyword and text), for example `Step "Given the report is generated" timed out after 5000ms`.
- Handlers cannot be cancelled: the timed-out handler may keep running in the background, but its result is ignored.
- A failed timeout in an After hook is treated like any other After hook failure: the remaining After hooks still run.
- Hook and step timeouts apply on top of the scenario timeout (`test.timeout` or the scenario's own `timeout`), which still bounds the whole scenario including its hooks. Without a hook or step `timeout`, only the scenario timeout applies.

## Global Hooks

Autometa does not provide a runner-agnostic `BeforeAll`/`AfterAll` hook surface from `stepsEnvironment`. For “run once” setup, use one of these patterns:

- **Host runner setup**: use the runner’s native mechanism (Vitest setup files, Jest `globalSetup`, Playwright `globalSetup`) when you need true once-per-process semantics.
- **Root modules**: for side-effect imports that must happen before steps, put them in `roots.support` (or `roots.hooks`) so the CLI/loader imports them before `roots.steps`.

```ts title="autometa.config.ts (side-effect module)"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    roots: {
      support: ["./src/support/setup.ts"],
      steps: ["./src/steps", "./src/step-definitions.ts"],
    },
  },
});
```
