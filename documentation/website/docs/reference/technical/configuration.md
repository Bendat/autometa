---
title: "Configuration reference"
sidebar_label: "Configuration"
description: "Every key of autometa.config.ts, with its type, default and meaning."
slug: /reference/technical/configuration
---

# Configuration reference

`autometa.config.ts` is the single place where you describe feature roots, runner options, module selection, and environment overrides. The schema below matches what ships in v1 and mirrors the configuration used throughout `/examples`.

## Top-level shape

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner?: "jest" | "vitest" | "playwright" | "standalone", // omitted: the built-in runtime
    roots: {
      features: string[];
      steps: string[];
      support?: string[];
      // You can add custom root keys too (arrays of module paths/globs).
    },
    test?: {
      timeout?: number | `${number}${"ms" | "s" | "m" | "h"}` | [number, "ms" | "s" | "m" | "h"] | { value: number; unit?: "ms" | "s" | "m" | "h" };
      tagFilter?: string;
      exclude?: string;
      retries?: number;
      repeat?: number;
      workers?: number | "auto"; // standalone runtime only
      console?: "capture" | "inherit"; // standalone runtime only
    };
    // Optional monorepo helpers used by `autometa run -g/-m`
    modules?: {
      stepScoping?: "global" | "scoped";
      hoistedFeatures?: { scope?: "tag" | "directory"; strict?: boolean };
      relativeRoots?: { features?: string[]; steps?: string[]; support?: string[] };
      discover?: string;
      groups?: Record<string, { root: string; title?: string; modules?: (string | { name: string; title?: string; submodules?: [...] })[] }>;
      titles?: Record<string, string>;
      explicit?: string[];
    };
    // Advanced runtime/compiler knobs
    events?: string[];
    builder?: {
      format?: "cjs" | "esm";
      target?: string | string[];
      sourcemap?: boolean | "inline" | "external";
      tsconfig?: string;
      external?: string[];
      outDir?: string;
      hooks?: { before?: BuildHook[]; after?: BuildHook[] };
    };
    logging?: { http?: boolean; groupSteps?: boolean };
    reporting?: {
      terminal?: { logs?: "auto" | "all" | "failed" };
      redact?: string[]; // environment variable names, never values
      mask?: { headers?: string[]; query?: string[]; fields?: string[] }; // names the HTTP client masks
      report?: { accent?: "indigo" | "blue" | "cyan" | "ink" | "plum" | "magenta" | "orange"; panels?: string[] };
    };
    // OpenAPI specs to generate typed code from (`autometa generate openapi`)
    openapi?: {
      specs?: Record<string, { source: string; validate?: "error" | "warn" }>;
    };
    // What the suite tree needs of the environment variables
    env?: {
      requirements?: Record<string, string | { allOf: Requirement[] } | { anyOf: Requirement[] }>;
      onMissing?: "skip" | "fail";
    };
  },
  environments?: { /* override blocks */ },
  environment?: (selector) => void, // picks the environment when none is named
});
```

`default`, `environments` and `environment` are the only keys at the top: any other is unknown ([AM1004](./error-codes.md#am1004)). To give one host its own settings, write an environment for it (`environments: { playwright: { ... } }`) and select it with `-e playwright` or `AUTOMETA_ENVIRONMENT=playwright`. The `default` block is always required and acts as the fallback for every environment.

## Field reference

Each key, with its type, what it does and what it is when left out. The same text shows in an editor when you hover the key in `defineConfig(...)`.

### Definition keys

| Key | Description |
| --- | --- |
| `default` | **Required.** The settings every run starts from, and the fallback for every environment. Its keys are the ones below. Example: `default: { roots: { features: ["features"], steps: ["src/suite.ts"] }, test: { timeout: "30s" } }`. |
| `environments` | Environments (profiles) by name. Each block writes the same keys as `default`, and what it writes overrides the default's when that environment is selected; a key it leaves out keeps the default's. Lists add to the default's (`reporting.redact`, `reporting.mask`) or replace it, as each key says, and `modules` and `events` are replaced whole. Unset by default: only `default` exists. Example: `environments: { ci: { test: { retries: 2, timeout: "60s" } } }`. See [Environments (profiles)](./cli.md#environments-profiles). |
| `environment` | A function that is given the environment selector and adds detectors to it, `byLiteral(name)`, `byEnvironmentVariable(name)` and `byFactory(fn)`, tried in the order they are added, with `defaultTo(name)` for the fallback (see [Choosing an environment](#choosing-an-environment)). `-e` and `AUTOMETA_ENVIRONMENT` win over it. Unset by default: the environment is `default`. Example: `environment: (selector) => selector.byEnvironmentVariable("AUTOMETA_ENV")`. |
| `runner` | Optional. One of `"vitest"`, `"jest"`, `"playwright"` or `"standalone"`: the host `autometa run` starts, or `"standalone"` for the built-in runtime. Leave it out and `autometa run` uses the built-in runtime, as `--standalone` does. See [The runner key](#the-runner-key). |

### Choosing an environment

The `environment` function of `defineConfig` adds detectors to the selector it is given. They are tried in the order they
are added, and the first name that is not blank wins:

| Method | What it adds |
| --- | --- |
| `selector.byLiteral(name)` | Always gives `name`, so a detector added after it is never reached. |
| `selector.byEnvironmentVariable(variable)` | The value of that variable of `process.env`. |
| `selector.byFactory(fn)` | What your function returns; `undefined` passes to the next detector. |
| `selector.defaultTo(name)` | The fallback when no detector gives a name, in place of `"default"`. A blank name throws. |
| `selector.resolve()` | Runs the detectors and returns the name. `Config.resolve` calls it. |

### Resolving a config

`defineConfig` returns a `Config`. `config.resolve(options)` gives `{ environment, config }`, the settings of one run;
`config.current(options)` gives the settings alone, `config.forEnvironment(name)` those of one environment, and
`config.environment` the name of the one that applies. The CLI and the host adapters call these for you.

| Option | What it selects |
| --- | --- |
| `options.environment` | The environment. Unset by default: `AUTOMETA_ENVIRONMENT`, then `environment(selector)`, then `"default"`. |
| `options.modules` | The modules to run, as `-m` takes them. Unset by default: every module. |
| `options.groups` | The module groups to run, as `-g` takes them. Unset by default: every group. |
| `options.baseDir` | The folder that holds the config, which `modules.discover` is read from. Unset by default. |
| `options.tags` | A tag expression in place of `test.tagFilter`. Unset by default: `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`. |
| `options.noExclude` | Leaves `test.exclude` out. Unset by default: `AUTOMETA_NO_EXCLUDE` decides. |
| `options.env` | The variables those are read from. Defaults to `process.env`. |

### `roots` keys

| Key | Description |
| --- | --- |
| `roots` | **Required**, unless `modules.relativeRoots` gives `features` and `steps` and `roots` is left out. Where the feature files and the step modules are; every path is relative to the folder that holds the config. |
| `roots.features` | Glob(s) pointing at `.feature` files. Absolute or relative paths are supported. |
| `roots.steps` | Paths to the modules that make the [suite tree](../../guide/suite-tree.md): the root file (`src/suite.ts`), the node files (`src/groups/**/node.ts`) and any other step file. Accepts individual files, globs or directories. |
| `roots.support` | Optional support modules loaded before `roots.steps` (helpers, shared setup, etc.). Default: none. |
| `roots.<name>` | Any key besides `features`, `steps` and `support` is a root of your own: an array of module paths or globs loaded for their side effects. The standalone runtime loads `parameterTypes`, `support`, `hooks` and `app` in that order, then `steps` (see [Root load order](#root-load-order-cli)). `roots.parameterTypes`, for example, is a place for shared parameter-type modules. |

### `test` keys

| Key | Description |
| --- | --- |
| `test` | Which scenarios run, how long one may take, and whether a failed one is retried or repeated. Unset by default: every scenario runs once, with no timeout from the config. Example: `test: { timeout: "30s", tagFilter: "not @wip", retries: 1 }`. |
| `test.timeout` | Scenario timeout, unset by default (the config sets none): milliseconds, a duration string (`'500ms'`, `'30s'`, `'2m'`, `'1.5h'`), a `[value, unit]` tuple or a `{ value, unit }` object. A malformed string (`'30sec'`) fails config validation. Executors convert it to the host runner’s timeout format. Example: `test: { timeout: '30s' }`. |
| `test.timeout.value` | In the `{ value, unit }` form of `test.timeout`: the length of the timeout, in `unit`s. Required in that form. Example: `test: { timeout: { value: 30, unit: "s" } }`. |
| `test.timeout.unit` | In the `{ value, unit }` form of `test.timeout`: what `value` counts, `"ms"`, `"s"`, `"m"` or `"h"`. Defaults to `"ms"`. Example: `test: { timeout: { value: 2, unit: "m" } }`. |
| `test.tagFilter` | A tag expression (e.g., `@smoke and not @slow`, or `(@api or @ui) and not @wip`) that a scenario's tags must satisfy to run. Unset by default: every scenario runs. Replaced at runtime by `autometa run --tags`, then `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS` (see [CLI reference](./cli.md#tag-filtering)), and an environment may set its own. Checked when the config loads, by the parser a run filters with: an expression that does not parse is refused with the parser's message and its place in the config. Example: `test: { tagFilter: "@smoke and not @slow" }`. See [Choose and exclude scenarios with tags](../../how-to/running/tag-filters.md). |
| `test.exclude` | A tag expression for the scenarios a run never starts, whatever selects the rest: it is ANDed as `not (<exclude>)` with the selection that wins (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter`), or is `not (<exclude>)` alone when nothing selects. Unset by default: nothing is excluded. An environment may set its own, which replaces the default's. The run header (`[autometa] Excluding @wip (test.exclude)`) and `autometa list` name it, and `autometa run --no-exclude` or `AUTOMETA_NO_EXCLUDE=1` drops it for one run (see [Excluding scenarios](./cli.md#excluding-scenarios)). Checked when the config loads, like `test.tagFilter`. Example: `test: { exclude: "@wip or @quarantine" }`. See [Choose and exclude scenarios with tags](../../how-to/running/tag-filters.md). |
| `test.skipTag` | A tag expression for the scenarios a run reports as skipped without running them: the same expression language as `test.tagFilter`, matched against a scenario's tags, its feature's, rule's and Examples block's included. Defaults to `"@skip"`, so a scenario, rule or feature tagged `@skip` does not run on any host. It applies after the selection: `--tags @skip` selects those scenarios and they are still skipped. Set your own tag or expression to replace it, or `""` to turn the rule off, which runs them. An environment may set its own. Checked when the config loads, like `test.tagFilter`. Example: `test: { skipTag: "@skip or @broken" }`. See [Skip a scenario](../../how-to/running/tag-filters.md#skip-a-scenario). |
| `test.console` | What `autometa run --standalone` does with a step's `console.log`, `info`, `debug`, `warn` and `error`: `"capture"` (the default) turns each call into a log entry of the step or hook that made it, shown under that step when its scenario ends; `"inherit"` leaves the console alone, so a call writes at once (use it when a step hangs and its output is wanted now). `AUTOMETA_CONSOLE=inherit` does the same for one run and overrides this. Vitest, Jest and Playwright capture the console themselves and ignore it. See [Logging from a step](../../guide/authoring.md#logging-from-a-step). Example: `test: { console: 'inherit' }`. |
| `test.retries` | How many more times to run a scenario that fails: a whole number, `0` (no retries) by default. Each attempt gets a new world and its own `Before` and `After` hooks, and a scenario that passes on a retry is reported as **flaky**. Overridden at runtime by `AUTOMETA_RETRIES`, then by `autometa run --retries <n>`. **Needs `test.timeout`**, which bounds each attempt: without one the config is refused with [AM1022](./error-codes.md#am1022). See [A scenario that fails now and then](../../how-to/running/flaky-scenarios.md). Example: `test: { retries: 2, timeout: '30s' }`. |
| `test.repeat` | How many times to run each scenario in one run: a whole number, `1` (once) by default. Every repetition runs inside the host's one test, with a new world and its own `Before` and `After` hooks, and **every repetition must pass**: the scenario fails when one does not, after all of them ran, and the report says how many passed. Each example row of a `Scenario Outline` is repeated by itself. Retries apply inside each repetition. Overridden at runtime by `AUTOMETA_REPEAT`, then by `autometa run --repeat <n>`. **Needs `test.timeout` when above `1`**, which bounds each attempt: without one the config is refused with [AM1022](./error-codes.md#am1022). See [Run a scenario many times](../../how-to/running/repeat-runs.md). Example: `test: { repeat: 20, timeout: '30s' }`. |
| `test.workers` | How many worker processes `autometa run --standalone` runs feature files on: a whole number, `1` (the default) or more, or `"auto"`, which is half the processors, at least `1`. With `1` nothing is forked: the run is the CLI's own process. With more, whole feature files are handed to the workers one at a time in file order, the terminal report keeps the serial order, and `worker` scope, `BeforeAll` and `AfterAll` belong to each worker process. Overridden at runtime by `AUTOMETA_WORKERS`, then by `autometa run --workers <n\|auto>`. Vitest, Jest and Playwright ignore it: each has its own worker option. See [Workers](./cli.md#workers) and [How a run works](../../concepts/how-a-run-works.md#running-on-workers). Example: `test: { workers: 4 }`. |
| `test.serial` | The feature files that run last and alone when the run has workers: a list of paths or globs, relative to the project root (the folder of the config file), each naming a file or a folder (`features/billing` takes every feature file under it; `"."` or `"./"` is the whole project; `../shared/features` takes the files of a feature root outside the project). The same as writing a `@serial` tag in the file. The files run on one worker after all the others have finished, one after another in file order. With one worker it changes nothing. An entry that matches no feature file is warned about with [AM1027](./error-codes.md#am1027), and an entry that names no path (empty, blank, `"/"`) stops the run with [AM1029](./error-codes.md#am1029). See [Serial files](./cli.md#serial-files) and [Run feature files in parallel](../../how-to/running/parallel-feature-files.md). Example: `test: { workers: 4, serial: ["features/billing", "features/payments/refund.feature"] }`. |

### events keys

| Key | Description |
| --- | --- |
| `events` | Optional event listener modules to load for side effects, as paths relative to the folder that holds the config. Default: none; see [Events](./events.md). |

### `builder` keys

| Key | Description |
| --- | --- |
| `builder` | How the CLI bundles the project's step, support and event files (with esbuild) before the standalone runtime loads them. Unset by default: every `builder` key keeps its own default. Example: `builder: { format: "esm", sourcemap: "inline" }`. |
| `builder.format` | The module format of the bundle: `"cjs"` or `"esm"`. Defaults to `"cjs"`. Example: `builder: { format: "esm" }`. |
| `builder.target` | The esbuild target, a string or a list of strings. Defaults to `"node20"`. Example: `builder: { target: "node22" }`. |
| `builder.sourcemap` | `true`, `false`, `"inline"` or `"external"`. Defaults to `"inline"`, which is what lets a failure name the step's own file and line. Example: `builder: { sourcemap: "external" }`. |
| `builder.tsconfig` | The `tsconfig` file the bundler reads, relative to the folder that holds the config. Unset by default: esbuild looks for the nearest one. Example: `builder: { tsconfig: "tsconfig.autometa.json" }`. |
| `builder.external` | Module names left out of the bundle and imported at run time, in addition to the ones always left out: Node's own modules, `@autometa/*`, `@cucumber/*` and `p-limit`. Default: none. Example: `builder: { external: ["sharp"] }`. |
| `builder.outDir` | The folder the bundles are written to, relative to the folder that holds the config. Unset by default: they go in the cache folder's `modules` folder and are removed when the process exits. Under a folder of your own they are kept for you to read, and a later run removes one once its process is gone. Example: `builder: { outDir: ".autometa/bundle" }`. |
| `builder.hooks` | Functions run before and after the bundle is built. Default: none. Example: `builder: { hooks: { before: [() => console.log("bundling")] } }`. |
| `builder.hooks.before` | Functions run, in order, before the bundle is built; each is given the build's context (`cwd`, `cacheDir`, `outDir`, `entries`, `format`, and the settings above). Default: none. Example: `builder: { hooks: { before: [({ outDir }) => console.log(outDir)] } }`. |
| `builder.hooks.after` | Functions run, in order, after the bundle is built; each is given the same context. Default: none. Example: `builder: { hooks: { after: [({ outDir }) => console.log(outDir)] } }`. |

### `logging` keys

| Key | Description |
| --- | --- |
| `logging` | Console output Autometa adds on top of your own logs. Unset by default: both options are off. See [Logging](#logging). Example: `logging: { http: true, groupSteps: true }`. |
| `logging.http` | Enables structured HTTP logging from `@autometa/http`. Defaults to `false`. See [`logging.http`](#logginghttp). |
| `logging.groupSteps` | When `true`, each step's console output is wrapped in `console.group("<keyword> <text>")` so logs nest under the step that produced them. Defaults to `false`. See [`logging.groupSteps`](#logginggroupsteps). See [Events](./events.md#step-grouped-console-output). |

### `reporting` keys

| Key | Description |
| --- | --- |
| `reporting` | What is masked, what the terminal prints and how the report looks. Unset by default: the built-in masking applies and the report keeps its own look. Example: `reporting: { redact: ["CAFE_RELAY_ADDRESS"], report: { accent: "plum" } }`. |
| `reporting.ciGroups` | Whether `autometa run` on the built-in runtime folds each passed scenario's output into a CI log group: `"auto"` (the default), `"off"`, `"github"`, `"gitlab"` or `"azure"`. See [`reporting.ciGroups`](#reportingcigroups). |
| `reporting.terminal` | What the terminal prints as a standalone run goes. Defaults to `{ logs: "auto" }`. Example: `reporting: { terminal: { logs: "failed" } }`. |
| `reporting.terminal.logs` | Which scenarios of `autometa run --standalone` show their log entries (what a step wrote with `log(...)` or the console): `"auto"` (the default) shows every entry of a scenario that did not pass, and of one that passed only the entries from the console and the `warn` and `error` ones; `"all"` shows every entry of every scenario; `"failed"` only those of a scenario that did not pass. See [Terminal output](./terminal-output.md#log-entries). |
| `reporting.redact` | Names of environment variables whose values are masked from the start of every run. Names, not values: see [`reporting.redact`](#reportingredact). |
| `reporting.mask` | Header names, query parameters and JSON field paths that every HTTP client masks wherever it records an exchange: `{ headers, query, fields }`. Names, not values: see [`reporting.mask`](#reportingmask). |
| `reporting.report` | How [Autometa Report](./report.md) looks and what it adds: its `accent` and its `panels`. Unset by default: the report keeps its own accent and only its own tabs. `autometa-report` reads it under the profile that applies. Example: `reporting: { report: { accent: "orange", panels: ["report/owners.panel.ts"] } }`. |
| `reporting.report.accent` | The accent colour of [Autometa Report](./report.md): `indigo` (the default), `blue`, `cyan`, `ink`, `plum`, `magenta` or `orange`. See [`reporting.report.accent`](#reportingreportaccent). |
| `reporting.report.panels` | Modules that add tabs to [Autometa Report](./report.md#panels): paths relative to the config's folder. See [`reporting.report.panels`](#reportingreportpanels). |

The keys under `modules` are in [Module keys](#module-keys), `openapi` in [OpenAPI specs](#openapi-specs) and `env` in [Env](#env).

### The runner key

`runner` says what `autometa run` hands the project to. It is optional. A project that runs on the built-in runtime
writes no `runner` at all:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
  },
});
```

```text
$ pnpm exec autometa run
Feature: Orders
  ✓ Scenario: A customer orders a flat white (6 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 12 ms
```

`runner: "standalone"` says the same thing in the file, for a reader who wonders why the key is missing. A project
that runs on a host names it, and `autometa run` starts that host:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest", // or "jest" or "playwright"
    roots: { features: ["features"], steps: ["src/suite.ts"] },
  },
});
```

| `runner` | `autometa run` | `autometa run --standalone` |
| --- | --- | --- |
| left out | the built-in runtime | the built-in runtime |
| `"standalone"` | the built-in runtime | the built-in runtime |
| `"vitest"`, `"jest"`, `"playwright"` | starts that host | the built-in runtime |

The CLI does not guess a host from the other files in the project: a `vitest.config.ts` next to a config with no
`runner` does not start Vitest. A profile under `environments` can set `runner` too, so one project can run on
the built-in runtime by default and on a host in CI:

```ts title="autometa.config.ts"
export default defineConfig({
  default: { roots: { features: ["features"], steps: ["src/suite.ts"] } },
  environments: {
    ci: { runner: "vitest" },
  },
});
```

The Vitest plugin, the Jest transformer and the Playwright loader do not read `runner`: they run when their host
starts them, whatever the key says.

### reporting.ciGroups

In CI, the standalone runtime folds the lines of each scenario that passed into one collapsed log group and leaves a scenario that failed open.

| Value | What the run writes |
| --- | --- |
| `"auto"` | The default. The syntax of the CI the environment names: GitHub Actions (`GITHUB_ACTIONS=true`), GitLab CI (`GITLAB_CI=true`) or Azure Pipelines (`TF_BUILD=True`). With none of them, the plain report. |
| `"off"` | The plain report, wherever the run is. |
| `"github"` | `::group::` and `::endgroup::` around a passed scenario, and an `::error` annotation after a failed one. |
| `"gitlab"` | `section_start` and `section_end` markers with `collapsed=true` around a passed scenario. |
| `"azure"` | `##[group]` and `##[endgroup]` around a passed scenario. |

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    reporting: { ciGroups: "off" },
  },
});
```

[`--ci-groups`](./cli.md#options) wins over the key. The groups and annotations are described in [Terminal output](./terminal-output.md#ci-log-groups).

### reporting.redact

`reporting.redact` lists the **names** of environment variables whose values Autometa masks wherever it prints them: in an error, a log line, an attachment and the Messages stream. It is for a value whose name does not look like a secret. A variable named `SERVICE_TOKEN` or `DB_PASSWORD` is already masked by its name (see [Redaction](./messages.md#redaction)); a variable such as `CAFE_RELAY_ADDRESS` is not, so list it:

```ts
// autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts"] },
    reporting: {
      // Names of variables to mask. Each value is read when the run starts, from the run's env files and process environment.
      redact: ["CAFE_RELAY_ADDRESS", "CAFE_PARTNER_HOOK_URL"],
    },
  },
  environments: {
    ci: {
      // A profile adds names to the default's list; it never removes one.
      reporting: { redact: ["CAFE_CI_RUNNER_HOST"] },
    },
  },
});
```

With that config and `CAFE_RELAY_ADDRESS=relay-7f3a-in-the-city` in the environment, a step that fails with `could not dial relay-7f3a-in-the-city` prints `could not dial ‹CAFE_RELAY_ADDRESS›`.

What to know before you use it:

- **Names, not values.** Each entry must look like a variable name: letters, digits and underscores, not starting with a digit (`/^[A-Za-z_][A-Za-z0-9_]*$/`). The config is committed to git, so a literal value would be committed with it. An entry such as `"my secret value"` fails config validation, and the error says the entry is a name, not a value, without repeating what you wrote. Set the secret in the environment (or in an env file the run loads) and list only its name.
- **Where the value comes from.** A name is looked up in the same layers the run's `env` reads: `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` in the project folder, then the process environment, which wins over the files. So a value in a `.env` file is masked even though the process never had it, and `-e ci` reads `.env.ci`. The profile must exist under `environments` in the config, or config load refuses it.
- **Unset or empty names are ignored.** A name no layer sets, or sets to an empty string, is skipped with no warning. A variable that is only missing on one machine (a developer laptop without `CAFE_CI_RUNNER_HOST`) does not fail the run.
- **The 6-character floor.** A value shorter than six characters is not masked, because it would match ordinary text. The run names the variable in a startup warning ([AM2530](./error-codes.md#am2530)), which never shows the value. Use a longer value, or do not list the name.
- **Profiles add names.** An environment's `reporting.redact` is added to the default's list, duplicates removed. A profile cannot turn off masking for a name the default lists.
- **Workers see the same list.** Vitest, Jest and Playwright workers register the names from the config they run under, reading the same layers, so a failure inside a worker is masked too.

`reporting.redact` masks a value that is already in the environment when the run starts. What a step prints with `console.log` is masked where Autometa captures the console: on the standalone runtime (unless `test.console` is `inherit`) and on Playwright, not on Vitest or Jest. It does not mask a value you split or transform before you print it.

### reporting.mask

`reporting.mask` lists header names, query parameters and JSON field paths that every HTTP client masks wherever Autometa records an exchange: in a failed check, the `capture` attachment, the request and response an `HTTPError` holds, the ledger's redirect URLs, the Messages stream and the report. It masks by **what a value is called**, where [`reporting.redact`](#reportingredact) masks by what it is. Use it for a value no env declares, such as a session id the server hands out:

```ts
// autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts"] },
    reporting: {
      mask: {
        headers: ["x-session-id"],                     // any case
        query: ["api_token"],                          // the parameter's value, in every recorded URL
        fields: ["**.password", "data.card.number"],   // JSON paths in request and response bodies
      },
    },
  },
  environments: {
    ci: {
      // A profile adds names to the default's lists; it never removes one.
      reporting: { mask: { query: ["ci_token"] } },
    },
  },
});
```

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `reporting.mask.headers` | `string[]` | none | Header names, without regard to case. Request and response headers. |
| `reporting.mask.query` | `string[]` | none | Query parameter names, without regard to case. The value shows as `‹masked›` in the request URL, in a redirect hop's URL and `Location`, and in any message that shows a URL. |
| `reporting.mask.fields` | `string[]` | none | JSON paths from the root of a body: keys joined by `.`, `*` for one key, `**` for any number of keys (`**.password`). An array adds no level. |

The credential query parameters (the signed-URL ones such as `X-Goog-Signature`, `X-Amz-Signature` and `sig`, plus `Signature`, `Policy`, `upload_id` and `access_token`) and the credential headers (`authorization`, `cookie` and the rest) are masked without this key.

What to know before you use it:

- **Names, not values.** The config is committed to git. An entry is a name or a path; a value is masked by [`reporting.redact`](#reportingredact), the env's `.secret()` or `registerSecrets`.
- **It is the widest scope.** Every HTTP client masks these names, and a client, a rule with `where` or one request can `reveal` a name it needs to see (see [masking by name](../api/http-client.md#masking-by-name)). The config takes no `reveal` and no `where`: writing one is [`AM4115`](./error-codes.md#am4115). An entry that is not a name, or a path with an empty segment, is `AM4115` too.
- **Profiles add names.** An environment's `reporting.mask` is added to the default's, by list, duplicates removed. A profile cannot turn off masking for a name the default lists.
- **Workers see the same names.** The standalone runtime, and the Vitest, Jest and Playwright workers, register the names from the config they run under.
- **The test still receives the real response.** Only what is written down is masked.

### reporting.report.accent

`reporting.report.accent` is the accent colour of the [Autometa Report](./report.md), chosen when the report is built. It is one of `indigo` (the default), `blue`, `cyan`, `ink`, `plum`, `magenta` and `orange`:

```ts
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts"] },
    reporting: { report: { accent: "orange" } },
  },
  environments: {
    // An environment overrides it; one that says nothing keeps the default's.
    ci: { reporting: { report: { accent: "plum" } } },
  },
});
```

It is an enum, validated when the config loads, like `runner`. A name that is not one of the seven fails with the config's usual error, which lists them:

```text
ZodError: [
  {
    "received": "teal",
    "code": "invalid_enum_value",
    "options": ["indigo", "blue", "cyan", "ink", "plum", "magenta", "orange"],
    "path": ["reporting", "report", "accent"],
    "message": "Invalid enum value. Expected 'indigo' | 'blue' | 'cyan' | 'ink' | 'plum' | 'magenta' | 'orange', received 'teal'"
  }
]
```

`autometa-report` reads it from the config it finds from the working folder upwards (or `-c`), under the environment you give with `-e`; `--accent` on that command wins over the config. See [The accent](./report.md#the-accent).

### reporting.report.panels

`reporting.report.panels` lists modules that add tabs to the [Autometa Report](./report.md#panels): a tab for who owns what, for your own failure triage, for a view of your own tags. Each entry is a path, relative to the config's folder (not the working folder). `autometa-report` bundles the modules into the report file when it builds it, so the report is still one file:

```ts
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/root.steps.ts"] },
    reporting: { report: { panels: ["report/owners.panel.ts"] } },
  },
  environments: {
    // An environment that lists panels names the whole set, as it does for `accent`.
    nightly: { reporting: { report: { panels: ["report/owners.panel.ts", "report/trends.panel.ts"] } } },
  },
});
```

A module is `.js`, `.mjs`, `.ts`, `.tsx` or `.jsx`, and its default export is the module object: `{ apiVersion: 1, register(api) { ... } }`. `apiVersion` is the version of the panel API the module was written for (the report offers `1`), and `register` is called once with the API and calls `api.registerPanel({ id, level, title, render })` for each tab it adds. `level` is `"run"` (a tab of the report's header), `"node"`, `"feature"` or `"scenario"`, and `render(context)` returns what the tab shows, drawn with `api.h`. The smallest panel is one tab:

```js title="report/owners.panel.js"
export default {
  apiVersion: 1,
  register(api) {
    api.registerPanel({
      id: "owners",
      level: "run",
      title: "Owners",
      render: (context) => api.h("p", null, `${context.scenarios.length} scenarios`),
    });
  },
};
```

A TypeScript panel types the object as `PanelModule`, from `@autometa/report`. See [the panel API](./report.md#the-panel-api) for the rest of what `register` can add: `when` and `badge`, `order`, the context each function is given, and `api.hooks`. A module that cannot be built is [AM3410](./error-codes.md#am3410), and one the report cannot run is [AM3411](./error-codes.md#am3411).

## Root load order (CLI)

In the standalone runtime, the CLI loads root modules in this order:

- `roots.parameterTypes`
- `roots.support`
- `roots.hooks`
- `roots.app`
- `roots.steps`

This is useful when you want to split “registration” modules (hooks, globals, polyfills) from your step bundle.

If you don't need the extra separation, keep everything in `roots.steps`.

## Where the config lives, and the project root

Autometa finds the config with `-c/--config`, then `AUTOMETA_CONFIG`, then an upward search from the folder you run in for `autometa.config.{ts,mts,cts,js,mjs,cjs}` or `autometa.<name>.config.*`. The folder that holds the file is the **project root**: every relative path in the config (`roots.*`, `events`, `modules.groups.<name>.root`, and their globs) resolves against it, wherever the command runs from.

```text
/repo
├── autometa.config.ts     roots: { features: ["features"], steps: ["steps"] }
├── features/              <- used by `autometa run` from /repo, /repo/app and /repo/app/src
├── steps/
└── app/src/
```

The search order, `-c` with each runner and the temporary `AM1006` warning are described in the [CLI reference](./cli.md#config-discovery-and-the-project-root).

## Unknown keys

The schema ignores keys it does not know, so a typo in an option name used to have no effect. `autometa run` now checks the object you pass to `defineConfig`:

| Key | Result |
| --- | --- |
| Close to a known key (`reportting`, `stepScopping`, `loging`) | `AM1004` error with a "did you mean" hint, exit code 2 |
| No close match (`experimental`) | `AM1004` warning; the key is ignored and the run goes on |
| Either of the above under `--strict` | `AM1004` error, exit code 2 |

```text
AM1004 error: Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?
AM1004 warning: Unknown config key "default.experimental" is ignored.
```

Keys under `roots` are open-ended and never reported. The keys the check accepts at each level are the ones in the [field reference](#field-reference). The check runs in the CLI; the Vitest, Jest and Playwright integrations do not report unknown keys. See [Unknown config keys](./cli.md#unknown-config-keys-am1004) for more output samples.

## OpenAPI specs

`openapi.specs` lists the OpenAPI specs a project works with, by name. [`autometa generate openapi`](./cli.md#autometa-generate-openapi) reads it and writes typed code for each spec into `src/generated/openapi/<name>/`. The [guide](../../how-to/http-and-apis/openapi.md) walks through it.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    openapi: {
      specs: {
        "back-office": { source: "specs/back-office.yaml" },
        "vendor-api": { source: "specs/vendor-api.json", validate: "warn" },
      },
    },
  },
  environments: {
    staging: {
      openapi: { specs: { "back-office": { source: "specs/back-office.staging.yaml" } } },
    },
  },
});
```

