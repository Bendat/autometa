# Runner composition example

The HTTP side of the Brew Buddy API, written as a [suite tree](../../documentation/website/docs/getting-started/suite-tree.md).
The builder version composed an `App` in a DI container and handed it to a runner. The tree builds the same pieces as
fixtures: the `http` client is a package fixture at the top of the world, and `app.api` is the request helper the steps
call, built on it. What a feature's scenarios share (the lifecycle record) is a feature-scoped fixture.

It runs the shared `http` catalogue, `../.features/http/http-client.feature` and `lifecycle-hooks.feature`, so its
scenarios are the same as the other examples'.

## Running it

The scenarios call the Brew Buddy API, and the `Background` checks its `/health` first. Start the API before the run:

```sh
pnpm --filter @autometa/examples-api dev     # listens on port 4000 (PORT)
```

Then, from this directory:

```sh
pnpm test                    # the standalone runtime: autometa run --standalone
pnpm test:vitest             # the same features under Vitest
pnpm exec autometa verify    # parse, resolve and bind every step; runs no scenario
pnpm type-check
```

`BREW_BUDDY_BASE_URL` aims the client at another API (default `http://localhost:4000`).

## The tree

```
src/
  suite.ts                    the root: env, the state slot, the fixtures (lifecycle, http, api) and the lifecycle hooks
  composition/http-app.ts     BrewBuddyHttpApp: the request helper of a scenario, app.api
  steps/common.steps.ts       the Background: the base URL, and the health check
  steps/requests.steps.ts     requests, response status, headers and JSON
  steps/lifecycle.steps.ts    the lifecycle record, checked against tables
  support/json.ts             JSON path lookup and value coercion for the table steps
autometa.config.ts            the root and the step files, and the two shared features
vitest.config.ts              the same two features under Vitest
```

## What the builder had, and what the tree has instead

| Builder | Suite tree |
| --- | --- |
| `CucumberRunner.builder().withWorld(...)` | `state: { apiBaseUrl: slot<string>() }` on the root |
| `world.baseUrl`, read from `process.env` in a project file | `env.BREW_BUDDY_BASE_URL`, declared with `defineEnv` and read in a step or hook |
| `world.lifecycle`, shared by a feature's scenarios | `app.lifecycle`, a feature-scoped fixture |
| `App.compositionRoot`, `registerFactory(HTTP_CLIENT)`, `registerClass` with an injected world | `http: httpClient(...)`, a package fixture, and `api: ({ http }) => new BrewBuddyHttpApp(http)` |
| `BeforeScenario`, `BeforeFeature`, `AfterFeature` | `Before`, `BeforeFeature`, `AfterFeature` |
| `AfterStep`, with `metadata.step.status` | `AfterStep`, with `step.keyword`, `step.text` and `step.status` |
| `world.runtime.requireTable("horizontal")` | `{ table: tableOf({ ... }) }` on the step, and `table.hashes()` |
| `world.runtime.consumeDocstring()` | `{ docString: docStringOf().optional() }`, and `docString?.content` |
| `import { Given } from "../step-definitions"` | `import { Given } from "../suite"` |

## Notes

- `httpClient` records every call in the run's ledger: each call attaches a record to its step. Reports carry these
  records now; the results do not change.
- The lifecycle switches (`AUTOMETA_LIFECYCLE_DEBUG` and `AUTOMETA_LIFECYCLE_LOGS`) are booleans in `env`. A value
  that is not a boolean word (`true`, `1`, `yes`, ...) fails every scenario with
  [AM2524](../../documentation/website/docs/reference/error-codes.md#am2524), naming the variable. The builder version
  treated any value other than `0`, `false`, `no` or `off` as on.
- `AUTOMETA_DEBUG` no longer switches the lifecycle logging on. It is Autometa's own variable, so the example doesn't
  declare it: a project's `env` that declares it as a boolean would refuse the values Autometa accepts for it.
