/**
 * The root of the Brew Buddy suite tree. Every feature of this package runs on it: it declares the parameter types,
 * the assertion facets, the state a scenario shares between steps, the fixtures (the API client and the services
 * around it) and the lifecycle hooks. Step files import `Given`, `When` and `Then` from here.
 *
 * Where the builder version of this example had a world, a composition root, a runner surface (`autometa/steps.ts`)
 * and a parameter-types file listed in the config, the tree has:
 *
 * | Builder                                          | Suite tree                                                          |
 * | ------------------------------------------------ | ------------------------------------------------------------------- |
 * | `withWorld(brewBuddyWorldDefaults)`, `scenario.*`| state slots (`world.state.*`, see `world.ts`)                       |
 * | `world.aliases`, `world.lifecycle`               | `app.shared`, a feature-scoped fixture                              |
 * | `world.baseUrl`, read from `process.env`         | `env.BREW_BUDDY_BASE_URL`                                           |
 * | `.app(App.compositionRoot(BrewBuddyClient, ...))`| the fixtures below, one for each service, and `app.client`          |
 * | `registerClass(Service, { inject: { world } })`  | a fixture whose factory passes the service what it reads (`state`)  |
 * | `HTTP_CLIENT` token and `registerFactory`        | the `http` fixture                                                  |
 * | `assertionPlugins({ response, json, ... })`      | `assertions.facets`, each made with `defineFacet`                   |
 * | `hasStatusNot(...)` and the other `...Not`       | `ensure.not.response.hasStatus(...)`, with no method of its own     |
 * | a plugin that read `world` in `(world) => ...`   | `ctx.world`, typed by `FacetContext<Need>`                          |
 * | `runtimeAssertionsPlugin` (`ensure.runtime.*`)   | not needed: a step declares the table it reads                      |
 * | `.parameterTypes([...])` and `roots.parameterTypes` | `parameterTypes`, with no entry in the config                    |
 * | `BeforeScenario`, `AfterScenario`                | `Before`, and a fixture's `cleanup.add` for the stream manager      |
 * | `And`, `But` exported from the environment       | not exported: the feature keeps them, a step is `Given`, `When` or `Then` |
 */
import { HTTP, defineEnv, defineSuite, e, type WorldOf } from "@autometa/core";

import { BrewBuddyClient } from "./brew-buddy/domain/clients/client";
import { AdminClient } from "./brew-buddy/domain/clients/admin-client";
import { InventoryClient } from "./brew-buddy/domain/clients/inventory-client";
import { LoyaltyClient } from "./brew-buddy/domain/clients/loyalty-client";
import { MenuClient } from "./brew-buddy/domain/clients/menu-client";
import { OrderClient } from "./brew-buddy/domain/clients/order-client";
import { RecipeClient } from "./brew-buddy/domain/clients/recipe-client";
import { json, recipes, response } from "./brew-buddy/domain/ensure/facets";
import { order } from "./brew-buddy/domain/ensure/order.facet";
import { MenuService } from "./brew-buddy/capabilities/menu/menu.service";
import { OrdersService } from "./brew-buddy/capabilities/orders/orders.service";
import { HttpHistoryService } from "./brew-buddy/http/http-history.service";
import { RecipeArrangerService } from "./brew-buddy/recipes/recipe-arranger.service";
import { RecipeCatalogService } from "./brew-buddy/recipes/recipe-catalog.service";
import { BrewBuddyStreamManager } from "./brew-buddy/services/stream-manager";
import { TagRegistryService } from "./brew-buddy/services/tag-registry.service";
import { BrewBuddyMemoryService } from "./brew-buddy/state/memory.service";
import { brewBuddyParameterTypes } from "./support/parameter-types";
import {
  createSharedState,
  scenarioSlots,
  type LifecycleStepRecord,
  type ScenarioState,
} from "./world";

/** What the Brew Buddy steps read from the environment. */
const brewBuddyEnv = defineEnv({
  BREW_BUDDY_BASE_URL: e.url().default("http://localhost:4000"),
  // Either of these switches the lifecycle hooks' logging on. `AUTOMETA_DEBUG` is not one: it is Autometa's own, and
  // declaring it here would refuse the values Autometa accepts for it.
  AUTOMETA_LIFECYCLE_DEBUG: e.bool().default(false),
  AUTOMETA_LIFECYCLE_LOGS: e.bool().default(false),
});

/**
 * A factory's `state` is typed from what its node inherits, so the slots this node declares are not on it. They are
 * there at run time; the services take them as `ScenarioState`.
 */
const scenarioState = (state: unknown): ScenarioState => state as ScenarioState;

