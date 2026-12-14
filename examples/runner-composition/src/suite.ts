/**
 * The root of the runner-composition suite tree. Every feature of the shared `http` catalogue runs on it, and the step
 * files import `Given`, `When`, `Then` and the hooks from here.
 *
 * Where the builder version had a world, a composition root and a step environment, the tree has:
 *
 * | Builder                                              | Suite tree                                                            |
 * | ---------------------------------------------------- | --------------------------------------------------------------------- |
 * | `withWorld(runnerCompositionWorldDefaults)`          | `state` slots (`apiBaseUrl`), empty at the start of each scenario     |
 * | `world.baseUrl`, read from `process.env`             | `env.BREW_BUDDY_BASE_URL`, declared with `defineEnv`                  |
 * | `world.lifecycle`, shared by a feature's scenarios   | `app.lifecycle`, a feature-scoped fixture                             |
 * | `.app(CompositionRoot)` and its DI registrations     | `app.api`, a fixture built on the `http` package fixture              |
 * | `HTTP_CLIENT` token and `registerFactory(HTTP.create)` | `http: httpClient(...)`, a package fixture at the top of the world  |
 * | `BeforeFeature`, `AfterFeature`                      | the same names, on the root                                            |
 * | `BeforeScenario`                                     | `Before`                                                              |
 * | `AfterStep`, `metadata.step.status`                  | `AfterStep`, with `step.keyword`, `step.text` and `step.status`      |
 * | `world.runtime.requireTable("horizontal")`           | `{ table: tableOf({ ... }) }` on the step, and `table.hashes()`       |
 * | `world.runtime.consumeDocstring()`                   | `{ docString: docStringOf().optional() }`, and `docString?.content`   |
 * | `import { Given } from "../step-definitions"`        | `import { Given } from "../suite"`                                    |
 * | `And`, `But` exported from the environment           | not exported: the feature keeps `And` and `But`, and a step is `Given`, `When` or `Then` |
 */
import { httpClient } from "@autometa/http/runner";
import { defineEnv, defineSuite, e, slot, type WorldOf } from "@autometa/autometa";

import { BrewBuddyHttpApp } from "./composition/http-app";

/** One step of a scenario as the lifecycle record keeps it: its scenario, its `keyword text`, and how it ended. */
export interface LifecycleStepRecord {
  readonly scenario: string;
  readonly step: string;
  /** How the step ended: `passed`, `failed`, `skipped` or `pending`. Compare it; do not list the statuses. */
  readonly status: string;
}

/** What the scenarios of one feature file record between them (`app.lifecycle`). */
export interface LifecycleMetrics {
  featureName?: string;
  beforeFeatureRuns: number;
  afterFeatureRuns: number;
  scenarioOrder: string[];
  stepHistory: LifecycleStepRecord[];
}

/** What the example reads from its environment. */
const runnerCompositionEnv = defineEnv({
  // The API the scenarios call. Set in the process environment or a `.env` file, or the default is used.
  BREW_BUDDY_BASE_URL: e.url().default("http://localhost:4000"),
  // Either of these switches the lifecycle hooks' logging on. `AUTOMETA_DEBUG` is not one: it is Autometa's own, and
  // declaring it here would refuse the values Autometa accepts for it.
  AUTOMETA_LIFECYCLE_DEBUG: e.bool().default(false),
  AUTOMETA_LIFECYCLE_LOGS: e.bool().default(false),
});

export const root = defineSuite({
  env: runnerCompositionEnv,
  // What a scenario remembers: the base URL the Background read, for any later step. Empty at the start of each scenario.
  state: { apiBaseUrl: slot<string>() },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // What a feature's scenarios share: the lifecycle record. Built once per feature file, before its first hook
        // reads it, so the counts and the scenario order are the feature's own.
        lifecycle: fixture(
          (): LifecycleMetrics => ({ beforeFeatureRuns: 0, afterFeatureRuns: 0, scenarioOrder: [], stepHistory: [] }),
          { scope: "feature" }
        ),
        // The HTTP client, a package fixture: it sits at the top of the world (`({ http }) => ...`, not `app.http`),
        // one client per scenario. Its base URL comes from `env`.
        http: httpClient(({ env }) => ({ baseUrl: env.BREW_BUDDY_BASE_URL })),
      },
      {
        // The app of a scenario: the request helper the steps call, around the client. It was the composition root's
        // class; the tree builds it here, so nothing is registered and nothing is looked up by a token.
        api: ({ http }) => new BrewBuddyHttpApp(http),
      }
    );
  },
});

export const { Given, When, Then, Before, AfterStep, BeforeFeature, AfterFeature, tableOf, docStringOf } = root;

/** The world a step or hook of this suite receives, as a type a helper or a RegExp step can name. */
export type World = WorldOf<typeof root>;

/** Whether the lifecycle hooks log what they record: either switch. */
function lifecycleLogging(env: { readonly AUTOMETA_LIFECYCLE_DEBUG: boolean; readonly AUTOMETA_LIFECYCLE_LOGS: boolean }): boolean {
  return env.AUTOMETA_LIFECYCLE_DEBUG || env.AUTOMETA_LIFECYCLE_LOGS;
}

// Lifecycle hooks (features/lifecycle-hooks.feature). Feature hooks see the feature-scoped `app.lifecycle`, not the
// scenario's state, so the record lives in that fixture: each scenario of the feature adds to the same one.

BeforeFeature(({ app, feature, env, log }) => {
  app.lifecycle.featureName = feature.name;
  app.lifecycle.beforeFeatureRuns += 1;
  if (lifecycleLogging(env)) {
    log(`Preparing "${feature.name}"`);
  }
});

AfterFeature(({ app, env, log }) => {
  app.lifecycle.afterFeatureRuns += 1;
  if (lifecycleLogging(env)) {
    log(`Finished "${app.lifecycle.featureName ?? "<unknown>"}"`);
  }
});

Before(({ app, scenario, env, log }) => {
  if (!app.lifecycle.scenarioOrder.includes(scenario.name)) {
    app.lifecycle.scenarioOrder.push(scenario.name);
  }
  if (lifecycleLogging(env)) {
    log(`Scenario "${scenario.name}" ready`);
  }
});

AfterStep(({ app, scenario, step, env, log }) => {
  // AfterStep also runs after a step that failed: `step.status` is how it ended, and the record keeps it as it is.
  const label = `${step.keyword} ${step.text}`;
  const entry: LifecycleStepRecord = { scenario: scenario.name, step: label, status: step.status };

  app.lifecycle.stepHistory.push(entry);
  if (lifecycleLogging(env)) {
    log(`Scenario "${scenario.name}" :: ${label} (${step.status})`);
  }
});
