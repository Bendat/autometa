/**
 * The root of the Brew Buddy suite tree. Every feature of this package runs on it: it declares the parameter types,
 * the assertion facets, the state a scenario shares between steps, the fixtures (the API client and the services
 * around it) and the lifecycle hooks. Step files import `Given`, `When` and `Then` from here.
 *
 * Where the builder version of this example had a world, an `app` composition root and a hand-written
 * `StepsEnvironment`, the tree has:
 *
 * | Builder                               | Suite tree                                                     |
 * | ------------------------------------- | -------------------------------------------------------------- |
 * | `world.scenario.*`                    | state slots (`world.state.*`, see `world.ts`)                  |
 * | `world.aliases`, `world.lifecycle`    | `app.shared`, a feature-scoped fixture                         |
 * | `app(CompositionRoot)` and its client | the `app.client`, `app.memory`, `app.streamManager` fixtures   |
 * | `world.baseUrl`                       | `env.BREW_BUDDY_BASE_URL`                                      |
 * | `assertionPlugins({ response, json })`| `assertions.matchers` (`httpMatchers`) and `assertions.facets` (`json`) |
 * | `.parameterTypes([...])`              | `parameterTypes`                                               |
 * | `BeforeScenario`, `AfterScenario`     | `Before`, `After`                                              |
 */
import { HTTP } from "@autometa/http";
import { httpMatchers } from "@autometa/http/runner";
import { defineEnv, defineSuite, e, type WorldOf } from "@autometa/autometa";

import { BrewBuddyStreamManager } from "./services/stream-manager";
import { TagRegistryService } from "./services/tag-registry.service";
import { brewBuddyParameterTypes } from "./support/parameter-types";
import { coordinates, orderJson, orderLine, priceBoard, receipt } from "./support/typed-tables";
import { json } from "./utils/assertions";
import { BrewBuddyClient } from "./utils/http";
import { BrewBuddyMemoryService } from "./utils/memory";
import { createSharedState, scenarioSlots, type LifecycleStepRecord } from "./world";

/** What the Brew Buddy steps read from the environment. */
const brewBuddyEnv = defineEnv({
  BREW_BUDDY_BASE_URL: e.url().default("http://localhost:4000"),
  // Either of these switches the lifecycle hooks' logging on. `AUTOMETA_DEBUG` is not one: it is Autometa's own, and
  // declaring it here would refuse the values Autometa accepts for it.
  AUTOMETA_LIFECYCLE_DEBUG: e.bool().default(false),
  AUTOMETA_LIFECYCLE_LOGS: e.bool().default(false),
});

export const root = defineSuite({
  env: brewBuddyEnv,
  parameterTypes: brewBuddyParameterTypes,
  // Table and doc-string types are registered where the node is declared, and a step names them in its options.
  tableTypes: [orderLine, coordinates, priceBoard],
  docStringTypes: [orderJson, receipt],
  state: scenarioSlots,
  assertions: {
    // The HTTP matchers: `ensure(requireResponse(app.client)).toHaveStatus(200)`, and `.not.toHaveStatus(404)` negated.
    matchers: { ...httpMatchers },
    // `defineFacet` makes `json`: `ensure.json.contains(...)`. It needs the scenario's `client` fixture, which this node declares
    // below, and reads it from the world it is built for.
    facets: { json },
  },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // What the scenarios of one feature file share: ticket and recipe aliases, and the lifecycle record.
        shared: fixture(() => createSharedState(), { scope: "feature" }),
      },
      {
        // One client per scenario, aimed at the API the environment names.
        client: ({ env }) => new BrewBuddyClient(HTTP.create(), env.BREW_BUDDY_BASE_URL),
        // A factory is typed from what its node inherits, so the node's own slots are not on its `state` type.
        memory: ({ state, app }) => new BrewBuddyMemoryService(state, app.shared.aliases),
        // Closes the stream a scenario opened when the scenario ends.
        streamManager: ({ cleanup }) => {
          const manager = new BrewBuddyStreamManager();
          cleanup.add("close the event stream", () => manager.dispose());
          return manager;
        },
        tags: () => new TagRegistryService(),
      }
    );
  },
});

export type World = WorldOf<typeof root>;


export const { Given, When, Then, Before, AfterStep, BeforeFeature, AfterFeature } = root;

/**
 * What a step's `table` and `docString` options take. `tableOf` here is typed with this suite's parameter types, so a
 * column can be `"menuRegion"` or `"httpMethod"` and a misspelt type is a compile error.
 */
export const { tableOf, docStringOf } = root;

// --- lifecycle ---------------------------------------------------------------------------------------------------
//
// Feature hooks run once per feature file and see feature-scoped fixtures (`app.shared`), but not the scenario's
// state. The lifecycle record lives in `app.shared` for that reason: the feature's scenarios add to it.

BeforeFeature(({ app, log, env }) => {
  app.shared.lifecycle.beforeFeatureRuns += 1;
  if (lifecycleLogging(env)) {
    log("Preparing the feature");
  }
});

AfterFeature(({ app, log, env }) => {
  app.shared.lifecycle.afterFeatureRuns += 1;
  if (lifecycleLogging(env)) {
    log("Finished the feature");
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