| Key | Meaning |
| --- | --- |
| `openapi` | The OpenAPI specs of the project. Unset by default. |
| `openapi.specs` | The specs, by name. Unset by default. A name may use letters, digits, `.`, `_` and `-`, and starts with a letter or digit. Anything else fails config validation. |
| `openapi.specs.<name>` | The name of the spec. It is the folder the code goes into and the start of the names in it (`backOfficeSpec`). |
| `openapi.specs.<name>.source` | **Required.** The spec file, YAML or JSON, relative to the folder the config is in. It may be outside the project (`../public-api/openapi.yaml`). A local `$ref` to other files is followed. A URL is not supported yet. |
| `openapi.specs.<name>.validate` | `"error"` (the default) stops at a spec that breaks the OpenAPI schema. `"warn"` reports the same findings as warnings and goes on, for a spec your team does not own. A file that cannot be read or parsed, or a version Autometa does not read, still stops. |

**Environments merge by spec name.** A profile can change one spec's `source` or `validate` and leave everything else as it is. `staging` above points `back-office` at another file; `vendor-api` is untouched, and so is any `validate` the default set for `back-office`. A profile that adds a spec the default does not have must give its `source`, or resolving the config fails with [AM4416](./error-codes.md#am4416) (`openapi.specs.<name> has no "source"`, with the config file named). Spec names that differ only by case are refused ([AM4417](./error-codes.md#am4417)).

