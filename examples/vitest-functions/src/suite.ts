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
 * | `assertionPlugins({ response, json })`| `assertions.facets`, from the same plugins                     |
 * | `.parameterTypes([...])`              | `parameterTypes`                                               |
 * | `BeforeScenario`, `AfterScenario`     | `Before`, `After`                                              |
 */
import {
  HTTP,
  defineEnv,
  defineSuite,
  e,
  ensure,
  type AssertionPluginContext,
  type EnsureOptions,
  type WorldOf,
} from "@autometa/core";

import { BrewBuddyStreamManager } from "./services/stream-manager";
import { TagRegistryService } from "./services/tag-registry.service";
import { brewBuddyParameterTypes } from "./support/parameter-types";
import { coordinates, orderJson, orderLine, priceBoard, receipt } from "./support/typed-tables";
import { brewBuddyPlugins, type ResponseSource } from "./utils/assertions";
import { BrewBuddyClient } from "./utils/http";
import { BrewBuddyMemoryService } from "./utils/memory";
import { createSharedState, scenarioSlots, type LifecycleStepRecord, type ScenarioState } from "./world";

/** What the Brew Buddy steps read from the environment. */
const brewBuddyEnv = defineEnv({
  BREW_BUDDY_BASE_URL: e.url().default("http://localhost:4000"),
  // Any of these switches the lifecycle hooks' logging on.
  AUTOMETA_LIFECYCLE_DEBUG: e.bool().default(false),
  AUTOMETA_LIFECYCLE_LOGS: e.bool().default(false),
  AUTOMETA_DEBUG: e.bool().default(false),
});

/**
 * The assertion plugins `response` and `json` (utils/assertions.ts) become facets: `world.ensure.response.hasStatus(200)`.
 * A facet is one object for the whole run, so it reads the client of the running scenario when it is called.
 */
const runningClient = (): BrewBuddyClient => (root.current().app as { readonly client: BrewBuddyClient }).client;
const runningScenario: ResponseSource = {
  get lastResponse() {
    return runningClient().lastResponse;
  },
  get lastResponseBody() {
    return runningClient().lastResponseBody;
  },
};
const pluginContext: AssertionPluginContext = {
  ensure: Object.assign(<T>(value: T, options?: EnsureOptions) => ensure(value, options), {
    always: <T>(value: T, options?: EnsureOptions) => ensure(value, options),
  }),
  isNot: false,
};

export const root = defineSuite({
  env: brewBuddyEnv,
  parameterTypes: brewBuddyParameterTypes,
  // Table and doc-string types are registered where the node is declared, and a step names them in its options.
  tableTypes: [orderLine, coordinates, priceBoard],
  docStringTypes: [orderJson, receipt],
  state: scenarioSlots,
  assertions: {
    facets: {
      response: brewBuddyPlugins.response(pluginContext)(runningScenario),
      json: brewBuddyPlugins.json(pluginContext)(runningScenario),
    },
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
        memory: ({ state, app }) => new BrewBuddyMemoryService(state as unknown as ScenarioState, app.shared.aliases),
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

/**
 * The world without its step data. A step that declares a table or a doc string has a world whose `table` and
 * `docString` are typed by that declaration, not the messages `World` has, so a helper that takes the world of any step
 * takes this.
 */
export type WorldWithoutData = Omit<World, "table" | "docString">;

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
  readonly AUTOMETA_DEBUG: boolean;
}): boolean {
  return env.AUTOMETA_LIFECYCLE_DEBUG || env.AUTOMETA_LIFECYCLE_LOGS || env.AUTOMETA_DEBUG;
}
