# Playwright Functions Example

This example runs the shared Brew Buddy feature catalogue (`examples/.features`) as a **suite tree** on Playwright as the
test runner: one root (`src/suite.ts`) declares the parameter types, the assertion facets, the state a scenario shares
between steps, the fixtures and the lifecycle hooks, and the step files add their steps to it. There is no builder
(`CucumberRunner`), no dependency-injection container and no world type to keep in step with a composition root. See
[Write a project as a suite tree](../../documentation/website/docs/getting-started/suite-tree.md) and the smaller
[`suite-tree-cafe`](../suite-tree-cafe) example for the tree itself, and
[`vitest-functions`](../vitest-functions) for the same domain on Vitest.

It keeps a domain harness (`src/brew-buddy`): an API facade, capability services and the scenario's memory. The harness
is plain classes; what the tree changed is how they are wired (see below).

## Structure

```
playwright-functions/
├── src/
│   ├── suite.ts             # The root: env, parameter types, state, facets, fixtures, lifecycle hooks, and the
│   │                        #   exported Given/When/Then/Before/AfterStep/BeforeFeature/AfterFeature/tableOf/docStringOf
│   ├── world.ts             # The scenario's state slots, and what a feature's scenarios share (aliases, lifecycle)
│   ├── support/
│   │   └── parameter-types.ts   # defineParameterType values: httpMethod, menuRegion, menuSelection, menuSeasonal
│   ├── brew-buddy/          # Domain harness (API facade + scenario services + capabilities)
│   │   ├── domain/clients/  #   BrewBuddyClient facade (`app.client`) and the HTTP client of each resource
│   │   ├── domain/ensure/   #   Assertion facets: json, recipes, order (defineFacet); HTTP matchers in suite.ts
│   │   ├── capabilities/    #   Intent-focused services (MenuService, OrdersService)
│   │   ├── recipes/         #   Recipe catalogue and arranger
│   │   ├── http/            #   HTTP history (the last response, kept for the assertions)
│   │   ├── services/        #   Scenario-scoped helpers (stream manager, tag registry)
│   │   └── state/           #   Scenario memory
│   ├── steps/               # Step definitions, grouped by intent; each imports its keywords from ../suite
│   │   ├── brew-buddy/      #   Domain steps (menu/orders/recipes/requests/tags/inventory/loyalty)
│   │   └── system/          #   Framework steps (setup/debug/lifecycle)
│   ├── utils/               # Shared utilities (json helpers, regions, SSE)
│   └── features.spec.ts     # Imports the feature files Playwright runs; the loader turns them into tests
├── autometa.config.ts       # Autometa configuration
├── playwright.config.ts     # Playwright configuration
└── package.json
```

## How the builder concepts map to the tree