A misspelt key (`openapi.specs.cafe.sourc`) is reported like any [unknown key](#unknown-keys).

## Env

`env` holds what a suite tree needs to know about the environment variables of a profile, and nothing of their values:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    env: {
      requirements: {
        payments: { allOf: ["CAFE_TOKEN", "CAFE_URL"] },
        gateway: { anyOf: ["STRIPE_KEY", "ADYEN_KEY"] },
        loyalty: "CAFE_LOYALTY_KEY",
      },
    },
  },
  environments: {
    ci: { env: { onMissing: "fail" } },
  },
});
```

| Key | Meaning |
| --- | --- |
| `env` | Unset by default: no requirement is declared. |
| `env.requirements` | Named requirement sets, which a node names with `requires: "<name>"`. Unset by default. |
| `env.requirements.<name>` | A requirement: an env key (`"CAFE_LOYALTY_KEY"`), or `allOf` or `anyOf` of requirements. |
| `env.requirements.<name>.allOf` | Met when every requirement in the list is met. At least one entry. |
| `env.requirements.<name>.anyOf` | Met when at least one requirement in the list is met. At least one entry. |
| `env.onMissing` | `"skip"` (the default) shows a scenario whose node's requirement is not met as skipped, with the reason. `"fail"` fails it, for CI profiles. |

A profile's `requirements` are merged by name into the default's, and its `onMissing` replaces it. A node refers to a set by name (`requires: "payments"`) in a [suite tree](../../guide/suite-tree.md#environment); a name that is not here is [AM2523](./error-codes.md#am2523). A set that lists a key the node's env does not declare is the warning [AM2526](./error-codes.md#am2526).

## Perf

`perf` declares a load: the same suite run as a load test by `autometa perf`. Only an environment has one, so a load is
an environment you name with `-e`, and an environment without `perf` cannot load. `default` refuses it, because every
environment inherits `default`. [Run your suite as a load test](../../how-to/running/run-a-load-test.md) walks through
one.

```ts title="autometa.config.ts"
export default defineConfig({
  default: { roots: { features: ["features"], steps: ["src/suite.ts"] } },
  environments: {
    load: {
      perf: {
        targets: ["http://127.0.0.1:4000"],
        model: { kind: "open", stages: [{ duration: "1m", target: 20 }, { duration: "4m", target: 20 }], maxVus: 40 },
        warmUp: "15s",
        thresholds: {
          run: { errorRate: "< 1%", dropped: "= 0" },
          steps: { "I place an order for {string}": { p95: "< 300ms" } },
          operations: { createOrder: { p99: { below: "1s", stopOnFail: true } } },
        },
      },
    },
  },
});
```

| Key | Meaning |
| --- | --- |
| `perf` | Unset by default: the environment cannot load. Only in an environment. |
| `perf.targets` | **Required.** The origins the load may send to, as `scheme://host[:port]`, with no path; a leading `*.` on the host matches any subdomain, and goes on a host name, never an IP address. A port is 65535 or less. A request to any other origin is refused before it is sent and stops the run. There is no default, and loopback is not implied. The check covers requests through `fetch` and Autometa's HTTP clients, not an undici call given a dispatcher of its own, nor a `Client` or `Pool` set as the global dispatcher, nor what a hook or step sends through a global dispatcher it has just set itself. During a load the global dispatcher passes on `dispatch`, `close` and `destroy` only (no `MockAgent` helpers: set mocks up outside `autometa perf`), and a `Request`'s own dispatcher is not used. See [Run your suite as a load test](../../how-to/running/run-a-load-test.md). |
| `perf.model` | The load's shape. Give `model` or `groups`, one of the two. Unset by default. |
| `perf.model.kind` | **Required.** `"closed"`: virtual users, each starting its next iteration when the last ends. `"open"`: iterations arrive at a rate a second, whatever the target's speed. |
| `perf.model.vus` | Closed: how many virtual users run at once, each starting its next iteration when the last ends. |
| `perf.model.iterations` | Closed: iterations per virtual user. One of `iterations` and `duration`. |
| `perf.model.duration` | Closed: how long the users keep starting iterations. Open: how long arrivals come at `rate`. A [duration](#durations-under-perf). |
| `perf.model.pacing` | Closed: one iteration every so long per user. An iteration that starts late counts its latency from when it was due. A [duration](#durations-under-perf). Unset by default. |
| `perf.model.rate` | Open: arrivals a second, for `duration`. Give `rate` and `duration`, or `stages`. |
| `perf.model.stages` | Open: a ramp of stages, each ending at its `target` rate, linear from the stage before (from 0 for the first). |
| `perf.model.stages[].duration` | **Required.** How long the stage lasts, a [duration](#durations-under-perf). |
| `perf.model.stages[].target` | **Required.** The arrival rate a second the stage ends at. |
| `perf.model.maxVus` | Open, **required**: the most users at once. An arrival with none free waits; once as many wait as there are users, the next is dropped and counted. |
| `perf.groups` | Several loads at once, instead of `model`, by name: each group runs the scenarios its expression selects with a model of its own; see [Give groups of scenarios a model each](../../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each). Unset by default. |
| `perf.groups.<name>.select` | **Required.** A tag expression over the scenarios the load runs. Each of them must be selected by exactly one group ([AM3610](./error-codes.md#am3610)). |
| `perf.groups.<name>.model` | **Required.** The group's shape, with the same keys as `perf.model`: `perf.groups.<name>.model.kind`, `perf.groups.<name>.model.vus`, `perf.groups.<name>.model.iterations`, `perf.groups.<name>.model.duration`, `perf.groups.<name>.model.pacing`, `perf.groups.<name>.model.rate`, `perf.groups.<name>.model.stages`, `perf.groups.<name>.model.stages[].duration`, `perf.groups.<name>.model.stages[].target` and `perf.groups.<name>.model.maxVus`. |
| `perf.groups.<name>.startAt` | When the group starts, from the start of the load. A [duration](#durations-under-perf). Default `0`. |
| `perf.groups.<name>.warmUp` | How long the group runs its model unmeasured, from its start. Default: `perf.warmUp`. |
| `perf.warmUp` | How long the load runs unmeasured after the smoke iterations; with `groups`, each group's `warmUp` when it sets none. Default `0`. |
| `perf.grace` | How long a load waits for the iterations still running when it is stopped, fails or reaches the end of its schedule, and then for its tear-down; see [When a load ends with iterations still running](../../how-to/running/run-a-load-test.md#when-a-load-ends-with-iterations-still-running). A [duration](#durations-under-perf); `0` waits for none. Default `"30s"`. |
| `perf.workers` | How many processes carry the load, each with its share of the model; see [Carry more users with workers](../../how-to/running/scale-a-load-test.md#carry-more-users-with-workers). A whole number, no more than the load's virtual users. `--workers` overrides it. Default `1`. |
| `perf.transport` | What a client created without a transport sends with during the load: `"undici"`, the [undici transport](../api/http-client.md#transports), about half the CPU a request, or `"fetch"`, as functional runs send. A client given its own transport keeps it, and the load's header names the transport. Default `"undici"`. |
| `perf.assertionRecords` | Which iterations record their assertions, so that an [example](./report.md#read-an-example-iteration) can list what each step asserted: `"smoke"`, the untimed iteration of each scenario alone, or `"all"`, every iteration, for debugging. Recording costs CPU an iteration, latencies include it, and the load's header, the summary and the report's Run details say so. `--record-assertions` sets `"all"` for one run. Default `"smoke"`. |
| `perf.limits` | Ceilings on what the load may ask for; asking for more is a usage error until the ceiling is raised here, so a typo cannot become a flood. |
| `perf.limits.vus` | The most virtual users. Default 100. |
| `perf.limits.rate` | The highest arrival rate a second. Default 200. |
| `perf.limits.duration` | The longest load, warm-up included. Default `"15m"`. A load whose length is known to be longer does not start; a closed model that only counts `iterations` is stopped when it gets there. |
| `perf.periods` | Named windows on the load's clock, whose figures are kept and judged by themselves and compared in the report; see [Compare periods](../../how-to/running/scale-a-load-test.md#compare-periods). Periods may leave gaps and may not overlap ([AM3611](./error-codes.md#am3611)). Unset by default: the load has none, and none is derived. |
| `perf.periods.<name>.from` | **Required.** When the period opens, from the start of the load, after the untimed smoke run: a [duration](#durations-under-perf) in whole seconds (`"0s"`, `"90s"`, `"1m30s"`). An iteration belongs to the period the time it was due falls in. |
| `perf.periods.<name>.to` | **Required.** When the period closes, later than `from` and no later than the load's planned end when it has one. An iteration due at `to` is not in the period. |
| `perf.periods.<name>.baseline` | `true` for the period the report compares the others with; one period at most. Unset by default: nothing is compared. |
| `perf.thresholds` | What the load must meet, grouped by what it bounds, then by metric. A failed threshold fails the run. With none declared, `run.errorRate < 1%` applies. Unset by default. |
| `perf.thresholds.run` | Bounds on the whole run, by metric: `perf.thresholds.run.<metric>`. Unset by default. |
| `perf.thresholds.scenarios` | Bounds on scenarios, by name, then by metric. Unset by default. |
| `perf.thresholds.steps` | Bounds on steps, by their definition's expression, then by metric. Unset by default. |
| `perf.thresholds.operations` | Bounds on HTTP operations, by key, then by metric. Unset by default. |
| `perf.thresholds.run.<metric>` | A bound on the whole run. |
| `perf.thresholds.scenarios.<scenario>.<metric>` | A bound on a scenario, by its name as the summary shows it: `"Ordering › Order a drink"`. |
| `perf.thresholds.steps.<expression>.<metric>` | A bound on a step, by its definition's expression (`"I place an order for {string}"`), so it holds wherever the step is used, whatever its arguments. |
| `perf.thresholds.operations.<operation>.<metric>` | A bound on an HTTP operation, by its key: the `operationId`, else `METHOD template`, else the step and the method. |
| `perf.thresholds.periods` | Bounds on one period of `perf.periods`, by its name, judged on that period's figures only. A period that is not declared is refused ([AM3606](./error-codes.md#am3606)). Unset by default. |
| `perf.thresholds.periods.<name>.run` | As `perf.thresholds.run`, on the period's figures: `perf.thresholds.periods.<name>.run.<metric>`. |
| `perf.thresholds.periods.<name>.scenarios` | As `perf.thresholds.scenarios`: `perf.thresholds.periods.<name>.scenarios.<scenario>.<metric>`. |
| `perf.thresholds.periods.<name>.steps` | As `perf.thresholds.steps`: `perf.thresholds.periods.<name>.steps.<expression>.<metric>`. |
| `perf.thresholds.periods.<name>.operations` | As `perf.thresholds.operations`: `perf.thresholds.periods.<name>.operations.<operation>.<metric>`. |

### Durations under `perf`

Every duration under `perf` is written the same way: `warmUp`, `grace`, a model's `duration` and `pacing`, a stage's `duration`,
a group's `startAt` and `warmUp`, `limits.duration`, a period's `from` and `to`, `stopOnFail`'s `delay` and `hold`, the
figure of a time bound, and `--duration` on the command line.

| Written as | Means | Examples |
| --- | --- | --- |
| A number | Milliseconds. | `1500` |
| One number and its unit, `ms`, `s`, `m` or `h` | A whole or a decimal number of that unit. | `"500ms"`, `"30s"`, `"1.5h"` |
| Hours, minutes and seconds together | Whole numbers, largest first: `h`, then `m`, then `s`, at least two of them. | `"1m30s"`, `"1h15m"`, `"1h2m3s"` |

A string needs its unit (`"500"` is refused; write `500` or `"500ms"`), except in a time bound, which is always a
string: `"< 300"` is 300 ms. `ms` does not combine with other units. A number for a length (`duration`, `pacing`,
`warmUp`) is above 0, and so are `stopOnFail`'s `delay` and `hold`; a moment on the load's clock (`startAt`, `from`,
`to`) may be 0, and so may `grace`. Anything else is refused with [AM1007](./error-codes.md#am1007).

The metrics are `p50`, `p90`, `p95`, `p99`, `p99.9`, `max` and `mean` (latency), and `errorRate` and `errors`; a
scenario and the run have `rate` too (iterations a second), and the run has `dropped` (arrivals no virtual user was free
for, and a paced closed model's slots left unrun when its `duration` ended). A metric a target does not have is refused, with the ones it has.

Each metric takes its own unit, and a figure in another is refused: a latency in `ms`, `s`, `m` or `h` (a bare number is
milliseconds, and any [duration](#durations-under-perf) form is read: `"< 1m30s"`), `errorRate` with `%`, and `errors`, `dropped` and `rate` as plain numbers. An operation's error rate counts
the calls that ended without a 1xx to 3xx status. A failed threshold makes `autometa perf` exit with `8`; a scenario or a
step that the load does not have is refused before it starts ([AM3606](./error-codes.md#am3606)), and a bound on an
operation that no call reached fails.

A bound is a comparison and a figure, `"< 300ms"`, `"< 1%"`, `">= 20"`, `"= 0"`, or an object that stops the load once it
is crossed:

| Key | Meaning |
| --- | --- |
| `perf.thresholds.run.<metric>.below` | **Required** in this form. The figure the metric must stay below: `"1s"`, `"5%"`. The same key is written under every target: `perf.thresholds.scenarios.<scenario>.<metric>.below`, `perf.thresholds.steps.<expression>.<metric>.below`, `perf.thresholds.operations.<operation>.<metric>.below`. |
| `perf.thresholds.run.<metric>.stopOnFail` | Stop the load when the bound keeps failing. It is checked once a second on the figures so far, the ones the verdict at the end uses, once `delay` has passed, and it stops the load (exit code 8) only when the bound has failed on every check for `hold`: one slow second does not stop it, and a check it passes starts the count again. `true` takes a 30s delay and a 10s hold; `{ delay, hold }` sets them. Default `false`. Also `perf.thresholds.scenarios.<scenario>.<metric>.stopOnFail`, `perf.thresholds.steps.<expression>.<metric>.stopOnFail`, `perf.thresholds.operations.<operation>.<metric>.stopOnFail`. |
| `perf.thresholds.run.<metric>.stopOnFail.delay` | How long into the load before the bound is checked: a [duration](#durations-under-perf), such as `"30s"` or `"1m30s"`. Default `"30s"`. Also under every target: `perf.thresholds.scenarios.<scenario>.<metric>.stopOnFail.delay`, `perf.thresholds.steps.<expression>.<metric>.stopOnFail.delay`, `perf.thresholds.operations.<operation>.<metric>.stopOnFail.delay`. |
| `perf.thresholds.run.<metric>.stopOnFail.hold` | How long the bound must fail on every check before the load stops, in the same units. Default `"10s"`. Also `perf.thresholds.scenarios.<scenario>.<metric>.stopOnFail.hold`, `perf.thresholds.steps.<expression>.<metric>.stopOnFail.hold`, `perf.thresholds.operations.<operation>.<metric>.stopOnFail.hold`. |

A bound in a period takes the same forms, under its period: `perf.thresholds.periods.<name>.run.<metric>.below`,
`perf.thresholds.periods.<name>.run.<metric>.stopOnFail`, `perf.thresholds.periods.<name>.run.<metric>.stopOnFail.delay`
and `perf.thresholds.periods.<name>.run.<metric>.stopOnFail.hold`, and likewise
`perf.thresholds.periods.<name>.scenarios.<scenario>.<metric>.below`,
`perf.thresholds.periods.<name>.scenarios.<scenario>.<metric>.stopOnFail`,
`perf.thresholds.periods.<name>.scenarios.<scenario>.<metric>.stopOnFail.delay`,
`perf.thresholds.periods.<name>.scenarios.<scenario>.<metric>.stopOnFail.hold`,
`perf.thresholds.periods.<name>.steps.<expression>.<metric>.below`,
`perf.thresholds.periods.<name>.steps.<expression>.<metric>.stopOnFail`,
`perf.thresholds.periods.<name>.steps.<expression>.<metric>.stopOnFail.delay`,
`perf.thresholds.periods.<name>.steps.<expression>.<metric>.stopOnFail.hold`,
`perf.thresholds.periods.<name>.operations.<operation>.<metric>.below`,
`perf.thresholds.periods.<name>.operations.<operation>.<metric>.stopOnFail`,
`perf.thresholds.periods.<name>.operations.<operation>.<metric>.stopOnFail.delay` and
`perf.thresholds.periods.<name>.operations.<operation>.<metric>.stopOnFail.hold`. A period's `stopOnFail` is checked only
while its period is open, and its `delay` is counted from the period's start.

## Multiple runner targets

A project usually has one config file, and the [cafe example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe) runs it on all four hosts. A file per runner keeps root paths and hook wiring specific to the host runner. If you want to drive the same features through multiple runners inside one project, create separate config files (e.g., `autometa.jest.config.ts`, `autometa.playwright.config.ts`) and point each runner or CLI invocation at the file you need: `autometa run -c autometa.jest.config.ts`, or `AUTOMETA_CONFIG=autometa.jest.config.ts pnpm jest`. Relative paths inside each file resolve against that file's folder.

## Logging

`logging` controls console output that Autometa adds on top of your own logs. Both options are off by default and,
like every other key, can be set in `default` or overridden per environment.

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["./features"], steps: ["./src/steps"] },
    logging: {
      groupSteps: true, // nest each step's console output under the step
      http: true, // log requests and responses made with @autometa/http
    },
  },
});
```

### `logging.groupSteps`

When `true`, every step handler runs inside `console.group("<Keyword> <text>")`, so whatever the step logs is
indented under the step that produced it. Given a step that logs `opening a basket for Ada`:

```text
# logging.groupSteps: true
Given a basket for "Ada"
  opening a basket for Ada
When I add 2 "flat white" at £3.50
  adding 2 x flat white
Then the basket total is £7.00

# default (off)
opening a basket for Ada
adding 2 x flat white
```

The standalone runtime captures the console by default (`test.console`), so a step's output is already under its step in the terminal, and it ignores this setting then. The group is closed when the step finishes, including when it fails. Hooks run outside the group, skipped steps print
nothing, and the events delivered to listeners are unchanged. It applies to every runner, because grouping happens in
the executor around the step handler. See [Events: step-grouped console output](./events.md#step-grouped-console-output)
for a fuller example.

To turn it on only while debugging, put it in an environment:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["./features"], steps: ["./src/steps"] },
  },
  environments: {
    grouped: { logging: { groupSteps: true } },
  },
  environment: (env) => env.byEnvironmentVariable("AUTOMETA_ENV"),
});
```

```bash
AUTOMETA_ENV=grouped pnpm vitest run
```

You can also select the environment without a `selector` callback: `AUTOMETA_ENVIRONMENT=grouped pnpm vitest run`, or
`autometa run -e grouped`, which sets that variable for the Vitest, Jest or Playwright process it starts. An explicit
`environment` passed to `config.resolve({ environment })` wins over `AUTOMETA_ENVIRONMENT`, which wins over the
`environment(selector)` callback, which wins over `default`. See [Environments (profiles)](./cli.md#environments-profiles)
for examples with each runner.

### `logging.http`

When `true`, a logging plugin is registered on the shared `@autometa/http` client and prints one line per request,
response and error, for example `[HTTP 2026-12-04T10:00:00.000Z] → GET https://api.example.com/orders/42` and
`[HTTP 2026-12-04T10:00:00.120Z] ← 200 https://api.example.com/orders/42`. This plugin is registered by `autometa run`.
When you run features through the Vitest plugin or the Jest transformer directly, register the logging plugin yourself
(see [HTTP logs + Autometa events](../api/http-client.md#http-logs--autometa-events)).

## Modules (monorepos)

Use `modules` when you want:

- A registry of **groups** (often “apps” in an Nx/Nest monorepo).
- A list of **modules** within each group (often use-cases or bounded contexts).
- CLI selection via `autometa run -g <group> -m <module>`.
- Optional step visibility scoping via `modules.stepScoping: "scoped"`.
- For end-to-end setup patterns, see [Getting Started → Monorepos](../../how-to/project/monorepos.md).

Minimal example:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features/**/*.feature"], // hoisted features (optional)
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      relativeRoots: {
        features: [".features/**/*.feature"],
        steps: ["steps/**/*.steps.ts"],
      },
      groups: {
        "brew-buddy": {
          root: "src/groups/brew-buddy",
          modules: ["menu", "orders"],
        },
        backoffice: {
          root: "src/groups/backoffice",
          modules: [{ name: "orders", submodules: ["cancellations"] }],
        },
      },
    },
  },
});
```

Selector forms for `-m/--module`:

- Exact: `backoffice:orders:cancellations` (or `backoffice/orders/cancellations`)
- Suffix (must be unambiguous): `orders:cancellations` (use `-g backoffice` to disambiguate)

### Module keys

| Key | Meaning |
| --- | --- |
| `modules` | Groups and modules for a monorepo: what `-g` and `-m` select, how steps are scoped and how the report names them. Unset by default: the project is one module. |
| `modules.stepScoping` | `"global"` (the default) lets every feature use every step, the feature's own node's first. `"scoped"` lets a feature use the root's steps and those of its own group and module, never a sibling's. Scoping applies once at least one group is declared. |
| `modules.hoistedFeatures` | How a feature outside every group and module folder is placed under `stepScoping: "scoped"`. Defaults to `{ scope: "tag", strict: true }`. See [Hoisted feature scoping](#hoisted-feature-scoping). |
| `modules.hoistedFeatures.scope` | `"tag"` (the default) leaves a hoisted feature at the root unless it carries an `@scope(...)` tag; `"directory"` reads the group and module from the folders under the features root. |
| `modules.hoistedFeatures.strict` | In `"directory"` mode, whether a folder that names no declared group or module is an error ([AM2108](./error-codes.md#am2108), the default, `true`) or leaves the feature on the nearest node that is declared (`false`). |
| `modules.relativeRoots` | The roots every module has, written relative to the module's own folder. Each key's paths are joined to the folder of every module `-g` and `-m` select (every module when neither is given) and put in front of the same key of `roots`. Unset by default: `roots` is used as written. |
| `modules.relativeRoots.features` | Where a module's feature files are, relative to its folder. Default: none. |
| `modules.relativeRoots.steps` | Where a module's step files are, relative to its folder. Default: none. |
| `modules.relativeRoots.support` | A module's helper and shared-setup modules, relative to its folder. Default: none. |
| `modules.relativeRoots.<name>` | Any other key is a root of your own, expanded for each module the same way. |
| `modules.discover` | A folder whose subfolders are the groups. Unset by default. See [Discover groups and modules from folders](#discover-groups-and-modules-from-folders). |
| `modules.groups` | The groups and modules, written out, by group name. Unset by default. Merges with the discovered ones. |
| `modules.groups.<name>` | One group: its folder, an optional title and its modules. |
| `modules.groups.<name>.root` | **Required.** The group's folder, relative to the config's folder. |
| `modules.groups.<name>.modules` | The group's modules: each a name, or an object `{ name, title, submodules }`. Defaults to none (`[]`). |
| `modules.groups.<name>.modules[].name` | **Required.** The module's name: a folder under the group's `root`, or a path of folders. |
| `modules.groups.<name>.modules[].submodules` | The modules under this one, written the same way. Default: none. A submodule's id is its module's path then its own name (`orders/cancellations`). |
| `modules.explicit` | Module folders that belong to no group, as paths relative to the config's folder. Each is a module whose id is its path, and `relativeRoots` applies to it. Default: none. |

The title keys (`modules.groups.<name>.title`, `modules.groups.<name>.modules[].title` and `modules.titles`) are in [Display titles for groups and modules](#display-titles-for-groups-and-modules), and `modules.discover` has its own table below.

### Discover groups and modules from folders

`modules.discover` names a folder, relative to the config's folder. Each folder directly under it is a **group**, named by the folder and rooted there. Each folder under a group is a **module** of it, and folders deeper still are submodules. A project whose groups are its folders then declares them once, in the folders, instead of again in the config:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      discover: "src/groups",
    },
  },
});
```

With these folders, `discover` is the same as writing the groups out:

```text title="Folders"
src/groups/
  orders/
    node.ts
    orders.feature
    refusals/
      node.ts
      refusals.feature
    payloads/
      latte.json
  loyalty/
    node.ts
    loyalty.feature
```

```ts title="The same groups, written out"
modules: {
  groups: {
    loyalty: { root: "src/groups/loyalty", modules: [] },
    orders: { root: "src/groups/orders", modules: ["refusals"] },
  },
},
```

A discovered module needs no node file. A folder of features and step files with no `node.*` is part of the node above it: its features run with that node's steps, hooks and parameter types, `autometa verify` checks them so, and nothing is reported. Add a `node.ts` when the module has something of its own to declare:

```text
src/groups/shop/
  node.ts              root.group("shop")
  till/
    till.feature       runs on "shop"
    till.steps.ts      registers on "shop", so the group's features see these steps
  refunds/
    node.ts            shop.module("refunds")
    refunds.feature    runs on "shop/refunds"
```

A module written in `modules.groups`, a group, and a folder whose `node.*` file declares no node for it still warn with [AM2532](./error-codes.md#am2532) when they have none.

Everything that reads the groups reads these: `autometa list`, `-g` and `-m`, the step scoping, where a feature is placed, the report's groups, and the Vitest, Jest and Playwright hosts. A discovered group is a declared group.

| Key | Type | Meaning |
| --- | --- | --- |
| `modules.discover` | `string` | A folder relative to the config's folder (`"src/groups"`; `"./src/groups/"` is the same). It must exist, or the run stops with [AM1025](./error-codes.md#am1025). |

**What counts.**

- A folder is a group or a module only when it holds a **feature or a step file** at any depth below it. A feature file is `*.feature`. A step file is `node.<ext>`, `*.steps.<ext>` or `*.step.<ext>`, with `ts`, `tsx`, `js`, `jsx`, `mjs`, `cjs`, `mts` or `cts` as the extension. In the example, `payloads` holds only JSON, so it is not a module; a `support` folder of helpers named `helpers.ts` is not one either.
- A folder whose name starts with `.` or `_`, and `node_modules`, is skipped with everything under it. Write `_shared` or `.features` for a folder that must not become a module.
- A module whose own folder holds nothing, but whose submodule does, is still a module: `billing/refunds/refunds.feature` makes `billing` and `billing/refunds`.
- Groups and modules are sorted by name, so the same folders give the same groups on every machine.
- Symbolic links are not followed.

**Written groups and discovered groups.** `modules.groups` still works beside `discover`, to rename a group, to add a module the folders do not show, or to leave modules out. The two merge like this:

| Written group | What happens |
| --- | --- |
| Has the name of a discovered group, or the root of one | It **wins**: the discovered group is dropped. A written group at the root of a discovered group is how you rename it. A written group that has a discovered group's name and another root is that group alone: nothing of the folder's modules is added. |
| Is at the same root as the discovered group, and writes modules | The modules **merge**. A module you wrote is kept as written, in the order you wrote it. A discovered module with the same name is dropped, with its submodules, so a written module decides its own submodules. The other discovered modules follow, sorted. |
| Is at the same root, and writes `modules: []` (or no `modules`) | It has no modules: the group is **opted out of module discovery**. Its features run on the group. |
| Matches no discovered group | It is kept as written. |

Written groups come first in the declared groups, in the order written, then the discovered ones. The groups in `autometa list` and the report are the merged groups.

```ts title="autometa.config.ts"
modules: {
  discover: "src/groups",
  groups: {
    // Same root as the discovered `orders`: refusals is found, drafts is added.
    orders: { root: "src/groups/orders", modules: ["drafts"] },
    // No modules for loyalty, even if folders appear in it later.
    loyalty: { root: "src/groups/loyalty", modules: [] },
    // A group the folders do not hold.
    kiosk: { root: "apps/kiosk/features", modules: [] },
  },
},
```

**Resolving the config yourself.** `discover` is read from the file system, so `Config.resolve()` needs the folder that holds the config: `config.resolve({ baseDir })`. The CLI and the hosts pass it. Without it, a config that uses `discover` fails with [AM1025](./error-codes.md#am1025). The resolved config has no `discover` key: it holds the merged `groups`, the same shape as written ones.

**A group the tree declares and the folders do not hold.** `discover` cannot miss a group that has a folder under it. A suite tree that declares a group in a folder outside `discover`, or a project that writes its groups out, still gets [AM2504](./error-codes.md#am2504), which names the node's folder and suggests `discover`.

### Display titles for groups and modules

A group or module is named by its id: the folder name, or the name you wrote. The id is what `-g`, `-m`, tags and history keys use, so it stays. A **title** is what people read. The report, the text of `autometa list` and `autometa steps` show the title in its place. A node with no title shows its name, as written. Nothing is derived: `pos-orders` shows as `pos-orders` until you give it a title, because a folder name cannot say that the acronym is `POS`.

Titles come from two sources:

- `title` on a group you write under `modules.groups`, and `title` on a module you write as an object (`{ name, title, submodules }`).
- `modules.titles`, a map keyed by id, for any group or module, discovered ones included. A group is keyed by its name (`"pos-orders"`), a module by its group and path (`"pos-orders/receipts"`, or `"pos-orders/receipts/lines"` for a submodule). A module written as a bare name has no `title`, so `modules.titles` is the way to title it.

A `title` written on the entry wins over the same key in `modules.titles`. A key that names no group or module the config declares stops the run with [AM1026](./error-codes.md#am1026), and the message names the nearest declared id when it is close.

```ts title="autometa.config.ts"
modules: {
  discover: "src/groups",               // pos-orders, orders, … found in the folders
  groups: {
    loyalty: { root: "src/groups/loyalty", title: "Loyalty points", modules: [{ name: "tiers", title: "Tiers" }, "rewards"] },
  },
  titles: {
    "pos-orders": "POS Orders",         // a discovered group
    "pos-orders/receipts": "Receipts",      // a discovered module
  },
},
```

| Key | Type | Meaning |
| --- | --- | --- |
| `modules.groups.<name>.title` | `string` | What the report and the CLI show for the group. Defaults to the name. Never empty. |
| `modules.groups.<name>.modules[].title` | `string` | What they show for a module written as `{ name, title }`. Defaults to the name. A bare-name module takes its title from `modules.titles`. |
| `modules.titles` | `Record<string, string>` | Titles keyed by id, for groups and modules, discovered ones included. Defaults to none. An unknown key is [AM1026](./error-codes.md#am1026). |

Where a title shows: the report's tree, overview and node pages; the text listing of `autometa list` (`POS Orders (pos-orders)`, with the id in brackets so you can still pass it to `-g`); and the text of `autometa steps`, in `runs on` and in the definitions' node. The JSON documents keep the ids: `autometa list --json` adds a `title` to the groups and modules that have one, and `autometa steps --json` names nodes by id only.

### Hoisted feature scoping

When `modules.stepScoping: "scoped"` is enabled, Autometa scopes step visibility based on the feature’s group/module.

For features that live outside any group/module folder (“hoisted”), you can control how scoping is determined:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    modules: {
      hoistedFeatures: {
        // "tag" (default): hoisted features require @scope(...)
        // "directory": infer scope from the feature's directory under roots.features
        scope: "tag",
        // When true (default), error if inference doesn't match a declared group/module
        strict: true,
      },
    },
  },
});
```

| Key | Meaning |
| --- | --- |
| `modules.hoistedFeatures` | The block that holds the two keys below. Defaults to `{ scope: "tag", strict: true }`. Only read under `stepScoping: "scoped"`. |
| `modules.hoistedFeatures.scope` | `"tag"` (the default): a hoisted feature names its module with `@scope(...)`. `"directory"`: the first folder under a features root names the group and the next ones the module. |
| `modules.hoistedFeatures.strict` | `true` (the default): in `"directory"` mode, a folder that names no declared group or module is an error ([AM2108](./error-codes.md#am2108)). `false`: the feature stays on the nearest node that is declared. |

Notes:

- `@scope(<group>:<modulePath>)` can always be used to explicitly target a module.
- `@scope(<group>)` assigns a hoisted feature to a group, but does not intentionally downgrade a module-inferred scope for features already under a module directory.