export const root = defineSuite({
  env: brewBuddyEnv,
  parameterTypes: brewBuddyParameterTypes,
  state: scenarioSlots,
  assertions: {
    // `defineFacet` makes each of these: `ensure.response.hasStatus(200)` and, negated, `ensure.not.response.hasStatus(404)`.
    // Each reads the scenario's `client` and `state`, which this node declares, from the world it is built for.
    facets: { response, json, recipes, order },
  },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // What the scenarios of one feature file share: ticket and recipe aliases, and the lifecycle record.
        shared: fixture(() => createSharedState(), { scope: "feature" }),
        // The HTTP client of a scenario, aimed at the API the environment names. Every client and service shares it.
        http: ({ env }) =>
          HTTP.create()
            .sharedHeader("accept", "application/json")
            .sharedAllowPlainText(true)
            .url(env.BREW_BUDDY_BASE_URL),
        history: () => new HttpHistoryService(),
        tags: () => new TagRegistryService(),
        recipeCatalog: () => new RecipeCatalogService(),
        // Closes the stream a scenario opened when the scenario ends (it was an `AfterScenario` hook).
        streamManager: ({ cleanup }) => {
          const manager = new BrewBuddyStreamManager();
          cleanup.add("close the event stream", () => manager.dispose());
          return manager;
        },
      },
      {
        memory: ({ state, app }) => new BrewBuddyMemoryService(scenarioState(state), app.shared.aliases),
        menuClient: ({ app }) => new MenuClient(app.http),
        recipeClient: ({ app }) => new RecipeClient(app.http),
        orderClient: ({ app }) => new OrderClient(app.http),
        loyaltyClient: ({ app }) => new LoyaltyClient(app.http),
        inventoryClient: ({ app }) => new InventoryClient(app.http),
        adminClient: ({ app }) => new AdminClient(app.http),
      },
      {
        menu: ({ state, app }) =>
          new MenuService(app.history, app.menuClient, app.memory, scenarioState(state)),
        ordering: ({ state, app }) =>
          new OrdersService(app.history, app.memory, app.orderClient, scenarioState(state)),
        arrangeRecipes: ({ app }) =>
          new RecipeArrangerService(app.history, app.recipeClient, app.memory, app.recipeCatalog),
      },
      {
        // The facade the steps use (`app.client`): the clients and services above, behind one name.
        client: ({ app }) =>
          new BrewBuddyClient(
            app.http,
            app.memory,
            app.history,
            app.menuClient,
            app.recipeClient,
            app.orderClient,
            app.loyaltyClient,
            app.inventoryClient,
            app.adminClient,
            app.arrangeRecipes,
            app.streamManager,
            app.tags,
            app.menu,
            app.ordering
          ),
      }
    );
  },
});

/** The world a step or hook of this suite receives, as a type a helper or a RegExp step can name. */
export type World = WorldOf<typeof root>;

export const { Given, When, Then, Before, AfterStep, BeforeFeature, AfterFeature } = root;

/** What a step's `table` and `docString` options take, typed with this suite's parameter types. */
export const { tableOf, docStringOf } = root;

// --- lifecycle ---------------------------------------------------------------------------------------------------
//
// Feature hooks run once per feature file and see feature-scoped fixtures (`app.shared`), but not the scenario's
// state. The lifecycle record lives in `app.shared` for that reason: the feature's scenarios add to it.

BeforeFeature(({ app, feature, log, env }) => {
  app.shared.lifecycle.beforeFeatureRuns += 1;
  if (lifecycleLogging(env)) {
    log(`Preparing "${feature.name}"`);
  }
});

AfterFeature(({ app, feature, log, env }) => {
  app.shared.lifecycle.afterFeatureRuns += 1;
  if (lifecycleLogging(env)) {
    log(`Finished "${feature.name}"`);
  }
});

Before(({ state, app, scenario, log, env }) => {
  // What a scenario always has, as the builder's scenario state started with.
  state.createdItems = [];
  state.expectOrderFailure = false;
  state.lastOrderError = undefined;

  if (!app.shared.lifecycle.scenarioOrder.includes(scenario.name)) {
    app.shared.lifecycle.scenarioOrder.push(scenario.name);
  }
  if (lifecycleLogging(env)) {
    log(`Scenario "${scenario.name}" ready`);
  }
});

AfterStep(({ app, scenario, step, log, env }) => {
  const label = `${step.keyword} ${step.text}`;
  // AfterStep also runs after a step whose handler threw: `step.status` is how it ended (compared, not listed: the
  // statuses grow), and `step.error` is what it threw.
  const entry: LifecycleStepRecord = { scenario: scenario.name, step: label, status: step.status };

  app.shared.lifecycle.stepHistory.push(entry);
  if (lifecycleLogging(env)) {
    log(`Scenario "${scenario.name}" :: ${label} (${step.status})`);
  }
});

function lifecycleLogging(env: {
  readonly AUTOMETA_LIFECYCLE_DEBUG: boolean;
  readonly AUTOMETA_LIFECYCLE_LOGS: boolean;
}): boolean {
  return env.AUTOMETA_LIFECYCLE_DEBUG || env.AUTOMETA_LIFECYCLE_LOGS;
}