| Before (builder) | Now (suite tree) |
| --- | --- |
| `CucumberRunner.builder().withWorld(...).app(...).assertionPlugins(...).parameterTypes(...)`, exported as `stepsEnvironment` | `defineSuite({ ... })` in `src/suite.ts`, exported as `root` |
| `world.scenario.*` (menu snapshot, last order, ...) | state slots (`state: scenarioSlots` in `src/world.ts`), read and written as `world.state.order` |
| `world.aliases`, `world.lifecycle` (inherited by a feature's scenarios) | `app.shared`, a **feature-scoped fixture** |
| `App.compositionRoot(BrewBuddyClient, { setup })` and its `registerClass` calls, with `inject: { world: lazy }` | one fixture for each service, in layers, built from the fixtures before it; a service that read the world takes the `state` slots (and `shared` aliases) in its constructor |
| `HTTP_CLIENT` token and `registerFactory(HTTP_CLIENT, () => HTTP.create())` | the `http` fixture, aimed at `env.BREW_BUDDY_BASE_URL` |
| `world.app` (the `BrewBuddyClient` facade) | `app.client`, a fixture built from the others: `world.app.client.history`, `.menu`, `.ordering`, `.admin`, ... |
| `world.baseUrl` from `process.env.BREW_BUDDY_BASE_URL` (read while the project loads) | `env.BREW_BUDDY_BASE_URL` (`defineEnv`), read when a scenario needs it |
| `AfterScenario(({ world }) => world.app.streamManager.dispose())` | the `streamManager` fixture registers `cleanup.add(...)` when it is built |
| `.assertionPlugins({ response, json, recipes, order })`, each `({ ensure, isNot }) => (world) => facet` | `assertions: { matchers: { ...httpMatchers }, facets: { json, recipes, order } }`; facets are made with `defineFacet`, typed with `FacetContext<Need>`; the world is `ctx.world` |
| `hasStatusNot(...)`, `hasHeaderNot(...)` | no method of their own: `world.ensure(requireResponse(world)).not.toHaveStatus(404)` |
| `runtimeAssertionsPlugin` (`ensure.runtime.hasTable(...)`) | not needed: a step that reads a table declares it, and a feature that gives none fails the step (AM2301) |
| `ensure` re-exported from the environment, cast to the plugins' type | `world.ensure` for the facets; `ensure` from `@autometa/autometa` for plain value checks |
| `.parameterTypes([...])` and `roots.parameterTypes` in the config | `parameterTypes` of the root, each from `defineParameterType`; nothing in the config |
| `BeforeScenario`, `AfterStep`, `BeforeFeature`, `AfterFeature` | `Before`, `AfterStep`, `BeforeFeature`, `AfterFeature` on the root. `AfterStep` reads `step.status` |
| `world.runtime.requireTable("horizontal")` | `{ table: tableOf({ name: "string", price: "float" }) }`: `world.table.hashes()` is typed and converted |
| `world.runtime.requireTable("vertical")` / `consumeTable("vertical")` | `{ table: tableOf(), transpose: true }`, or `tableOf().optional()` for an order placed with no details; the step hands the table to the service |
| `world.runtime.consumeDocstring()` | `{ docString: docStringOf().optional() }`, and `docString?.content` |
| `world.runtime.getStepMetadata()`, `currentStep` | `scenario.name`, `feature`, `step` on the world |
| `And`, `But` exported from the environment | not exported: the feature keeps them, and a step is `Given`, `When` or `Then` |

### What changed in the steps, beyond the keywords

- **The `{menuSelection}` parameter type.** The builder's transformer received the world and checked the beverage against
  the scenario's region. A tree transformer is a pure function of the matched text, so `assertRegionFits` in
  `src/steps/brew-buddy/menu.steps.ts` does that check in the step that takes the type.
- **Regular-expression steps stay.** The two `the response header "..." should [not] equal "..."` steps and
  `each recipe should include fields ...` are `RegExp` steps: their groups arrive as strings, then the world.
- **Order preference checks.** `ensure.order.milkIs(...)` is a facet that reads the scenario's `order` slot. The service
  can no longer reach `ensure` through the world, so `OrdersService.refreshRecordedOrder()` fetches the order again and the
  step makes the assertion.
- **Step metadata.** `src/steps/system/debug.steps.ts` prints what the tree's world holds: `feature` (name, tags, uri),
  `scenario` (name, tags, the outline's `example`) and `step` (keyword, text, line). The builder's `currentStep` also named
  the step definition and its source line.
- **`AUTOMETA_DEBUG` no longer switches the lifecycle logging on.** It is Autometa's own variable, so the example does not
  declare it in `env`. `AUTOMETA_LIFECYCLE_DEBUG` and `AUTOMETA_LIFECYCLE_LOGS` do, and are booleans.

## Running Tests

### Prerequisites

1. Start the example API server:
   ```bash
   pnpm dev:examples:api
   ```
   It listens on `http://localhost:4000`. To use another address, set `BREW_BUDDY_BASE_URL`.

2. The scenarios call the API only, so no browsers are needed.

### Run Tests

From this package directory:

```bash
# Run the feature tests on Playwright (`autometa run`: your playwright.config.ts, the loader registered)
pnpm test

# Run one feature: the loader leaves the features you did not name out
pnpm exec autometa run ../.features/http/recipe-resource.feature

# Run with UI mode (interactive)
pnpm test:ui

# List all tests without running
pnpm test:list

# Check the project without running a scenario: parse, resolve and bind every feature
pnpm exec autometa verify

# The built-in runtime, over every feature of the shared catalogue
pnpm exec autometa run --standalone
```

`src/features.spec.ts` imports the feature files Playwright runs (`http-client` and `recipe-resource`). The shared
catalogue has more features than this example has steps for: `autometa verify` and the standalone run list the ones with
undefined steps (`data-handling`, `order-streaming` and `order-readiness`), which are not part of the Playwright run.

## Configuration

### autometa.config.ts

```typescript
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "playwright",
    roots: {
      features: ["../.features"],
      // The root first, then the step files that add to it.
      steps: ["./src/suite.ts", "./src/steps/**/*.steps.*"],
    },
  },
});
```

There is no `parameterTypes` root: the parameter types are declared on the root in `src/suite.ts`.

### playwright.config.ts

`testDir` is `./src` and `testMatch` is `**/*.spec.ts`: Playwright runs `src/features.spec.ts`, whose imports of `.feature`
files the loader (`@autometa/playwright-loader/register`) turns into tests.

## Notes

- This example uses the `@autometa/playwright-loader` package for `.feature` file transformation. The bridge code it
  generates imports `@autometa/runner` and `@autometa/playwright-executor` from the project, so both are dependencies of
  this package even though no file imports them.
- Feature files are shared with other examples via `../.features`.
