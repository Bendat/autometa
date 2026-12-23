---
title: "Start services for a run"
sidebar_label: "Start services for a run"
description: "Start the services a run needs before it begins and stop them afterwards."
slug: /how-to/running/services-for-a-run
---

# Start services for a run

A run often needs something running beside it: a database, a queue, a stand-in API. This page shows one way to start those services from the suite tree you already have. The code is yours to copy and adapt: Autometa has no package that starts services.

The pattern has five parts, and each has a snippet below:

1. A **run-scoped fixture** starts the services the first time a step reads them.
2. A **health check** polls each service until it answers, with a timeout, and fails with a message that names the service if it never comes up.
3. **`cleanup`** registers the teardown, so the services stop when the run ends, whether or not a scenario failed.
4. The **URLs come from env**, so the same suite runs against services it started and against services that already exist.
5. An **already-running profile**: when env says the services exist, the fixture starts nothing.

The examples use a made-up café, `cafe.example`, as the rest of these docs do. Every API they call is one the suite tree documents: [fixtures and scopes](../../guide/suite-tree.md#scopes), [`cleanup`](../../reference/api/suite-tree-api.md#the-world), and [env](../../guide/suite-tree.md#environment).

## Before you start

A [suite tree](../../guide/suite-tree.md) whose scenarios need something running beside them.

## Why a run-scoped fixture

A fixture declared with `scope: "run"` fits this job for three reasons.

- **It is lazy.** The factory runs on the first read in the run. A run whose features never read `app.services` starts nothing, and a feature that needs the services starts them once.
- **Its teardown belongs to the fixture.** The factory registers `cleanup.add(...)`, and the teardown runs when the run's scope ends. That is after every feature that read the fixture has finished, so a failed scenario does not leave containers behind.
- **A run is everything one command runs, and only the standalone runtime can do something once for it.** A run-scoped fixture is built once for the whole run there, on one process or [on several workers](./share-set-up-data.md). Vitest, Jest and Playwright run each test file apart from the others, so no process of theirs is the whole run, and a feature that a run-scoped fixture reaches does not load there ([AM2534](../../reference/technical/error-codes.md#am2534)). The [scopes on each host](../../reference/api/suite-tree-api.md#scopes-on-each-host) table lists each one. On those hosts, one start for every file is the host's own `globalSetup` job, and [section 7 below](#7-on-vitest-jest-and-playwright) shows it with the same fixture.

A `BeforeRun` hook can start services too, and [a later section](#a-beforerun-hook-instead) shows it. It starts them for every run, whether or not a feature reads them, and a failure in it fails every feature.

## 1. The run-scoped fixture

The root declares the two URLs in `env` and a fixture named `services`. The factory returns the URLs in one of two ways: from env, when the services already exist, or from a start it makes itself. The start registers its own teardown.

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, fromProject, httpClient } from "@autometa/autometa";
import { startWithCompose } from "./services/compose";

const cafeEnv = defineEnv({
  // Both set: the services already run (in CI, say), and the run starts nothing. Both unset: the run starts its own.
  // A secret, because a database URL usually carries a password. It is masked wherever Autometa prints it.
  CAFE_DB_URL: e.url().optional().secret(),
  CAFE_API_URL: e.url().optional(),
});

export const root = defineSuite({
  env: cafeEnv,
  fixtures({ fixture }) {
    return {
      // Built on the first read in the run. A run that never reads `app.services` starts nothing.
      services: fixture(
        async ({ env, cleanup }) => {
          const { CAFE_DB_URL: dbUrl, CAFE_API_URL: apiUrl } = env;

          // The already-running profile: the services exist, so there is nothing to start and nothing to stop.
          if (dbUrl !== undefined || apiUrl !== undefined) {
            if (dbUrl === undefined || apiUrl === undefined) {
              throw new Error("CAFE_DB_URL and CAFE_API_URL must both be set when the services already run: set both, or neither");
            }
            return { dbUrl, apiUrl };
          }

          // Otherwise start them, and register the teardown before the fixture returns, so it runs when the run ends.
          // `fromProject()` is the folder of `autometa.config.ts`, whatever folder the run was started from.
          const started = await startWithCompose(fromProject());
          cleanup.add("stop the cafe services", () => started.stop());
          return { dbUrl: started.dbUrl, apiUrl: started.apiUrl };
        },
        { scope: "run" }
      ),
      // The client the steps call the API with, built for each scenario from the run's URL. Calls made through it are in the
      // report and the failure output: the request, the response and the step that made them.
      api: httpClient(({ app }) => ({ baseUrl: app.services.apiUrl })),
    };
  },
});

export const { Given, When, Then } = root;
```

Three things in this snippet are worth knowing before you copy it:

- A `fixture` factory can be `async`. The step that reads `app.services` waits for it, and the read needs no `await`.
- If the factory throws, every later read in the run repeats the error ([AM2515](../../reference/technical/error-codes.md#am2515)). A missing service is reported once, not once per scenario.
- `env` is parsed before the factory runs, so `CAFE_DB_URL` is a `string | undefined` here, typed by `e.url()`.
- **A run fixture returns data.** It returns the two URLs, not a client, and keeps the handle that stops the services in its own closure, where `cleanup.add` uses it. The value is frozen, and the same value is read everywhere the run reads it. A client, a connection pool or anything else with methods goes in a `worker` fixture built from the URLs: `client: fixture(({ app }) => new CafeApi(app.services.apiUrl), { scope: "worker" })`. A run fixture that returns something that is not data fails with [AM2535](../../reference/technical/error-codes.md#am2535), which names the member, and [the reference](../../reference/api/suite-tree-api.md#a-run-fixtures-value-is-data) says what counts as data.

## 2. Poll the health check, with a timeout

A container that has started is not a service that answers. The helper below calls a check again and again until it passes, and gives up after a timeout with an error that says what was being waited for and why the last try failed. It has two checks, one for HTTP and one for a TCP port such as a database.

```ts title="src/services/wait-for.ts"
import { connect } from "node:net";

export interface WaitOptions {
  /** How long to keep trying before giving up. Default 30 seconds. */
  readonly timeoutMs?: number;
  /** The pause between two tries. Default 500 milliseconds. */
  readonly intervalMs?: number;
}

/**
 * Calls `check` until it returns `true`. A check that throws counts as "not yet". When the timeout comes first, the
 * error names the service and says why the last try failed.
 */
export const waitFor = async (
  name: string,
  check: () => Promise<boolean>,
  { timeoutMs = 30_000, intervalMs = 500 }: WaitOptions = {}
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  let lastProblem = "no try finished";
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
      lastProblem = "the check did not pass";
    } catch (error) {
      lastProblem = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`${name} was not ready within ${timeoutMs} ms (last try: ${lastProblem})`);
};

/**
 * A check that passes when `url` answers with a 2xx status. It uses plain `fetch` on purpose: it polls a service that is still
 * starting, before any scenario, and its tries are not part of a test, so they stay out of the report.
 */
export const httpReady = (url: string) => async (): Promise<boolean> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
  return response.ok;
};

/** A check that passes when something accepts a TCP connection at `host:port`: a database, a queue, any port. */
export const portReady = (host: string, port: number) => (): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.setTimeout(2_000, () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
```

`waitFor` does not start anything and does not stop anything. It only decides whether a service is ready, which keeps it usable with Compose, with testcontainers, or with a service the run did not start at all.

## 3. Start with Docker Compose, and stop in cleanup

The Compose version uses Node's own `child_process`, so it adds no dependency. It runs `docker compose up --detach --wait`, which returns once the services' own healthchecks pass, and then polls the API as well, because a service without a healthcheck would otherwise be treated as ready too early. The `stop` it returns runs `docker compose down --volumes`. If the start fails halfway, the function stops what it started before it throws, because the fixture never returns and so never registers a teardown.

```ts title="src/services/compose.ts"
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { httpReady, portReady, waitFor } from "./wait-for";

const execFileAsync = promisify(execFile);

/** What a started set of services exposes: the URLs a suite reads, and a way to stop them. */
export interface StartedServices {
  readonly dbUrl: string;
  readonly apiUrl: string;
  /** Stops the services and removes their containers and volumes. */
  readonly stop: () => Promise<void>;
}

/** The compose file in the project root. Its published ports are the ones below (see the file after this snippet). */
const COMPOSE_FILE = "docker-compose.cafe.yml";
const DB_URL = "postgres://cafe:cafe@localhost:5432/cafe";
const API_URL = "http://localhost:8080";

const compose = (root: string, ...args: string[]) =>
  execFileAsync("docker", ["compose", "-f", join(root, COMPOSE_FILE), ...args], { cwd: root });

/** `root` is the folder that holds the compose file: the project's folder. */
export const startWithCompose = async (root: string): Promise<StartedServices> => {
  const stop = async (): Promise<void> => {
    await compose(root, "down", "--volumes", "--remove-orphans");
  };

  try {
    // `--wait` returns once the services' healthchecks pass. The checks below cover what a healthcheck does not.
    await compose(root, "up", "--detach", "--wait");
    await waitFor("the cafe database", portReady("localhost", 5432), { timeoutMs: 60_000 });
    await waitFor("the cafe API", httpReady(`${API_URL}/health`), { timeoutMs: 60_000 });
  } catch (error) {
    // The containers may be half up, and the fixture registers no teardown for a start that threw: stop them here.
    await stop().catch(() => undefined);
    throw error;
  }

  return { dbUrl: DB_URL, apiUrl: API_URL, stop };
};
```

The helper takes the folder that holds the compose file, which is the project root: the folder of `autometa.config.ts`, not the folder the run was started from. Inside a run, `fromProject()` from `@autometa/autometa` is that folder: Autometa records it before it imports your step files, on every host, so the fixture in section 1 and the `BeforeRun` hook near the end pass it in and need no search of their own. Outside a run it throws [AM1111](../../reference/technical/error-codes.md#am1111), and a host's global setup (section 7) runs before the host has loaded the project, so it cannot count on it. That is why the helper takes the folder as an argument and the global setup passes its own.

The compose file sits next to `autometa.config.ts`. The image names are placeholders for your own services:

```yaml title="docker-compose.cafe.yml"
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_USER: cafe
      POSTGRES_PASSWORD: cafe
      POSTGRES_DB: cafe
    ports:
      - "5432:5432"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U cafe -d cafe"]
      interval: 2s
      retries: 15

  api:
    image: cafe-api:local        # your own image, or a build: section
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "8080:8080"
```

Two notes on the file. The ports are fixed, so a run fails if something on the machine already holds `5432` or `8080`; move them into env if that happens often. And `--volumes` on `down` removes the database volume, which is what a test database should have.

## 4. Or start with testcontainers

The same fixture can start its services with [testcontainers](https://node.testcontainers.org/) instead. The `stop` it returns stops everything the function started, and the function stops whatever it started before it throws. `PostgreSqlContainer` gives a database with its connection URL, and `GenericContainer` runs any image, such as a stand-in API, with a wait strategy. The database container is a module of its own, so install both:

```bash
pnpm add -D testcontainers @testcontainers/postgresql
```

```ts title="src/services/containers.ts"
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, Wait } from "testcontainers";
import type { StartedServices } from "./compose";

interface Stoppable {
  stop(): Promise<unknown>;
}

const isRejected = (result: PromiseSettledResult<unknown>): result is PromiseRejectedResult => result.status === "rejected";

/** Stops every container, even when one fails, then throws one error naming every failure so the run's cleanup reports it. */
const stopAll = async (containers: readonly Stoppable[]): Promise<void> => {
  const results = await Promise.allSettled(containers.map((container) => container.stop()));
  const failures = results.filter(isRejected).map((result) => result.reason as unknown);
  if (failures.length > 0) {
    throw new AggregateError(failures, `${failures.length} of ${containers.length} containers did not stop`);
  }
};

/** Starts a PostgreSQL container and a stand-in API beside it. If either fails, the one that started is stopped. */
export const startWithTestcontainers = async (): Promise<StartedServices> => {
  const started: Stoppable[] = [];
  try {
    const db = await new PostgreSqlContainer("postgres:16").start();
    started.push(db);

    const api = await new GenericContainer("cafe-stub:local")
      .withExposedPorts(8080)
      .withWaitStrategy(Wait.forHttp("/health", 8080))
      .start();
    started.push(api);

    return {
      dbUrl: db.getConnectionUri(),
      apiUrl: `http://${api.getHost()}:${api.getMappedPort(8080)}`,
      stop: () => stopAll(started),
    };
  } catch (error) {
    // The start failed: stop what did start, but report the start's error, not a teardown one.
    await stopAll(started).catch(() => undefined);
    throw error;
  }
};
```

To use it, change the one import in `src/suite.ts` from `./services/compose` to `./services/containers`. Nothing else changes, because both files return the same `StartedServices`. A teardown that fails is not hidden: `stopAll` still tries every container, then throws, so the fixture's `cleanup` reports it and the run does not look clean while a container is left running. Check the names against the testcontainers version you install; the wait strategy and the container classes have moved between major versions.

## 5. Read the URL in a step

A step calls the API through the `api` client fixture, which takes its base URL from `app.services`, whichever way that fixture got it. Use the client rather than `fetch` in steps: its calls are recorded, so a failure shows the request and the response under the step that made them, the report lists them, and [OpenAPI coverage](../http-and-apis/openapi-coverage.md) counts them.

```ts title="src/groups/api/services.steps.ts"
import { Then, When } from "../../suite";

When("I ask the cafe API for the {string} price", async (drink: string, { api, ensure }) => {
  // `api` is built from `app.services` before this step runs, so the services are started by now.
  await api.route("menu", drink).get();
  ensure.http.last({ method: "GET" }).toHaveStatus(200);
});

Then("the cafe API is still answering", async ({ api, ensure }) => {
  await api.route("health").get();
  ensure.http.last({ method: "GET" }).toHaveStatus(200);
});
```

```gherkin title="src/groups/api/services.feature"
Feature: The cafe API

  Scenario: The API prices a latte
    When I ask the cafe API for the "latte" price
    Then the cafe API is still answering
```

A helper in another file that reads `app.services` is a read the step's text does not show, so the fixture may not be ready when the helper runs. Pass the value in instead: `helper(app.services.apiUrl)`. The [suite tree guide](../../guide/suite-tree.md#how-a-step-finds-its-fixtures-and-where-that-goes-wrong) explains the rule.

## 6. Env, and the already-running profile

The fixture above reads two keys. Their values come from the layers the suite tree reads, in order: `.env`, `.env.<profile>`, `.env.local`, then the process environment. An empty value counts as not set. So the usual setup is:

- **On a laptop**, leave both keys unset. The run starts its own services with Compose.
- **In CI**, where the services already run, set both keys. The run uses them and starts nothing.

The API URL is not a secret, so it can live in a committed profile file. The database URL carries a password, so the CI job should supply it as a secret rather than a file:

```bash title=".env.ci"
# Read with `-e ci`. CAFE_DB_URL is not here: the CI job sets it from its secret store.
CAFE_API_URL=https://api.ci.cafe.example
```

The profile needs an entry in the config. `-e ci` reads `.env.ci` only when `environments.ci` exists, and without that entry the run stops at config load with [AM1005](../../reference/technical/error-codes.md#am1005), `AM1005 error: Unknown environment "ci". Defined environments: default.`:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/groups"],
      steps: ["src/suite.ts", "src/groups/**/*.steps.ts"],
    },
  },
  // An empty entry is enough: `-e ci` then reads `.env.ci`, and the `.env.ci.local` file if there is one.
  environments: {
    ci: {},
  },
});
```

With that entry in place, the CI job passes the database URL from its secret store and selects the profile:

```bash
# In CI: CAFE_API_URL comes from .env.ci, CAFE_DB_URL from the job, and no service starts.
CAFE_DB_URL="$CI_CAFE_DB_URL" pnpm exec autometa run --standalone -e ci

# Locally: no profile and nothing set, so the run starts its own services.
pnpm exec autometa run --standalone
```

Without `-e`, `.env.ci` is not read at all. A process-environment value works in either case, so a job that cannot use a file can set both keys directly with `CAFE_DB_URL=... CAFE_API_URL=... pnpm exec autometa run --standalone`. Either way the fixture's rule is the same: both URLs set means nothing starts, one set without the other is an error, and neither set means the run starts its own. The [CLI reference](../../reference/technical/cli.md#environments-profiles) has the profile rules.

## 7. On Vitest, Jest and Playwright

On these hosts no process is the whole run, so a `run`-scoped fixture is refused ([AM2534](../../reference/technical/error-codes.md#am2534)). Each host has a global setup of its own: a file that runs once before the test files and returns, or registers, the teardown that runs once after them. That is where the one start belongs. The fixture stays as it is, with one change of scope, and it reads the URLs the global setup has put in `process.env`, so no worker starts anything.

In the fixture from section 1, change `{ scope: "run" }` to `{ scope: "worker" }`. Nothing else in the fixture changes. A worker is the widest thing these hosts keep for a test's own state, so it is the scope that fits ([scopes on each host](../../reference/api/suite-tree-api.md#scopes-on-each-host)).

The host's global setup gets the start and the stop. Each example first checks the two keys: if either is set, the services already run (section 6) and the setup starts nothing and registers no teardown. Otherwise it calls `startWithCompose(root)` from section 3 with its own folder, sets both keys in `process.env`, and stops the services in the teardown.

A global setup also runs before the host has loaded the project, so what `fromProject()` would answer there depends on the host. The files below sit in the project root and name that folder themselves: `import.meta.dirname` in an ES module (Vitest and Playwright), `__dirname` in Jest's CommonJS.

A global setup reads only the process environment. It runs before Autometa reads `.env` or a profile such as `.env.ci`, so a key that comes from a file is not visible to it. That is why it starts nothing when *either* key is set and leaves the rest to the fixture: the fixture reads every layer, so it applies section 6's rule (both set, use them; one set without the other, an error) with the profile's value included.

Vitest runs the global setup from the `globalSetup` option. The file returns the teardown:

```ts title="vitest.global.ts"
import { startWithCompose } from "./src/services/compose";

export default async function setup() {
  // Already running (section 6): start nothing; the fixture checks the pair.
  if (process.env.CAFE_DB_URL || process.env.CAFE_API_URL) {
    return;
  }
  const services = await startWithCompose(import.meta.dirname);
  process.env.CAFE_DB_URL = services.dbUrl;
  process.env.CAFE_API_URL = services.apiUrl;

  return async () => {
    await services.stop();
  };
}
```

```ts title="vitest.config.ts"
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["src/**/*.feature"],
    globalSetup: ["./vitest.global.ts"],
  },
});
```

Jest runs the global setup and the teardown from two files, `globalSetup` and `globalTeardown`. Jest gives those two files one thing in common, `globalThis`, so the setup keeps the stop function there and the teardown calls it. Jest runs both files through the config's `transform`, so `.ts` works if the config already maps it for the steps:

```ts title="jest.global-setup.ts"
import { startWithCompose } from "./src/services/compose";

export default async function setup(): Promise<void> {
  // Already running (section 6): start nothing; the fixture checks the pair.
  if (process.env.CAFE_DB_URL || process.env.CAFE_API_URL) {
    return;
  }
  const services = await startWithCompose(__dirname);
  process.env.CAFE_DB_URL = services.dbUrl;
  process.env.CAFE_API_URL = services.apiUrl;
  (globalThis as Record<string, unknown>).cafeStop = services.stop;
}
```

```ts title="jest.global-teardown.ts"
export default async function teardown(): Promise<void> {
  // Unset when the setup started nothing.
  const stop = (globalThis as Record<string, unknown>).cafeStop as (() => Promise<void>) | undefined;
  await stop?.();
}
```

```js title="jest.config.cjs (the two lines that are new)"
module.exports = {
  // ...the testMatch and transform you already have
  globalSetup: "<rootDir>/jest.global-setup.ts",
  globalTeardown: "<rootDir>/jest.global-teardown.ts",
};
```

Playwright runs the global setup from the `globalSetup` option, and the file returns the teardown the same way Vitest does:

```ts title="playwright.global.ts"
import { startWithCompose } from "./src/services/compose";

export default async function setup() {
  // Already running (section 6): start nothing; the fixture checks the pair.
  if (process.env.CAFE_DB_URL || process.env.CAFE_API_URL) {
    return;
  }
  const services = await startWithCompose(import.meta.dirname);
  process.env.CAFE_DB_URL = services.dbUrl;
  process.env.CAFE_API_URL = services.apiUrl;

  return async () => {
    await services.stop();
  };
}
```

```ts title="playwright.config.ts (the line that is new)"
export default defineConfig({
  // ...your testDir, testMatch and workers
  globalSetup: "./playwright.global.ts",
});
```

With both keys set, by the setup or by CI, the fixture takes the already-running branch in every worker, so the setup is the only place a start happens, and when the services already run nothing starts at all. The `CAFE_DB_URL` and `CAFE_API_URL` the setup sets are the ones the run's env reads, so a step that reads `app.services` needs no change from section 5.

**What was measured.** Each host ran the examples above, with a stand-in for `startWithCompose` in place of Compose: a local HTTP server that answers the API calls, and a trace of each start and stop. The versions were Vitest 1.4.0, Jest 29.7.0 and Playwright 1.57.0. Each run had two feature files with four scenarios that read the services and pass, and one scenario that fails on purpose:

- The start ran once, in the global setup, on each host. The workers saw both keys set and started nothing.
- The stop ran once, after the failed scenario, on each host, so a failed scenario did not leave the services running.
- Of what the global setup set, only `process.env` reached the workers.
- On Vitest, with both keys already set to a running stand-in, the setup started and stopped nothing, and the steps used the URL it was given. With neither set, it started once and stopped once. A module variable and `globalThis` were `undefined` in a worker on all three hosts.

Playwright without a global setup also starts a `worker`-scoped fixture once per worker process, not once per spec file. Two spec files that ran in one worker started the services once. [The hosts table](../../reference/api/suite-tree-api.md#scopes-on-each-host) says when Playwright ends a worker and starts another, which builds its own.

## A BeforeRun hook instead

A `BeforeRun` hook starts the services once per run, before any feature, and `AfterRun` stops them. Like the run-scoped fixture, it is the standalone runtime's: on Vitest, Jest and Playwright a feature that reaches `BeforeRun` or `AfterRun` does not load ([AM2534](../../reference/technical/error-codes.md#am2534)). Use it when services must be up for every feature whether or not a step reads them. Weigh the trade-offs first: it always starts, a failure in it fails every feature, and steps read the URL through a module variable instead of `app`.

```ts title="src/suite-before-run.ts"
import { defineSuite, fromProject } from "@autometa/autometa";
import { startWithCompose, type StartedServices } from "./services/compose";

export const root = defineSuite({});
export const { Given, When, Then, BeforeRun, AfterRun } = root;

let running: StartedServices | undefined;

BeforeRun(async () => {
  running = await startWithCompose(fromProject());
});

AfterRun(async () => {
  await running?.stop();
  running = undefined;
});

export const cafeApiUrl = (): string => {
  if (running === undefined) throw new Error("the cafe services are not running: BeforeRun did not start them");
  return running.apiUrl;
};
```

With [`--workers`](./parallel-feature-files.md) both hooks run in the command's own process, and the steps run in others. A module variable such as `running` is not there for them: `cafeApiUrl()` throws in a worker. Set the URL in `process.env` in `BeforeRun`, which the workers start with, or use the fixture, which works the same with any number of workers.

The fixture version is the better default. It starts the services only when a feature needs them, and its teardown is registered with `cleanup` in the same place the start happens.

## Limits

- **Other readiness checks.** The helper covers HTTP and TCP. A service that needs a protocol-level handshake, such as a message broker's admin API, needs its own check passed to `waitFor`.
- **A start shared across workers by anything but the host's global setup.** [Section 7](#7-on-vitest-jest-and-playwright) uses that setup for the one start. A run-scoped fixture and `BeforeRun` are refused on these hosts ([AM2534](../../reference/technical/error-codes.md#am2534)), as [the hosts table](../../reference/api/suite-tree-api.md#scopes-on-each-host) shows, and no other start is shared between worker processes.
- **Credentials in a compose file.** The example writes a throwaway password into the file. For a real service, keep the password in env and mark it `.secret()`, as [the environment section](../../guide/suite-tree.md#secrets) explains.

## Related

- [Fixtures and scopes](../../guide/part-2/fixtures-and-scopes.md)
- [Run feature files in parallel](./parallel-feature-files.md)
