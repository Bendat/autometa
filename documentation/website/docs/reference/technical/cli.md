---
title: "CLI Reference"
sidebar_label: "Command line"
description: "Every autometa command, option and output format."
slug: /reference/technical/cli
---

# CLI Reference

The `@autometa/cli` package provides the `autometa` command-line tool for running your tests.

The command comes with `@autometa/autometa` as well: its `autometa` bin runs the same program, so a project that lists only `@autometa/autometa` has `pnpm exec autometa`. An unknown option or a missing argument exits with code `2` from either package:

```sh
pnpm exec autometa --no-such-option; echo $?
# error: unknown option '--no-such-option'
# 2
```

`autometa --version` prints the release the project is on: the version of the `@autometa/autometa` installed for the folder you run from. Where only `@autometa/cli` is installed, it prints the CLI's own version. The `autometaVersion` of every `--json` document is the same.

`autometa --version --verbose` prints that version, then each Autometa package it installs with its own version, one to a line. The packages are versioned separately, so quote this list in a bug report:

```bash
pnpm exec autometa --version --verbose
# 1.0.1
# @autometa/autometa 1.0.1
# @autometa/assertions 1.0.0
# @autometa/cli 1.1.0
# ...
```

## `autometa run`

Executes your feature files.

```bash
autometa run [options] [paths...]
```

### Arguments

- `paths`: Feature files, folders or glob patterns to run. If omitted, the whole project runs: the `roots.features` from your configuration.

A feature file or folder given by its path is relative to the folder you run from. A path that does not exist stops the run before anything loads, with [AM1207](./error-codes.md#am1207) and exit code `2`, and every missing path is named in the one error. A glob that matches no file is not a missing path: it selects nothing, and the run reports [AM1205](./error-codes.md#am1205) (or [AM1019](./error-codes.md#am1019) under Playwright).

```bash
pnpm exec autometa run features/orders.feature   # a file that exists: runs
pnpm exec autometa run features/orders.featuer; echo $?   # AM1207 error: Feature path "features/orders.featuer" does not exist. ..., then 2
```

### Options

| Option | Description |
| --- | --- |
| `-c, --config <path>` | Path to the configuration file, relative to the folder you run from (overrides `AUTOMETA_CONFIG` and the upward search). The Vitest, Jest and Playwright processes the CLI starts use the same file. See [Config discovery and the project root](#config-discovery-and-the-project-root). |
| `-e, --environment <environment>` | Select a named environment (profile) from `environments` in your config. The selection also reaches the Vitest, Jest or Playwright process the CLI starts, through `AUTOMETA_ENVIRONMENT`. See [Environments (profiles)](#environments-profiles). |
| `-g, --group <group>` | Filter module groups to include (affects module/step loading; patterns are not auto-scoped). Repeatable. |
| `-m, --module <module>` | Filter modules to include (by id or unambiguous suffix; affects module/step loading; patterns are not auto-scoped). Repeatable. |
| `-f, --format <format>` | Writes an extra output. The only format is `messages[:path]`, which writes the run as [Cucumber Messages](./messages.md) (NDJSON), by default to `reports/run.ndjson`; a path is relative to the folder you run from. A feature that fails before any scenario runs (such as [AM2506](./error-codes.md#am2506), a project with no suite tree) is written as a failed test-run hook, [so viewers show it](./messages.md#a-feature-that-fails-before-its-scenarios-run). With [`--workers`](#workers) above `1` the stream is written by the CLI from what the workers send, in the order it arrives ([A run with workers](./messages.md#a-run-with-workers)). Standalone runtime only: under a native runner, or with `--dry-run`, nothing is written and [AM3104](./error-codes.md#am3104) warns. An unsupported value stops the run with [AM1012](./error-codes.md#am1012). |
| `-t, --tags <expression>` | Cucumber tag expression selecting which scenarios run (for example `"@smoke and not @slow"`). Overrides `test.tagFilter` and the `AUTOMETA_TAGS` / `CUCUMBER_FILTER_TAGS` environment variables. It does not override `test.exclude`. See [Tag filtering](#tag-filtering). |
| `--no-exclude` | Runs the scenarios `test.exclude` keeps out: the exclusion is dropped for this run, and the run says so (`[autometa] Not excluding @wip: --no-exclude`). `autometa run` sets `AUTOMETA_NO_EXCLUDE=1` for the Vitest, Jest or Playwright process it starts, so every host drops it. See [Excluding scenarios](#excluding-scenarios). |
| `--retries <n>` | Runs a scenario that fails again, up to `n` more times (a whole number, `0` or more). Each attempt gets a new world and its own `Before` and `After` hooks, and a scenario that passes on a retry is reported as **flaky**: it passes the run. Overrides `test.retries` and the `AUTOMETA_RETRIES` environment variable, which `autometa run` sets for the Vitest, Jest or Playwright process it starts, so every worker sees the same number. Needs `test.timeout`: without one the run stops before anything starts with [AM1022](./error-codes.md#am1022) and exit code `2`. See [A scenario that fails now and then](../../how-to/running/flaky-scenarios.md). |
| `--repeat <n>` | Runs each scenario `n` times in one run (a whole number, `1` or more), one after another inside the host's one test. Each repetition gets a new world and its own `Before` and `After` hooks, every repetition must pass, and the report says how many did (`(5 of 5 passed)`, `(3 of 20 failed)`). Overrides `test.repeat` and the `AUTOMETA_REPEAT` environment variable, which `autometa run` sets for the Vitest, Jest or Playwright process it starts, so every worker sees the same number. Needs `test.timeout` when above `1`: without one the run stops before anything starts with [AM1022](./error-codes.md#am1022) and exit code `2`. Select the scenarios with `--tags`: `autometa run --tags @flaky-suspect --repeat 20`. See [Run a scenario many times](../../how-to/running/repeat-runs.md). |
| `--workers <n\|auto>` | Runs the feature files of the standalone runtime on `n` worker processes (a whole number, `1` or more), or on `auto`, which is half the processors (at least `1`). Overrides `AUTOMETA_WORKERS` and `test.workers`; the default is `1`, which forks nothing: the run is this process, as it always was. A feature file is never split between workers, so more workers than files change nothing, and a dry run always runs in this process. A bad value is a usage error, exit code `2`. Under Vitest, Jest or Playwright it does nothing and says so with [AM3504](./error-codes.md#am3504). `--format messages` works with workers: the CLI writes the head and the end of the stream and each worker's scenarios in between, with a `workerId` ([A run with workers](./messages.md#a-run-with-workers)). See [Workers](#workers) and [How a run works](../../concepts/how-a-run-works.md#running-on-workers). |
| `--dry-run` | Resolves every step of every selected scenario without running step handlers or hooks. Undefined and ambiguous steps are reported with `file:line` (plus "did you mean" suggestions) and the command exits non-zero. See [Dry run](#dry-run). |
| `--watch` | Reruns on save. On the standalone runtime a supervisor watches the project and reruns the features a changed file reaches, each rerun in a fresh process: see [Watch mode](#watch-mode). Under Vitest and Jest the flag is handed to the runner's own watch, and under Playwright it opens `--ui`. |
| `--ci-groups <mode>` | Folds each passed scenario's output into a CI log group and leaves a failed one open: `auto` (the default, from the environment), `off`, `github`, `gitlab` or `azure`. Overrides [`reporting.ciGroups`](./configuration.md#reportingcigroups). Standalone runtime only: Vitest, Jest and Playwright own their output, and the flag does nothing there. Any other value is a usage error, exit code `2`. See [Fold passed scenarios in CI logs](../../how-to/ci-and-reporting/fold-passed-scenarios.md). |
| `--standalone` | Forces the use of the built-in CLI runtime, bypassing Vitest, Jest and Playwright even if the config names one. It is already what `autometa run` does when the config has no `runner` or has `runner: "standalone"` ([Runner detection and modes](#runner-detection-and-modes)). The runtime places each feature and picks its step files through the project model, as the runner integrations do (see [The standalone runtime](../../concepts/for-tool-authors/running-without-the-cli.md#the-standalone-runtime)). |
| `--strict` | Treats every unknown key in the config as an error (AM1004); without it, only a key that looks like a misspelling of a known key is an error. Also stops the run with exit code `4` when the [preflight](#the-preflight) reports a warning or an error that does not already stop it (a node whose env would fail included). Also reaches the scenarios as `AUTOMETA_STRICT=1`: a scenario that a [quarantine](./quarantine.md#strict) entry names and that passes first time fails with [AM7005](./error-codes.md#am7005), and the run exits `1`. See [Unknown config keys](#unknown-config-keys-am1004). |
| `--no-preflight` | Skips the [preflight](#the-preflight), the check of the project that runs before any service or runner starts. The same as `AUTOMETA_PREFLIGHT=0`. For one minor release. |
| `--verbose` | Enables verbose logging. On the standalone runtime it also lists each scenario the tag filter did not select, `(not selected)`, where the report otherwise only counts them. |
| `--cache-dir <dir>` | Directory for the Autometa cache, for compiled modules and for the project manifest `autometa run` writes under `manifests/` (defaults to `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root). |
| `--handover` | Pass args after `--` directly to the detected native runner (vitest/jest/playwright). |

### Tag filtering

Tags let you pick which scenarios run without editing feature files or config. Pass a [Cucumber tag expression](https://cucumber.io/docs/cucumber/api/#tag-expressions) with `--tags` (short form `-t`):

```bash
autometa run --tags @smoke
autometa run -t "@orders and not @slow"
```

Quote the expression whenever it contains spaces or parentheses, so your shell passes it as one argument. If you pass `--tags` more than once, only the last value is used.

#### Tag expression syntax

| Expression | Selects scenarios that... |
| --- | --- |
| `@smoke` | have the `@smoke` tag |
| `not @wip` | do not have `@wip` |
| `@orders and @smoke` | have both tags |
| `@seasonal or @cash` | have at least one of the tags |
| `@orders and not @slow` | have `@orders` but not `@slow` |
| `(@smoke or @loyalty) and not @payments` | combine groups with parentheses |

`not` binds tightest, then `and`, then `or`. Use parentheses when in doubt. Tag names are case-sensitive: `@Smoke` and `@smoke` are different tags.

#### Which tags a scenario has

A scenario matches using its own tags plus every tag it inherits:

- tags on the `Feature`
- tags on the `Rule` that contains it
- for a `Scenario Outline`, tags on the outline and on the `Examples` block that produced the row, so each `Examples` block can be selected on its own

`Background` steps run with whichever scenarios are selected; a `Background` cannot be tagged.

#### Worked example

These feature files are from a small coffee-bar project. Every step in them has a definition on the root of the project's suite tree, except the ones in `features/menu-wip.feature`, which are there to be undefined or ambiguous:

```gherkin title="features/orders.feature"
@orders
Feature: Ordering coffee

  Background:
    Given the coffee bar is open

  @smoke
  Scenario: Order a single espresso
    When I order 1 espresso
    Then the order total is 2.50 EUR

  @slow
  Scenario: Order a round for the whole office
    When I order 12 flat whites
    Then the order total is 42.00 EUR

  Scenario Outline: Order a <size> latte
    When I order 1 <size> latte
    Then the order total is <total> EUR

    @smoke
    Examples: Everyday sizes
      | size  | total |
      | small | 3.00  |

    @seasonal
    Examples: Holiday sizes
      | size  | total |
      | giant | 5.50  |

  @loyalty
  Rule: Loyalty members get ten percent off

    Scenario: A member orders an espresso
      Given I am a loyalty member
      When I order 1 espresso
      Then the order total is 2.25 EUR

    @smoke
    Scenario: A member orders a medium latte
      Given I am a loyalty member
      When I order 1 medium latte
      Then the order total is 3.15 EUR
```

```gherkin title="features/payments.feature"
@payments
Feature: Paying for coffee

  Background:
    Given the coffee bar is open
    And I order 1 espresso

  @smoke
  Scenario: Pay by card
    When I pay by card
    Then the payment is accepted

  @slow @cash
  Scenario: Pay with exact cash
    When I pay by cash
    Then the payment is accepted
```

```gherkin title="features/menu-wip.feature"
@wip
Feature: Upcoming menu changes

  @typo
  Scenario: A typo in a step
    Given the coffee bar is opne
    When I order 1 espresso

  @unknown-drink
  Scenario: A drink the bar does not serve yet
    Given the coffee bar is open
    When I order 1 mocha

  @ambiguous
  Scenario: Two step files define the same tip step
    Given the coffee bar is open
    When I leave a 2 EUR tip
```

The project's config excludes work in progress by default:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["./src/suite.ts", "./src/steps"],
    },
    test: {
      tagFilter: "not @wip",
    },
  },
});
```

What runs for each command:

| Command | Scenarios that run |
| --- | --- |
| `autometa run` | All 8 scenarios in `orders.feature` and `payments.feature`. The 3 `@wip` scenarios are not selected: `test.tagFilter` leaves them out. |
| `autometa run --tags @smoke` | Order a single espresso, Order a small latte (from the `@smoke` Examples), A member orders a medium latte (inside the Rule), Pay by card |
| `autometa run -t "@orders and not @slow"` | Every scenario in `orders.feature` except "Order a round for the whole office" (5 scenarios). The feature's `@orders` tag is inherited. |
| `autometa run --tags @loyalty` | Both scenarios in the `@loyalty` Rule |
| `autometa run --tags "@seasonal or @cash"` | Order a giant latte (from the `@seasonal` Examples), Pay with exact cash |
| `autometa run --tags "(@smoke or @loyalty) and not @payments"` | Order a single espresso, Order a small latte, A member orders an espresso, A member orders a medium latte |
| `autometa run --tags "not @wip and not @slow"` | The 6 scenarios that are neither `@wip` nor `@slow` |
| `autometa run --tags @smoke features/payments.feature` | Pay by card (tags and file patterns both apply) |
| `autometa run --tags @wip` | The 3 `@wip` scenarios: `--tags` replaces `test.tagFilter`, so `not @wip` no longer applies |

Scenarios that do not match are **not selected**. They are never started, so no hook or step runs for them, but listeners still receive their `scenario.completed` events with `status: "skipped"` and `reason: "tag-filter"` (see [Events](./events.md#skipped-scenarios)). The standalone runtime does not list them: the summary line counts them, apart from the total and from the skipped ones, and `--verbose` lists each one.

```text
autometa run --standalone --tags @smoke
...
Environment: default | Total: 4 | Passed: 4 | Not selected: 7 | Duration: 9 ms
```

Vitest, Jest and Playwright have no such count, so the same run reports them as skipped there: `Tests  4 passed | 7 skipped (11)` under Vitest.

#### Skipping with `@skip`

A scenario, rule or feature tagged `@skip` does not run. It is selected like any other and then **skipped**: it is listed, `(skipped: skip-tag)`, and counted in the total and under `Skipped`, on every host. `--tags @skip` selects such scenarios and they are still skipped. `--dry-run` skips them too, without resolving their steps. [`autometa list`](#autometa-list) leaves them out of its counts, matrices and shards, so no CI job is made for, or balanced by, what will not run.

`test.skipTag` is the tag expression that decides it, `"@skip"` by default. Write your own (`test: { skipTag: "@skip or @broken" }`) or an empty string to give `@skip` no meaning, so that a tagged scenario runs.

A scenario that ended with no verdict (`inconclusive`, `judge-error` or `budget-exceeded`, see [Statuses and outcomes](./statuses.md)) has its own count in the line, apart from `Failed`: `Total: 5 | Passed: 3 | Failed: 1 | Inconclusive: 1`. Each fails the run.

#### How runtime tags combine with config tags

A runtime expression **replaces** `test.tagFilter`; the two are not combined. If you want to keep the config's exclusion, repeat it in your expression, or, better, write it as [`test.exclude`](#excluding-scenarios), which no selection replaces:

```bash
# config has tagFilter: "not @wip"
autometa run --tags @smoke                  # @smoke scenarios, including any @smoke @wip ones
autometa run --tags "@smoke and not @wip"   # @smoke scenarios, still excluding @wip

# config has exclude: "@wip"
autometa run --tags @smoke                  # @smoke scenarios, except the @smoke @wip ones
```

The tag expression is resolved with this precedence (highest first). The first non-blank value wins and the rest are ignored:

1. `--tags` / `-t`
2. `AUTOMETA_TAGS` environment variable
3. `CUCUMBER_FILTER_TAGS` environment variable (accepted for parity with v0 and other Cucumber tooling)
4. `test.tagFilter` from `autometa.config.ts` (including any environment-specific override selected with `-e`)

```bash
CUCUMBER_FILTER_TAGS=@slow autometa run                          # @slow
AUTOMETA_TAGS=@payments CUCUMBER_FILTER_TAGS=@slow autometa run  # @payments (AUTOMETA_TAGS wins)
AUTOMETA_TAGS=@payments autometa run --tags @loyalty             # @loyalty (--tags wins)
AUTOMETA_TAGS="   " CUCUMBER_FILTER_TAGS=@slow autometa run      # @slow (blank values are ignored)
```

`test.tagFilter` is checked when the config loads, by the same tag-expression parser a run filters with, so `(@api or @ui) and not @wip` is accepted wherever it is written and `(@api or @ui` is refused with the parser's message and its place in the config (`environments.ci.test.tagFilter`). Before this check was the parser's, the config accepted only an expression that started with `@` or `not @`.

An invalid expression, such as `"@smoke and"`, stops the run before any scenario starts, with [AM1206](./error-codes.md#am1206) and exit code 2. The message quotes the expression and says where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` in the config or `test.exclude` in the config):

```bash
pnpm exec autometa run --tags "@smoke and"; echo $?
```

```text
AM1206 error: Invalid tag expression "@smoke and" (from --tags): empty stack. An operator (and, or, not) is missing an operand; remove a dangling operator or add the tag it needs. Join tags with and, or and not, and balance the brackets, for example "@smoke and not @slow".
See https://bendat.github.io/autometa/docs/reference/error-codes#am1206
2
```

The check runs before Vitest, Jest or Playwright starts. If you run a runner yourself with the variable set (`AUTOMETA_TAGS="@a and" pnpm exec vitest run`), the Vitest plugin, Jest transformer and Playwright loader fail with the same error. The runner prints its message as `AM1206: Invalid tag expression ...`, the code, a colon and the text; the CLI prints the same text as `AM1206 error: ...` with a `See` line after it.

#### Reserved tags

Tags are plain labels unless Autometa gives one a meaning, or keeps it for one. These are all of them:

| Tag | What it does | Where |
| --- | --- | --- |
| `@concurrent`, `@sequential` | Choose the execution mode of the scenarios under them. The names are not case-sensitive. | The hosts hand it to their own `describe`; the standalone runtime runs the scenarios one after another. |
| `@serial` | The feature file runs last and alone when the run has [workers](#workers). On a feature, a rule, a scenario, an outline or an Examples block it takes the whole file. See [Serial files](#serial-files). | The standalone runtime. Under Vitest, Jest and Playwright it is a plain tag. |
| `@perf`, `@perf:weight=<number>` | Puts a scenario in the load of [`autometa perf`](#autometa-perf), and weights it. Any other `@perf:` tag puts it in too but means nothing more, and gets the warning [AM1028](./error-codes.md#am1028); a weight that is not a number above 0 is [AM3604](./error-codes.md#am3604). Under every other command the scenario runs as any other. | `autometa perf`. Checked by `verify` and the preflight; `steps` shows AM1028. |
| `@scope(<group>)`, `@scope(<group>:<module>)` | Places a feature on a group or module of the [suite tree](../../concepts/how-autometa-decides-what-runs.md#overriding-scope-with-tags). | Every host. |
| `@skip` | A scenario that carries it is skipped, not run. It is the default of [`test.skipTag`](#skipping-with-skip), which changes or turns off the tag. | Every host. |
| `@id:<value>` | Names a scenario or outline, so a [quarantine](./quarantine.md) entry can name it as `"id": "<value>"` and keep naming it when the scenario is renamed or moved. | Every host. |
| `@failing`, `@fails` | Plain tags: a scenario that carries one runs and reports what it does. [AM2402](./error-codes.md#am2402) warns about each one and shows the quarantine entry to write instead. | Every host. |

Every other tag is yours, and `--tags` and `test.tagFilter` select on it.

#### Excluding scenarios

`test.exclude` is a tag expression, in the config and per [environment](#environments-profiles) (`environments.nightly.test.exclude` replaces the default's), that is ANDed as `not (...)` with whichever selection wins (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter`). With no selection it is `not (<exclude>)` alone:

| Selection | `test.exclude` | The run keeps scenarios that match |
| --- | --- | --- |
| `--tags @smoke` | `@wip` | `(@smoke) and not (@wip)` |
| `--tags "@a or @b"` | `@wip or @flaky` | `(@a or @b) and not (@wip or @flaky)` |
| none | `@wip` | `not (@wip)` |
| `--tags @smoke` | none | `@smoke` |

The exclusion is part of the resolved config, so the built-in runtime, Vitest, Jest and Playwright leave out the same scenarios, with the same `tag-filter` reason in their events. `autometa run` names it before anything starts, including under `--dry-run`:

```text
[autometa] Excluding @wip (test.exclude)
```

`--no-exclude` is the only thing that drops it for a run. The run says what it set aside:

```text
[autometa] Not excluding @wip: --no-exclude
```

`autometa run` passes `--no-exclude` to the Vitest, Jest or Playwright process it starts as `AUTOMETA_NO_EXCLUDE=1`, which `Config.resolve` and `loadProject` read from their environment. Set it yourself to run a host directly without the exclusion (`AUTOMETA_NO_EXCLUDE=1 pnpm exec vitest run`), or for `autometa steps`, `verify` and `env check`, which leave out the scenarios an exclusion keeps out, as a run does. `autometa list` takes `--no-exclude` too. Accepted values are `1` and `true`.

An exclusion that does not parse is refused when the config loads. One that reaches a run another way is [AM1206](./error-codes.md#am1206) with the source `test.exclude in the config`.

See [Choose and exclude scenarios with tags](../../how-to/running/tag-filters.md) for a worked example.

#### Combining tags with other options

`--tags` works alongside every other selector. Each one narrows the run further:

```bash
autometa run --tags @smoke "features/payments/**/*.feature"   # file patterns
autometa run -e staging --tags "@smoke and not @slow"         # a named environment
autometa run -g backoffice -m reports --tags @regression      # groups and modules
autometa run --dry-run --tags @wip                            # dry-run only the matching scenarios
```

#### Tags in CI and package scripts

Because the environment variables are honoured everywhere, a CI job can choose the tags without changing the command:

```yaml title=".github/workflows/smoke.yaml"
- name: Smoke tests
  run: pnpm autometa run
  env:
    AUTOMETA_TAGS: "@smoke and not @wip"
```

```json title="package.json"
{
  "scripts": {
    "test:smoke": "autometa run --tags \"@smoke and not @wip\"",
    "test:regression": "autometa run --tags \"not @wip and not @flaky\""
  }
}
```

#### Native runners (Vitest, Jest, Playwright)

The override is applied where the configuration is resolved (`@autometa/config`), so it behaves the same in the standalone runtime and in the Vitest, Jest and Playwright integrations. When the CLI delegates to a native runner it forwards `--tags` to the spawned process as `AUTOMETA_TAGS`, replacing any `AUTOMETA_TAGS` already set in your shell.

You can also skip the CLI and set the variable yourself:

```bash
AUTOMETA_TAGS=@smoke pnpm vitest run
AUTOMETA_TAGS="@api and not @slow" pnpm jest
CUCUMBER_FILTER_TAGS=@smoke pnpm playwright test
```

:::note
When using Jest, the transformer cache key includes `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `AUTOMETA_DRY_RUN`, `AUTOMETA_ENVIRONMENT` and `AUTOMETA_CONFIG`, so changing them does not reuse stale compiled features.
:::

### Dry run

`autometa run --dry-run` checks that every step in your features has exactly one matching step definition, **without running anything**. Use it to catch typos, missing step definitions and conflicting definitions in seconds, for example as the first job in a CI pipeline or before you hand a feature file to someone else.

```bash
autometa run --dry-run
autometa run --dry-run --tags @wip          # only check the scenarios you are working on
autometa run --dry-run "features/payments/**/*.feature"
```

#### What a dry run does

It loads your configuration, step definition files, custom parameter types and feature files exactly like a normal run. Then, for each selected scenario (after the tag filter and file patterns are applied), it matches every step's text, including `Background` steps and each `Examples` row of an outline, against the registered step expressions.

It does **not**:

- call any step handler
- run any hook (`BeforeRun`, `BeforeAll`, `BeforeFeature`, `Before`, `BeforeStep` or their `After...` counterparts)
- create worlds or resolve injected services
- emit lifecycle events, so event listeners and reporters built on events see nothing
- call parameter type `transform` functions. Only the pattern has to match, so a transform that throws is only caught by a real run.

Because nothing runs, a dry run is safe against any environment: no browser opens, no HTTP request is sent, no data is written.

#### What it reports

Each problem is reported against the step, with `file:line:column` pointing into the feature file:

- **Undefined step**: no step definition matches the text. The closest registered expressions are listed under "Did you mean". If the only candidates are weak, the single best one with the same keyword is shown as "Closest step (weak match)". Expressions with another keyword are only listed, under "Close matches with a different step type", when they are very close. See [How close matches are chosen](#how-close-matches-are-chosen).
- **Ambiguous step**: more than one step definition matches the text. Every candidate is listed with the file and line where it is defined.

A scenario with at least one problem fails with a `DryRunStepResolutionError` that lists all of its problems. Scenarios whose steps all resolve pass (Vitest, Jest, Playwright) or are reported as pending with the reason `dry run`, `(pending: dry run)` (standalone runtime). A scenario with no steps has nothing to resolve: it is skipped with the reason `no-steps`, as in a normal run ([A scenario with no steps](../../guide/authoring.md#a-scenario-with-no-steps)), and the standalone runtime prints it as skipped, `(skipped: no-steps)`, not as pending.

:::info
Ambiguity is only reported by dry runs. A normal run uses the first matching definition, so ambiguous steps can go unnoticed until you run `--dry-run`.
:::

#### Sample output

Running the [worked example](#worked-example) with `autometa run --standalone --dry-run --tags @wip` (stack frames removed):

```text
Feature: Upcoming menu changes
  ✗ Scenario: A typo in a step (2 ms)
    DryRunStepResolutionError: Dry run found 1 unresolved step in scenario 'A typo in a step':

      Undefined step at features/menu-wip.feature:8:5
        Given the coffee bar is opne
        Did you mean:
          - Given the coffee bar is open
  ✗ Scenario: A drink the bar does not serve yet (0.47 ms)
    DryRunStepResolutionError: Dry run found 1 unresolved step in scenario 'A drink the bar does not serve yet':

      Undefined step at features/menu-wip.feature:14:5
        When I order 1 mocha
        Did you mean:
          - When I order {int} {drink}(s)
          - When I order 1 {word} latte
  ✗ Scenario: Two step files define the same tip step (1 ms)
    DryRunStepResolutionError: Dry run found 1 unresolved step in scenario 'Two step files define the same tip step':

      Ambiguous step at features/menu-wip.feature:19:5
        When I leave a 2 EUR tip
        Matched by:
          - When I leave a {float} EUR tip (...)
          - When I leave a {int} EUR tip (...)
...
Environment: default | Total: 11 | Failed: 3 | Pending: 8 | Duration: 5 ms
```

What each problem means:

- `Given the coffee bar is opne` is a typo of a defined step, so the defined step is suggested.
- `When I order 1 mocha` is undefined because the definition `I order {int} {drink}(s)` uses a custom `drink` parameter type whose pattern only accepts `espresso|flat white|latte`. Custom parameter types are part of matching, so this is caught without running the step.
- `When I leave a 2 EUR tip` matches both `I leave a {int} EUR tip` and `I leave a {float} EUR tip`, because `{float}` also matches whole numbers.

The same run through Vitest (`autometa run --dry-run --tags @wip`) shows each failure in Vitest's format, with the step file and line for each ambiguous candidate:

```text
 FAIL  features/menu-wip.feature > Upcoming menu changes > Upcoming menu changes > Two step files define the same tip step
DryRunStepResolutionError: Dry run found 1 unresolved step in scenario 'Two step files define the same tip step':

Ambiguous step at features/menu-wip.feature:19:5
  When I leave a 2 EUR tip
  Matched by:
    - When I leave a {float} EUR tip (/path/to/project/src/steps/legacy-tips.steps.ts:5)
    - When I leave a {int} EUR tip (/path/to/project/src/steps/tips.steps.ts:5)

 Test Files  1 failed | 2 skipped (3)
      Tests  3 failed | 8 skipped (11)
```

A clean dry run of the same project (`autometa run --dry-run`, with the config's `not @wip` filter) reports `Tests  8 passed | 3 skipped (11)` under Vitest, or `Total: 11 | Pending: 11` in the standalone runtime.

#### Exit code

| Result | Exit code |
| --- | --- |
| Every selected step resolves to exactly one definition | `0` |
| At least one undefined or ambiguous step | `1` |

The exit code is the same for the standalone runtime and the native runners, so a CI step fails as soon as a feature file references a step that does not exist:

```yaml title=".github/workflows/ci.yaml"
- name: Check every step is defined
  run: pnpm autometa run --dry-run
```

#### Dry runs with native runners

The dry run works with the standalone runtime and with the Vitest, Jest and Playwright integrations. For native runners the CLI sets `AUTOMETA_DRY_RUN=1` for the spawned process, and the executor reads it when it registers scenarios. The runner still starts and collects your feature files, but it never executes a scenario.

To dry-run without the CLI, set the variable yourself (any value except `0`, `false`, `no`, `off` or an empty string turns it on):

```bash
AUTOMETA_DRY_RUN=1 pnpm vitest run
AUTOMETA_DRY_RUN=1 AUTOMETA_TAGS=@wip pnpm vitest run
```

#### Known limitations

- In the standalone runtime, ambiguous-step candidates list the right expressions and the step file and line that registered them, as under Vitest. The bundle's inline source map is what maps a location back to your file, so it holds in any cache folder, including one you give with `--cache-dir` or `AUTOMETA_CACHE_DIR`; with a `builder.sourcemap` other than `inline`, the location is the bundle's.
- In the standalone runtime, scenarios excluded by the tag filter are also listed as pending with the reason `dry run`, even though they were not checked. Use the `Failed` count, or the exit code, to see whether problems were found.

The normal runtime `AM2101: No step definition matched` error also lists the closest registered expressions when one is a near match, so an undefined step found during a real run gets the same suggestions. A weak match is left out of that error (see below).

#### How close matches are chosen

Suggestions are ranked by comparing the step text with the literal words of each expression. Parameters are not counted as differences: `{string}`, `{int}`, `{float}`, `{word}`, custom parameter types and regular expression groups each stand in for whatever text the step has at that position. Optional text such as `apple(s)` may be present or missing, and alternatives such as `and/or` are scored by whichever side fits better. Case and repeated whitespace are ignored.

So a typo in a step with long strings or several numbers is still found:

```text
Undefined step at features/orders.feature:12:5
  Given a usr named "Bob Smith the Third of Wessex" with 12 orders and 3 returns
  Did you mean:
    - Given a user named {string} with {int} orders and {int} returns
```

An expression is listed when at least 60% of its literal text lines up with the step (85% when it uses a different keyword), with at most three per group. When nothing reaches the threshold but there is a definition with the same keyword, the best one is still shown so the report is never empty:

```text
Undefined step at features/stock.feature:6:5
  Given the warehouse has run out of stock for the red bicycle
  Closest step (weak match):
    - Given the inventory of {string} is {int}
```

The runtime error ([AM2101](./error-codes.md#am2101)) carries the near matches, but not the weak one, which in a run would point at an unrelated step. Here nothing passes the threshold, so it names only the step:

```text
AM2101: No step definition matched:

'Given the warehouse has run out of stock for the red bicycle'

in scenario 'Out of stock' for feature 'Stock'.
```

A weak match in the dry-run report is only a hint: check whether the step is defined at all, and whether the file that defines it is loaded by the project. When the step is defined, but on a node the feature cannot see, a run fails it with [AM2103](./error-codes.md#am2103), which names the definition, its node and its file and line, instead of a suggestion.

### Reading a failed scenario

`autometa run --standalone` prints each scenario as one block when the scenario ends, so a failed scenario shows up as the run goes. Its steps are listed one row each, with the failing step marked `✗` and followed by the feature file and line it is declared on (steps that passed show no location). **The error is printed under the step that failed**, in this order:

1. **The step's log entries**, if it wrote any, first.
2. **The error's whole message**: its first line, then every other line of it, indented under it. A message of several lines (a missing environment variable, a failed `ensure` with its expected and received values) is one block that no row cuts in two.
3. **The failing step's code frame**: the file, line and column of *your* code that the error points at, with a few lines of its source around it. Frames inside Autometa's own packages are not shown: a line says how many were hidden, and `AUTOMETA_STACK=full` shows them.
The steps after the failure are marked `○`: they did not run. A scenario that passed is one line.

The code frame is always your own file: the line of your step that threw, for example the `ensure(...)` call that failed. Frames inside Autometa's packages (the matcher that threw, the executor that called your step, the code that resolves the env) are skipped, in a workspace checkout and in an installed project alike. Which packages count as Autometa's is decided by their `package.json`: a published `@autometa/*` package is Autometa's, but a package marked `"private": true` (the repository's examples, for instance) is a project, so its step files are your code and their frames are shown. When the error was raised before your step could run, so that no frame of yours is left, the report shows the step's definition if there is one, and no code frame if there is not.

A failed `ensure`:

```text
Feature: Stock
  ✗ Scenario: count (3 ms)
    ✗ Given the stock is 5  src/features/stock.feature:3
        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: 99
        Received: 5

        src/suite.ts:5:17
          3 | export const root = defineSuite({});
          4 | root.Given("the stock is {int}", (count: number, { ensure }) => {
        > 5 |   ensure(count).toBe(99);
            |                 ^
          6 | });
        5 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
```

An undefined step has no code of yours to show, so it has no code frame:

```text
Feature: Stock
  ✗ Scenario: count (2 ms)
    ✗ Given a step nobody wrote  src/features/stock.feature:3
        DiagnosticError: AM2101: No step definition matched:

        'Given a step nobody wrote'

        in scenario 'count' for feature 'Stock'.
```

A required environment variable that has no value ([AM2524](./error-codes.md#am2524)) is raised before the step runs. Its message is the headline and the `missing:` line under it:

```text
Feature: Needy
  ✗ Scenario: missing required env key (8 ms)
    ✗ Given a needy step  src/features/probe.feature:3
        EnvError: AM2524: The env of "root" could not be resolved for the profile "default":
            missing: PROBE_NEEDED_URL (no value in the process environment, and no default)
```

[Terminal output](./terminal-output.md) describes the whole layout: retries, flaky passes, outline rows, skipped and pending scenarios, and log entries.

### Environments (profiles)

`environments` in `autometa.config.ts` holds named overrides that are merged over `default`. `-e, --environment <name>` selects one for the run. The CLI resolves it for the standalone runtime and also hands it to the native runner it starts, by setting `AUTOMETA_ENVIRONMENT` in that process. Before this variable existed, the Vitest plugin, the Jest transformer and the Playwright loader rediscovered the config on their own and always used the default profile, so `-e` only took effect in the CLI process.

Given this config:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["./src/steps"] },
    test: { tagFilter: "not @wip" },
  },
  environments: {
    smoke: { test: { tagFilter: "@smoke" } },
    ci: { roots: { features: ["features"], steps: ["./src/steps", "./src/ci-steps"] } },
  },
});
```

`-e` works the same with each runner. The runner comes from `runner` in the config; with none, the CLI runs the built-in runtime:

```bash
# runner: "vitest". The Vitest plugin resolves the "smoke" profile inside the Vitest process.
autometa run -e smoke

# runner: "jest". The Jest transformer resolves the "smoke" profile.
autometa run -e smoke

# runner: "playwright". The Playwright loader resolves the "smoke" profile.
autometa run -e smoke

# No runner, or runner: "standalone": resolved in the CLI process itself.
autometa run -e smoke

# Standalone runtime whatever the config names, resolved in the CLI process itself.
autometa run --standalone -e smoke
```

Pass runner flags after `--` with `--handover` as usual, for example `autometa run -e smoke --handover -- --project=api` for Playwright.

The CLI starts the native runner with `AUTOMETA_ENVIRONMENT=smoke` in each case. You can set the variable yourself and skip the CLI:

```bash
AUTOMETA_ENVIRONMENT=smoke pnpm vitest run
AUTOMETA_ENVIRONMENT=smoke pnpm jest
AUTOMETA_ENVIRONMENT=smoke pnpm playwright test
```

In CI it works like the tag variables:

```yaml
env:
  AUTOMETA_ENVIRONMENT: ci
```

#### `AUTOMETA_MANIFEST`

`AUTOMETA_MANIFEST` names a project manifest for a runner to read instead of resolving the project itself. `autometa run` sets it for the Vitest, Jest or Playwright process it starts, after writing a manifest (see [The project manifest](#the-project-manifest)); a value you set yourself is left alone and passed on. The Vitest plugin, the Jest transformer and the Playwright loader honour it. A missing or unreadable manifest stops the run with [AM1011](./error-codes.md#am1011); a manifest that no longer matches the step files (one changed, added or deleted) stops the feature with [AM1010](./error-codes.md#am1010). Leave it unset to resolve the project in the worker. See [Running without the CLI](../../concepts/for-tool-authors/running-without-the-cli.md).

The standalone runtime reads `AUTOMETA_MANIFEST` too, and checks a manifest that lists step definitions as the adapters do.

#### Precedence

The environment name is chosen by the first of these that is set (`@autometa/config`, `Config.resolve()`):

1. An explicit `environment` resolve option. This is what `-e` passes inside the CLI process, and what `config.resolve({ environment })` passes in code.
2. The `AUTOMETA_ENVIRONMENT` environment variable. The CLI sets it for spawned runners from `-e`, replacing any value already in your shell. Blank values are ignored.
3. The detectors in the config's own `environment(selector)` callback (for example `selector.byEnvironmentVariable("AUTOMETA_ENV")`).
4. `default`.

This is the same order for every runner, because all of them resolve the config through `Config.resolve()`. It also matches the tag filter: an explicit CLI value beats the environment variable, which beats what the config says. A name that is not defined in `environments` (and is not `default`) stops the command with [AM1005](./error-codes.md#am1005), exit code `2`: `AM1005 error: Unknown environment "x". Defined environments: default, ci.`, with a "Did you mean" hint when the name is a typo away from a defined one. Every command that takes `-e` does this, `run`, `verify`, `steps` and `list` alike, and none of them prints a stack for it.

```bash
AUTOMETA_ENVIRONMENT=ci autometa run -e smoke   # smoke (-e wins in the CLI, and is forwarded)
AUTOMETA_ENVIRONMENT=ci pnpm vitest run         # ci (no CLI, the variable selects it)
AUTOMETA_ENVIRONMENT=nope pnpm vitest run       # AM1005: Unknown environment "nope". Defined environments: default, ci.
```

Profiles combine with the other options. `--tags` still replaces `test.tagFilter` from whichever profile is selected:

```bash
autometa run -e smoke --tags "@loyalty"   # loyalty scenarios, smoke profile for everything else
autometa run -e ci --dry-run              # resolve every step with the ci step roots
```

:::note
`-c, --config <path>` is forwarded too, as `AUTOMETA_CONFIG`, so a profile and a config file you pick on the command line reach the native runner together. See [Config discovery and the project root](#config-discovery-and-the-project-root).
:::

When using Jest, the transformer cache key includes `AUTOMETA_ENVIRONMENT`, so switching profiles does not reuse features compiled for another one.


### Groups & Modules

Autometa can model monorepo-style suites using **groups** (e.g. apps) and **modules** (e.g. use-cases/bounded contexts).

- **Groups** model top-level areas (`modules.groups` in the config, and `root.group("...")` in the suite tree). A group without submodules can set `modules: []` or omit `modules`.
- **Modules** belong to a group (`modules: ["orders"]` or nested submodules). Targeted runs via `-g` / `-m` work directly from `modules.groups` (and optionally expand roots via `modules.relativeRoots`).
  - See [Getting Started → Monorepos](../../how-to/project/monorepos.md) and [Suite tree](../../guide/suite-tree.md) for recommended layouts.

Module selectors accepted by `-m`:

- Exact: `<group>/<modulePath>` or `<group>:<modulePath>` (deep paths supported)
- Suffix: `<modulePath>` (must be unambiguous; use `-g` to disambiguate)

Feature scoping for step visibility (when `modules.stepScoping: "scoped"`):

- Features under a group/module directory are scoped by their file path.
- Hoisted features can opt into a scope via `@scope(<group>:<modulePath>)` (example: `@scope(backoffice:reports)`).
  - Hoisted scoping behavior is configurable via `modules.hoistedFeatures.scope`:
    - `"tag"` (default): hoisted features require `@scope(...)`
    - `"directory"`: infer scope from the feature’s directory under `roots.features`
  - `@scope(<group>)` assigns the feature to the group, but does not intentionally downgrade a module-inferred scope for features already under a module directory.

### Examples

Run all features:
```bash
autometa run
```

Run specific features:
```bash
autometa run "features/user/*.feature"
```

Rerun on save (the standalone runtime reruns the features a changed file reaches; Vitest and Jest use their own watch):
```bash
autometa run --watch
autometa run --standalone --watch "features/orders/*.feature"
```

Force standalone mode:
```bash
autometa run --standalone
```

Run only scenarios matching a tag expression:
```bash
autometa run --tags "@smoke and not @slow"
CUCUMBER_FILTER_TAGS="@smoke" autometa run
```

Check every step resolves without running anything:
```bash
autometa run --dry-run
```

Select an environment (also forwarded to Vitest, Jest and Playwright):
```bash
autometa run -e staging
```

Use a specific config file (also forwarded to Vitest, Jest and Playwright):
```bash
autometa run -c configs/autometa.ci.config.ts
```

Fail on any unknown config key, not only likely misspellings:
```bash
autometa run --strict
```

Run a group:
```bash
autometa run -g backoffice
```

Run a module (unambiguous suffix):
```bash
autometa run -g backoffice -m reports
```

Run a deep module (exact id):
```bash
autometa run -m backoffice:orders:cancellations
```

Forward Playwright args to the native runner:
```bash
autometa run --handover -- --project=api --headed
```

### Config discovery and the project root

Every Autometa tool finds the config the same way: the CLI, the Vitest plugin, the Jest transformer and the Playwright loader all use the shared `@autometa/project` package. The folder that holds the config file is the **project root**.

#### Where the config is looked for

The first of these that applies wins:

1. `-c, --config <path>`, relative to the folder you run from. (Jest also accepts `transformerConfig.configPath`, relative to Jest's `rootDir`.)
2. The `AUTOMETA_CONFIG` environment variable, relative to the folder you run from.
3. An upward search from the folder you run from, through at most 50 parent folders. In each folder, Autometa looks for:
   1. `autometa.config.{ts,mts,cts,js,mjs,cjs}`, tried in that order.
   2. Otherwise a named variant, `autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}` (for example `autometa.e2e.config.ts`). If several exist, the one with the shortest file name wins, then the alphabetically first.
   3. Otherwise the parent folder, and the same two steps again.

A path from 1 or 2 must exist. If it does not, the command stops with [AM1001](#errors-and-exit-codes) and does not fall back to searching. A blank `-c` or `AUTOMETA_CONFIG` counts as not set.

```text
/repo
├── autometa.config.ts          <- found when you run from /repo
└── app
    ├── autometa.e2e.config.ts  <- found when you run from /repo/app or /repo/app/src
    └── src
```

In this layout `autometa run` from `/repo/app/src` uses `/repo/app/autometa.e2e.config.ts`, because the search stops at the first folder that holds a config, even a named one.

#### The project root rule

Relative paths in the config (`roots.*`, `events`, `modules.groups.<name>.root`, and the globs in them) resolve against the **config file's folder**, wherever you run the command from. The folder you run from only decides where the search for the config starts, and what patterns you type on the command line are relative to.

```text
/repo
├── autometa.config.ts          roots.features: ["features"], roots.steps: ["steps"]
├── features/
├── steps/
└── app/
    └── src/
```

```bash
cd /repo/app/src
autometa run                       # features: /repo/features, steps: /repo/steps
autometa run "../../features/a.feature"   # typed on the command line: relative to /repo/app/src
```

The same rule applies with `-c`. With this config kept in its own folder:

```ts title="/repo/configs/autometa.ci.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    // Relative to /repo/configs, so these climb back to the project's folders.
    roots: { features: ["../features"], steps: ["../steps"] },
  },
});
```

```bash
cd /repo
autometa run -c configs/autometa.ci.config.ts   # features: /repo/features, steps: /repo/steps
```

The CLI bundles the config from its own folder and, when you give no `--cache-dir`, puts its cache under the nearest `node_modules` at or above it.

#### A config above the Vite root

With the Vitest plugin the Vite root is often a subfolder of the project, for example `/repo/tests`, while the config sits in `/repo`. The plugin finds the config by searching upward, and everything in it still resolves against `/repo`: step and event roots, feature roots, and module group roots.

```ts title="/repo/autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["tests/features"], steps: ["steps"] },
    modules: { stepScoping: "scoped", groups: { api: { root: "groups/api", modules: ["orders"] } } },
  },
});
```

```bash
cd /repo/tests
pnpm vitest run     # steps: /repo/steps, group api: /repo/groups/api
```

Vite resolves a leading-slash glob against its own root, so the plugin does not hand it `/repo/steps/**`. For folders outside the Vite root it emits a path relative to the feature file (`../../steps/**` from `/repo/tests/features`). Folders inside the Vite root still use a root-relative glob.

#### `-c` with each runner, and `AUTOMETA_CONFIG`

The CLI always passes the absolute path of the config it loaded to the runner it starts, as `AUTOMETA_CONFIG`, so the runner cannot discover a different file than the CLI used. The runner still starts in the folder you ran from. When that differs from the project root, feature patterns taken from the config are passed to it as absolute paths; patterns you typed are passed as typed.

```bash
# runner: "vitest". The Vitest plugin loads the file named by AUTOMETA_CONFIG.
autometa run -c configs/autometa.ci.config.ts

# runner: "jest". The Jest transformer loads it; AUTOMETA_CONFIG is part of the Jest cache key.
autometa run -c configs/autometa.ci.config.ts

# runner: "playwright". The Playwright loader loads it.
autometa run -c configs/autometa.ci.config.ts

# Standalone runtime: loaded in the CLI process.
autometa run --standalone -c configs/autometa.ci.config.ts
```

You can set the variable yourself and skip the CLI. The runners treat it like `-c`, with a relative path resolved against the folder they run in:

```bash
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm vitest run
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm jest
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm playwright test
```

Without `AUTOMETA_CONFIG` the three runners search upward from their own root (the Vite root, Jest's `rootDir`, the project root the Playwright loader works from), so a runner started in a subfolder finds the config in a parent folder. If they find none, the Vitest plugin and the Jest transformer stop with AM1001; the Playwright loader falls back to default step roots, as before.

#### AM1006: paths that now resolve elsewhere

Before the project root rule, the CLI resolved the config's relative paths against the folder you ran from. A run from a subfolder could therefore find `features/` next to you, while the same config run from the config's folder found a different one. To make that change visible, the CLI prints one warning per run, when a config path:

- resolves to a different place against the project root than against your folder, and
- names something that exists under your folder.

```text
$ cd /repo/app
$ autometa run
AM1006 warning: roots.features entry "features" now resolves against the config file's folder ("/repo"), not the working folder ("/repo/app"): it was "/repo/app/features" and is now "/repo/features". 1 other path changed the same way. Run from the config's folder or move the path. This warning is temporary.
```

The run continues with the new locations and exits as usual (the warning does not change the exit code). It names the first affected entry, both locations, and how many others changed. To silence it, run from the project root, change the path in the config (`"app/features"`), or move the folder. The warning is temporary and is removed in a later minor release.

#### Unknown config keys (AM1004)

The config schema drops keys it does not know, so a misspelt option used to do nothing, silently. `autometa run` now reads the object you passed to `defineConfig` and reports each unknown key, at any depth, in `default` and in every entry of `environments`:

- A key that looks like a misspelling of a known key is an **error**, with a "did you mean" hint. "Looks like" means case-insensitively close: within a third of the longer name's length in edits (at least 1, at most 3), or two neighbouring letters swapped.
- Any other unknown key is a **warning**. It is ignored and the run goes on, since it may be deliberate (a key for a newer version, say).
- With `--strict`, every unknown key is an error.

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    modules: { stepScopping: "scoped" },   // misspelling of stepScoping
    experimental: true,                     // no close match
  },
});
```

```text
$ autometa run
AM1004 warning: Unknown config key "default.experimental" is ignored.
AM1004 error: Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?
$ echo $?
2
```

Warnings print first, then all errors together, and the command stops before running anything. With `--strict`:

```text
$ autometa run --strict
AM1004 error: Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?
AM1004 error: Unknown config key "default.experimental" (--strict makes unknown keys errors).
```

Custom entries under `roots` (for example `roots.fixtures`) are valid and never reported. The check runs in the CLI only; the Vitest plugin, Jest transformer and Playwright loader do not report unknown keys. `Config.source` keeps the raw `defineConfig` input, and `findUnknownConfigKeys` from `@autometa/config` lists the unknown keys if you want to check a config yourself.

#### Errors and exit codes

The full list of codes, the code ranges and the exit-code table (with what the CLI returns today) are in the [error-code registry](./error-codes.md).

| Code | Severity | Raised when | Exit code |
| --- | --- | --- | --- |
| `AM1001` | error | No config was found, or the file named by `-c` or `AUTOMETA_CONFIG` does not exist. | 2 |
| `AM1002` | error | The config file threw while it was loading. | 3 |
| `AM1004` | error | An unknown config key that looks like a misspelling, or any unknown key under `--strict`. | 2 |
| `AM1004` | warning | An unknown config key with no close match, without `--strict`. | 0 |
| `AM1005` | error | An environment selected with `-e` or `AUTOMETA_ENVIRONMENT` that the config does not define (`default` is always defined). Every command that loads the config reports it. | 2 |
| `AM1006` | warning | A config path resolves differently against the project root than against the working folder, and exists at the old place. Temporary. | 0 |
| `AM1207` | error | A feature path typed on the command line does not exist (`autometa run`, `autometa steps`, `autometa verify`). Checked before the config loads, for every runner; a glob that matches nothing is not checked this way. | 2 |
| `AM1013` | warning | The project manifest could not be written (see [The project manifest](#the-project-manifest)). The runner resolves the project itself. | 0 |
| `AM2108` | error | A directory-scoped feature implies a group or module that `modules.groups` does not declare, while `hoistedFeatures.strict` is on (the default), or a `@scope` tag names an undeclared group. That feature fails and the run goes on; `autometa steps` and `autometa verify` report it with exit code 2, and `autometa run --strict` stops with 4. See [How Autometa decides what runs](../../concepts/how-autometa-decides-what-runs.md#a-feature-that-cannot-be-placed). | 1 for `run` (the feature fails), 2 for `steps` and `verify` |

`AM1201` to `AM1205` (a selection naming an unknown group or module, an ambiguous module suffix, a path outside the selection, a selection that matches nothing) are reported by `resolveProject` in [`@autometa/project`](../../concepts/for-tool-authors/project-api.md). `autometa run` reports an unknown group or module (`AM1201`, `AM1202`) too, with exit code `2`.

Config errors exit with code 2, apart from `1` for failed scenarios. Diagnostics are printed as one line each, without a stack trace, and one `See` line after them that gives the page of the code's section:

```text
$ autometa run -c configs/missing.config.ts
AM1001 error: Config file not found at "/repo/configs/missing.config.ts" (from the config option).
See https://bendat.github.io/autometa/docs/reference/error-codes#am1001

$ autometa run     # in a folder with no config above it
AM1001 error: No Autometa config file found, starting from "/tmp/empty" and searching up 3 folders (to "/"). Expected autometa.config.{ts,mts,cts,js,mjs,cjs} or autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}. Pass a file with -c/--config or AUTOMETA_CONFIG.
See https://bendat.github.io/autometa/docs/reference/error-codes#am1001
```

Every command prints an error that stops it this way, from one place: the line a listed finding has (`AM1206 error: text`) or, for an error that stands for several findings, the list; the cause's stack for a load error; the `See` line; and the error's exit code. [What an error carries](./error-codes.md#what-an-error-carries) lists the fields of the error behind it.

An integration test in the repository runs each of these against the built CLI.

### The preflight

Before it starts a service or a runner, `autometa run` loads the whole project (the config, the feature files and the step files), plans it, and prints what is wrong with it. The same findings used to appear one at a time, in the middle of a run, in a different shape for each runner. A project with nothing to report prints nothing.

```bash
pnpm exec autometa run
```

```text
Preflight: 2 undefined steps, 1 ambiguous step.

Undefined steps (2)
  features/orders.feature
    line 10  When the customer asks for a refund
      AM2101: no definition matches; runs on the root
...

The run continues, and the scenarios with these steps fail as they do without a preflight. `autometa steps` lists every step finding.
```

The report goes to standard error, so what a run writes to standard output is unchanged. What happens next depends on the kind of finding:

| Finding | What the preflight does | Exit code |
| --- | --- | --- |
| A config that is missing, throws or is invalid, a profile that is not defined, a selection that matches nothing | Prints it and stops before anything starts. | `2`, or `3` for a config that throws |
| A feature that cannot be placed ([AM2108](./error-codes.md#am2108) as an error) | Prints it and the run continues. That feature fails (the others run), under every runner. Under `--strict` it stops. | `1` when the run ends (the feature failed), or `4` under `--strict` |
| A node whose env would fail: a required key with no value, a value that does not parse ([AM2524](./error-codes.md#am2524)), or a `requires` that is not met under `env.onMissing: "fail"` ([AM2525](./error-codes.md#am2525)) | Prints an `Env` section, one entry per node, with the number of selected scenarios that fail on it and the words the run gives; never a value. The run continues, and those scenarios fail when they start, as they do without a preflight. A node whose scenarios would be *pending* prints nothing. Under `--strict` it stops. | `1` when the run ends, or `4` under `--strict` |
| A step file that throws or does not compile ([AM1109](./error-codes.md#am1109)), that throws a diagnostic of its own while it loads (a mapping with a mistyped key: [AM4501](./error-codes.md#am4501), reported under that code), or that does something only a hook or step may do while it loads ([AM1108](./error-codes.md#am1108)) | Prints it and stops. When load errors and config errors are both present, `3` is used. | `3` |
| An undefined or ambiguous step ([AM2101](./error-codes.md#am2101), [AM2102](./error-codes.md#am2102)), a table or doc string that does not fit its step's definition ([AM2301](./error-codes.md#am2301) to [AM2304](./error-codes.md#am2304), [AM2309](./error-codes.md#am2309), [AM2312](./error-codes.md#am2312)), a step defined only out of scope ([AM2103](./error-codes.md#am2103), [AM2104](./error-codes.md#am2104)), or a warning | Prints it and the run continues, with the scenarios failing as they did. | unchanged |
| One `@id:` value on two scenarios ([AM2115](./error-codes.md#am2115)), a `@perf:weight=` that is not a number above 0 ([AM3604](./error-codes.md#am3604)), a [quarantine](./quarantine.md) entry that has expired ([AM7002](./error-codes.md#am7002)) or names more than one scenario ([AM7004](./error-codes.md#am7004)), an entry that names none ([AM7003](./error-codes.md#am7003)), or a `@failing` or `@fails` tag ([AM2402](./error-codes.md#am2402)) | Prints it and the run continues. | unchanged |
| An entry of `test.serial` that matches no feature file ([AM1027](./error-codes.md#am1027)), or a `@perf:` tag that performance mode does not read ([AM1028](./error-codes.md#am1028)), or two scenarios that cannot be told apart ([AM2114](./error-codes.md#am2114)) | Prints it and the run continues. | unchanged |
| A quarantine file that is not valid ([AM7001](./error-codes.md#am7001)) | Prints it and stops, before anything starts. | `2` |
| The same, under `--strict` | Prints it and stops. | `4` |
| Information | Printed, and it never stops a run. | unchanged |

[AM1101](./error-codes.md#am1101) to [AM1105](./error-codes.md#am1105), the things a step file should not do when it is imported (connect, spawn, listen, read env, write a file, leave a timer running), are warnings until 1.0. A file the preflight's loader cannot import but the runner may (an alias only Vite knows, the `vitest` package, a `jest` global) is [AM1110](./error-codes.md#am1110), a warning that `--strict` does not count. A file that stopped half-way is listed under **Not checked**, and the steps it may have defined are not reported as undefined. If the preflight itself fails for a reason it did not expect, it prints [AM1014](./error-codes.md#am1014) as a warning and the run goes on without it.

- `--dry-run` skips the preflight, because it is itself a check.
- `--watch` runs it once, at startup, under a native runner. On the standalone runtime every run the watch starts is an ordinary `autometa run`, so each one runs the preflight, and its plan is what decides which features a change reaches.
- `--no-preflight` or `AUTOMETA_PREFLIGHT=0` skips it. The opt-out is for one minor release.
- `--verbose` prints a line for a project with nothing to report, and the time taken when it prints findings.

The step files are imported in the CLI process, which Vitest, Jest and Playwright runs did not do before. The measured cost, the loading contract and examples to run are in the [preflight guide](../../how-to/checking/preflight.md). The preflight's model is the manifest `autometa run` writes: a manifest that lists every step and hook definition, written without importing a step file a second time (see [The project manifest](#the-project-manifest)). Under `--no-preflight` and `--dry-run` the manifest is static.

### Workers

By default the standalone runtime runs every feature file in the CLI's own process. `--workers` (or `test.workers`, or `AUTOMETA_WORKERS`) runs them on worker processes instead, to shorten a run that is dominated by waiting for services:

```bash
pnpm exec autometa run --standalone --workers 4       # four worker processes
pnpm exec autometa run --standalone --workers auto    # half the processors
AUTOMETA_WORKERS=4 pnpm exec autometa run --standalone
pnpm exec autometa run --standalone --workers 1       # one process, as without the option
```

The count comes from the first of these that is set: `--workers`, then `AUTOMETA_WORKERS`, then `test.workers`, then `1`. Whatever the count, a worker takes one whole feature file at a time, in file order, from one queue, and the terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with the number of workers (`| Workers: 4`). A line a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`). The worker's `worker` scope, `BeforeAll` and `AfterAll` belong to its process: a worker fixture is built once for each worker, and closed when the worker ends.

```text
$ pnpm exec autometa run --standalone --workers 3
Feature: Orders
  ✓ Scenario: A customer orders a flat white (12 ms)
Feature: Refunds
  ✓ Scenario: A refund goes back to the card (9 ms)
[2] till 2 opened
Environment: default | Total: 2 | Passed: 2 | Duration: 310 ms | Workers: 3
```

With `--format messages` the stream is written by the CLI's own process: it writes the head and the end, and appends each scenario as the worker that ran it sends it, so a scenario is in the file in the order scenarios finished, not in file order, and its `testCaseStarted` has the worker's number as `workerId`. The terminal report and the file therefore differ in order and agree in content. See [A run with workers](./messages.md#a-run-with-workers).

```bash
pnpm exec autometa run --standalone --workers 4 --format messages:reports/run.ndjson
```

What a worker costs when it fails, and how a run is stopped:

| What happens | What you see | Exit code |
| --- | --- | --- |
| A worker dies (a signal, out of memory, `process.exit` in a step) | The scenario it was running fails with [AM3501](./error-codes.md#am3501), the rest of its file is skipped (`worker-ended`), a new worker takes its place, the other files run on. In the Messages file the scenario that was running is a failed test case and the rest of the file are skipped test cases (reason `worker-ended`), and `testRunFinished` is `success: false` with the worker and the file in its `message` | `1` |
| A worker does not exit two seconds after its teardown | It is killed, with the warning [AM3502](./error-codes.md#am3502) | unchanged |
| A worker cannot start, or speaks another protocol version | The run stops with [AM3503](./error-codes.md#am3503) | `1` |
| Ctrl-C | The workers finish the scenario they are in, tear down and exit; what had run is reported; a second Ctrl-C kills them | `130` |
| `AUTOMETA_WORKERS` is not a number of workers | [AM1024](./error-codes.md#am1024), before anything starts | `2` |

A run-scoped fixture, `BeforeRun` and `AfterRun` work with workers: the command's own process is the whole run, so it runs the hooks and builds the fixtures, and gives each worker a copy of the values ([Share set-up data between workers](../../how-to/running/share-set-up-data.md)). A dry run, and a run of a single feature file, stay in one process whatever count was asked for. To see a failure in one process, run the file with `--workers 1`.

#### Serial files

Some feature files cannot run beside others: they empty a collection every file shares, or bind a fixed port. With workers, a file takes itself out with a `@serial` tag, and a project takes files out in its config with `test.serial`:

```gherkin title="features/clearing.feature"
@serial
Feature: Clearing the till

  Scenario: The till is cleared
    Given a till
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps/*.steps.ts"] },
    test: {
      workers: "auto",
      serial: ["features/billing"], // a folder, a file or a glob, from the project root
    },
  },
});
```

A feature file is serial when a scenario in it carries `@serial` (on the scenario itself, or on the feature, a rule or an Examples block above it) or when it matches an entry of `test.serial`. An entry is a path or a glob relative to the project root: a folder takes every feature file under it, and an entry may start with `../` to take feature files outside the project root (`../shared/features`). The tag is whole and case-sensitive, so `@serialised` and `@Serial` are other tags.

The files that are not serial run first, on the workers. When the last of them has finished, every worker but one is ended (its `AfterAll` hooks run and its worker fixtures close), and the serial files run on the worker that is left, one after another in file order. The worker that is left waits until every worker that was ended has finished its teardown (or has gone), so a port or a database that an `AfterAll` hook or a fixture's cleanup still holds is free by the time a serial file begins. While a serial file runs, no other feature file is running in any process. The terminal report follows the same order, so the serial files are written last:

```text
$ pnpm exec autometa run --standalone --workers 2
Feature: Bills
  ✓ Scenario: A bill adds up (8 ms)
Feature: Orders
  ✓ Scenario: A flat white is ordered (10 ms)
Feature: Ledger
  ✓ Scenario: The ledger balances (3 ms)
Feature: Refunds
  ✓ Scenario: A refund is recorded (1 ms)
Feature: Clearing the till
  ✓ Scenario: The till is cleared (4 ms)
Environment: default | Total: 5 | Passed: 5 | Duration: 998 ms | Workers: 2
```

Here `features/billing` is in `test.serial`, so `Ledger` and `Refunds` run after `Bills` and `Orders`, in file order, and `Clearing the till` (tagged `@serial`) follows them. With one worker the tag and the list do nothing: the order is the file order, in the command's own process. A run never starts more workers than it has files that are not serial, and the summary's `Workers:` is the number that was started, and a worker that dies while it runs a serial file is replaced, and the serial files that are left run on the new one.

[AM1027](./error-codes.md#am1027) warns, from `autometa verify` and the [preflight](#the-preflight), about an entry of `test.serial` that matches no feature file. Under `--strict` it exits `4`.

#### The status line

On a terminal, a run with workers keeps one line below its output, redrawn in place:

```text
Running 3 of 5 features on 2 workers · 2 passed · ledger.feature
```

It says how many feature files have been handed out, on how many workers, how many scenarios passed and failed so far (a failed count of `0` is left out, and a failed count is red), and which feature files are running. The line is cut to the width of the terminal, and is cleared before any output is written and before the summary. Output that is not a terminal (CI, a pipe, a file) has no status line, and nothing else about the output changes. A run with one worker has none either, because it does not use workers.

### Exit codes

`autometa run` sets its exit code from what went wrong. The full table, including codes not returned yet, is in the [error code reference](./error-codes.md#exit-codes).

| Exit code | When | Example |
| --- | --- | --- |
| `0` | The run passed. Scenarios that were skipped (by `@skip`, a node's `requires`, `skip(reason)` or `.skip`), and those the tag filter did not select, are not failures, so a run with only passed and skipped scenarios exits `0`. | `pnpm exec autometa run; echo $?` prints `0` |
| `1` | Scenarios failed in the standalone runtime, or ended `inconclusive`, `judge-error` or `budget-exceeded` (see [Statuses and outcomes](./statuses.md)), or an `AfterFeature`, `AfterRule`, `AfterAll` or `AfterRun` hook threw (the scenarios keep their results; the summary names the hook), or a promise rejected or an error was thrown with nothing to handle it ([AM5003](./error-codes.md#am5003)), or an unexpected error. A `BeforeFeature`, `BeforeRule`, `BeforeRun` or `BeforeAll` hook that threw fails the scenarios that need it. See [When a feature or process hook fails](../api/suite-tree-api.md#when-a-feature-or-process-hook-fails). | `pnpm exec autometa run --standalone` with a failing step prints `1` |
| `2` | A config or project diagnostic, an invalid tag expression ([AM1206](./error-codes.md#am1206)), a feature path that does not exist ([AM1207](./error-codes.md#am1207)), a [quarantine file](./quarantine.md) that is not valid ([AM7001](./error-codes.md#am7001)), or a usage error such as an unknown option or a missing argument. | `pnpm exec autometa run --tags "@a and"; echo $?` prints `2` |
| `3` | The config file threw while loading ([AM1002](./error-codes.md#am1002), any runner), or a step or support file threw or failed to compile while loading ([AM1109](./error-codes.md#am1109), found by the [preflight](#the-preflight) for every runner), or threw a diagnostic of its own, which is reported under its own code ([a diagnostic thrown while a file loads](./error-codes.md#a-diagnostic-thrown-while-a-file-loads)). | `pnpm exec autometa run -c configs/autometa.throws.config.ts` prints `3`; so does `pnpm exec autometa run` with a step file that throws at import |
| `4` | `--strict` and the [preflight](#the-preflight) reported a warning or an error that does not stop a run on its own. | `pnpm exec autometa run --strict` with an undefined step prints `4` |
| `130` | The standalone runtime was stopped with Ctrl-C. The scenario in progress finishes (on every worker), what had run is reported, and nothing else starts. `--watch` on the standalone runtime ends the same way, once the run in progress has ended; `q` ends it with `0` (see [Watch mode](#watch-mode)). A runner stopped by a signal gives `128` plus the signal number, as below. | Ctrl-C during `pnpm exec autometa run --standalone`, then `130`; or `pnpm exec autometa run --standalone --watch`, then Ctrl-C |

```bash
pnpm exec autometa run --tags "@a and"; echo $?        # AM1206 ..., then 2
pnpm exec autometa run --no-such-option; echo $?       # error: unknown option '--no-such-option', then 2
pnpm exec autometa run -c missing.config.ts; echo $?   # AM1001 ..., then 2
pnpm exec autometa run -c configs/autometa.throws.config.ts; echo $?   # AM1002 error: The config file "..." threw while loading: ..., then 3
pnpm exec autometa run -c configs/autometa.invalid.config.ts; echo $?  # the schema error (ZodError), then 1
pnpm exec autometa run; echo $?                        # AM1109 error: A project file threw while Autometa was loading it ... (or, for a file that threw a diagnostic, its own code: AM4501 error: ...), then 3
pnpm exec autometa run --strict; echo $?               # an undefined step, then 4
```

#### A config that throws, and a config that is invalid

Two ways a config can be wrong end differently, because they are different failures.

- **The config file throws while loading** (AM1002, exit `3`). The file's own code raised an exception, for example because it requires an environment variable that is not set. The message names the file and the cause's stack follows it.
- **The config loads but fails schema validation** (exit `1`, no `AM` code). `defineConfig` rejects the settings, for example `runner: "mocha"`, and the CLI prints that validation error as it always has. An unknown key is a third case: [AM1004](./error-codes.md#am1004), exit `2`.

```ts title="configs/autometa.throws.config.ts"
import { defineConfig } from "@autometa/autometa/config";

const endpoint = process.env.ORDERS_API_URL;
if (!endpoint) {
  throw new Error("ORDERS_API_URL is not set");   // AM1002, exit 3
}

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["../features"], steps: ["../src/steps"] } },
});
```

```text
$ pnpm exec autometa run -c configs/autometa.throws.config.ts; echo $?
AM1002 error: The config file "/repo/configs/autometa.throws.config.ts" threw while loading: ORDERS_API_URL is not set
Error: ORDERS_API_URL is not set
    at Object.<anonymous> (/repo/configs/autometa.throws.config.ts:6:9)
See https://bendat.github.io/autometa/docs/reference/error-codes#am1002
3
```

An integration test in the repository runs both configs against the built CLI. A script can tell a broken environment (3) from a settings mistake (1).

When a native runner (Vitest, Jest or Playwright) runs the tests, its own exit code is passed through unchanged, so `autometa run` exits the way `vitest run` would: `1` for failed tests. A runner stopped by a signal gives `128` plus the signal number (`130` for Ctrl+C). The CLI no longer reports success for a runner that was killed. In CI, check for non-zero rather than for exactly `1`.

### Watch mode

`autometa run --watch` on the standalone runtime starts a **supervisor**: a small process that watches the project's files and the keyboard, and never loads the project's code. Every run it makes, the first and each rerun, is an ordinary `autometa run` with the same options, started in a fresh process and told which files changed. A rerun therefore has a fresh module graph, a fresh `process.env`, new worker and run scopes, and runs `BeforeRun` and `AfterRun` again. A step that crashes or exits cannot end the watch, and nothing leaks from one run to the next. Under Vitest, Jest and Playwright the flag keeps its meaning: it is handed to the runner's own watch.

The supervisor reads the config file once, to learn which runner applies and where the project is. It does not import a step, support or event file.

```bash
pnpm exec autometa run --standalone --watch
pnpm exec autometa run --watch --tags @smoke "features/orders/*.feature"
pnpm exec autometa run --watch --workers 4 --no-exclude
```

A run in the watch ends with one line that says what triggered it, and the keys:

```text
Feature: Bills
  ✓ Scenario: A bill adds up (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 44 ms

Changed: src/steps/bills.steps.ts (1 feature)
Watching. a all · f failed · Enter again · q quit
```

#### What triggers a rerun

The supervisor watches the project root (the config file's folder) recursively with `fs.watch`, and reacts to these files only:

| File | Reaches |
| --- | --- |
| a `.feature` file | that feature |
| a step file | the features with a scenario bound to one of its definitions, the features its node feeds that still have an undefined step, the features a removed definition may have overridden, and the features of every file that imports it (a value it exports); with the run before known, also the features it affected then |
| a step file that registers hooks (`Before`, `After`, `BeforeAll`, a hooks file with no steps) | the features its hooks apply to: every feature its node feeds for a hook with no `tags` and for a run-level hook (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`), and for a hook with a `tags` expression the features with a scenario whose tags it selects (a feature hook is read against the feature's tags). An expression that cannot be read reruns every feature |
| a support file, an event file, the config file, `autometa.quarantine.json` or a `.env` file (`.env`, `.env.local`, `.env.test`) | every feature in the command's selection |
| any other code file (`.ts`, `.js`, and their `.cts`, `.mts`, `.cjs`, `.mjs`, `.tsx`, `.jsx` forms) | the features that used anything defined in it, in any file that imports it, or in any file it imported at the last run, as of now or as of the last run |

The last row uses the import graph of the bundle: esbuild reads the config, the event, support and step files. One rule covers a code file, whether it is a step entry, a hooks file, a shared suite (`src/suite.ts`) or a helper: the file and every file that imports it, directly or through other files (its reverse-import closure), each contribute the features that use a step definition or a hook that module registered (the module that called `Given` or `Before`, not only the configured entry; hooks by their `tags`), and the features that module affected as of the last run. A support, event or config file in the closure (`settings.ts`, imported by `autometa.config.ts`) reaches every feature, as the file does. A helper whose closure contributes nothing reaches no feature, and the run says so. A hook that was removed or narrowed is not in the model the rerun loads, so each run leaves what every module that registered a step or hook affected in `<cache dir>/watch/<session>/consumers.json`, and the next run covers those features as well as the ones the file reaches now: removing the last hook of `hooks.steps.ts`, narrowing its `tags`, or switching off the flag that decides whether a helper registers it, reruns what it used to apply to. The record belongs to one watch: the supervisor makes a session id (random, base36) when the watch starts, gives it to every run it starts, and each run reads and writes only its own watch's record, so two watches of one project (two terminals) do not overwrite each other. A run that is not part of a watch has no session and leaves nothing. The watch removes its folder when it ends, by `q` or Ctrl-C or normally; a watch that was killed leaves its folder, and the next watch removes the ones older than a day. Beside it, each run leaves what every module imported in `<cache dir>/watch/<session>/imports.json` (written the same way, kept for as long as the session): a changed file that reached a module at the last run and does not reach it now, because the save removed the import, also reruns what that module affected at the last run. Without that record (a first start, a cleared cache folder) a step file that registers nothing and that no file imports reruns the whole selection. [`autometa verify --changed`](#autometa-verify) places files the same way, and has no earlier load: there, a changed step file that registers nothing and that nothing imports verifies the whole selection, and `selection.changed.notes` says so.

A change to anything else (a JSON fixture, an OpenAPI document a step reads at run time) does not trigger a rerun: press Enter. These are never watched, and never scanned: `node_modules`, `.git`, `.autometa`, the cache folder (the compile cache, the project manifests and the watch's own records), `builder.outDir`, and the file and folder `--format messages` writes. Nothing a run writes there can make a rerun, and a folder that is removed while the watch is looking at the project (a build cleaning its output, a branch switch) is skipped, not an error: [AM3510](./error-codes.md#am3510) is only for a project folder that cannot be read at all. A file saved several times in a row, or several files saved together, make one rerun: it starts 100 ms after the last change.

The supervisor passes the changed paths to the run, and the run decides what they reach, with the plan its [preflight](#the-preflight) built anyway. Only features inside the command's selection (its paths, `-g`, `-m` and tags) rerun. When the changes reach none, the run says so in one line and the supervisor goes back to waiting:

```text
Nothing to rerun: src/helpers/orphan.ts reaches no feature in the selection.
```

Under `--no-preflight` and `--dry-run` there is no plan, so a change reruns the whole selection. So does a changed code file the import graph cannot place because the project does not bundle: the run says that it could not be placed. `--dry-run` with `--watch` is a live check for undefined steps.

#### A change during a run is queued

A change, or a key, that arrives while a run is going is **queued**: the run is not cancelled, and the supervisor says so. When the run ends, one rerun covers everything queued. A scenario that is cut off in the middle leaves the system under test dirty, which is why a run is never stopped for a save.

#### Keys

When standard input is a terminal:

| Key | Does |
| --- | --- |
| `a` | Runs every feature in the selection. |
| `f` | Runs the features that failed in their last run. A feature stays on that list until a run of it passes. |
| Enter | Runs the last set again. |
| `q` | Ends the watch, with exit code `0`. During a run, the watch ends when the run does. |
| Ctrl-C | Tells the run in progress to stop, and ends the watch with exit code `130` once it has. |

When standard input is not a terminal, changes still trigger reruns and there are no keys.

#### The screen

On a terminal the screen is cleared before a rerun, not before the first run. When standard output is not a terminal nothing is cleared and a rule line separates the runs. `--format messages` writes its file again on every run, so `reports/run.ndjson` holds the last run.

#### Limits

- A [run fixture](../api/suite-tree-api.md#scopes-on-each-host) that starts a service starts it again on every rerun, because a rerun is a whole run.
- The supervisor learns where the project is from the config file when it starts. A change to the config reruns the selection, but the folders the supervisor ignores are read from the config only once.
- `fs.watch` is the only watcher: no polling. On a file system that does not report changes (some network and container mounts), press Enter after a save.
- On Windows, Ctrl-C typed in the console ends the watch with `130` as elsewhere; a process that is ended from outside (`taskkill`, a signal sent by another program) ends it at once, without waiting for the run.
- A running watch does not stop you renaming or moving a folder of the project, on Windows as on macOS and Linux.
- A watch ends with [AM3510](./error-codes.md#am3510) when the project folder cannot be watched.
- A run the supervisor starts has the variable `AUTOMETA_WATCH` set. It is the supervisor's own message to the run: do not set it.
- A run the supervisor starts also has `AUTOMETA_WATCH_SESSION` set, the id of its watch (see the record above). It is internal too: do not set it.

### Runner detection and modes

The config's [`runner`](./configuration.md#the-runner-key) key decides what `autometa run` starts:

- `"vitest"`, `"jest"` or `"playwright"`: the CLI starts that host.
- `"standalone"`, or no `runner` at all: the CLI runs the built-in runtime itself.

The CLI does not look at the project's other files to choose. A `vitest.config.ts` beside a config with no `runner`
does not start Vitest; name the host in the config.

```ts title="autometa.config.ts"
export default defineConfig({
  default: { roots: { features: ["features"], steps: ["src/suite.ts"] } },
});
```

```bash
autometa run                 # no runner in the config: the built-in runtime
autometa run --standalone    # the built-in runtime, whatever the config names
```

Modes:

- Default ("native"/"auto"): start the host the config names; with none, run the built-in runtime
- `--standalone`: use the built-in runtime regardless of the `runner` the config names

#### Playwright

Playwright only knows the spec files in its `testDir`, so `autometa run` never hands it a feature file: a path such as `features/a.feature` would match no test, and the run would report that none were found. It starts `playwright test` with your `playwright.config.*`, with `@autometa/playwright-loader/register` in `NODE_OPTIONS` (so the workers have it too). Your spec file imports the features, and the loader turns each import into tests.

What you select with `autometa run` reaches Playwright like this:

| You pass | What happens |
| --- | --- |
| nothing | Every feature the spec files import runs. |
| feature paths, folders or globs | The CLI expands them to absolute feature files, writes them to a JSON file for the run, and sets `AUTOMETA_FEATURES` to its path (a file, because a large selection would pass the size limit of one environment variable). The CLI removes the file when Playwright exits. The loader imports every other feature as an empty module, so only the selected ones register tests. A selection that names no feature file stops the run with exit code 2 ([AM1019](./error-codes.md#am1019)); a path that does not exist is [AM1207](./error-codes.md#am1207), checked before Playwright starts. A folder that exists is read literally, glob characters included. |
| `-g`, `-m` | The features of the selected groups and modules are carried the same way. |
| `--tags` | `AUTOMETA_TAGS`, which the loader's bridge applies as it does under any runner. |
| `--dry-run` | `AUTOMETA_DRY_RUN=1`. |
| `--retries` | `AUTOMETA_RETRIES`. |
| `-e` | `AUTOMETA_ENVIRONMENT`. |
| `--watch` | `playwright test --ui`. |
| `--handover -- <args>` | The arguments go to Playwright as they are: `--project`, `--grep`, `--headed`, `--list`. |

A feature that you select but no spec file imports is not run: Playwright reports "No tests found". Import it from a spec file.

```bash
autometa run                                       # every feature the spec files import
autometa run features/checkout/*.feature           # only these
autometa run --tags "@smoke" --handover -- --project=api
```

### The project manifest

Before `autometa run` starts Vitest, Jest or Playwright it writes the project as a **manifest** (schema `autometa.project/v1`) to `<cache folder>/manifests/<project key>/<rev>-<content hash>.json` (the project key is a hash of the project root, so checkouts that share a cache folder never share a manifest), then starts the runner with `AUTOMETA_MANIFEST` set to that file. Every worker reads the same project instead of finding the config and listing the roots again. The manifest records what the run resolved: the profile from `-e` (or `AUTOMETA_ENVIRONMENT`), the tag filter (`--tags` over `AUTOMETA_TAGS` over `CUCUMBER_FILTER_TAGS` over the config), and the selection from `-g`, `-m` and any feature paths. Each profile, tag filter and selection gets its own file.

```bash
pnpm exec autometa run --verbose -e staging --tags "@smoke"
# [autometa] Detected runner: vitest
# [autometa] Wrote project manifest with definitions: /repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json
# [autometa] Running: vitest run
```

- **Your own `AUTOMETA_MANIFEST` wins.** If the variable is already set, the CLI writes nothing and the runner reads your file (with `--verbose`: `Using the manifest named by AUTOMETA_MANIFEST`). A missing file stops every worker with [AM1011](./error-codes.md#am1011).
- **Not written** for `--standalone` or when no native runner is found (the built-in runtime loads the project itself, in the same process, through the same functions; it reads a manifest you name with `AUTOMETA_MANIFEST`), and not in `--watch` mode, where each worker resolves the project itself so it sees step files that are added or removed.
- **With definitions when the preflight ran, static when it did not.** The [preflight](#the-preflight) has already imported every step file, so its model is written as the manifest and lists the step and hook definitions (`definitions: true`); the CLI imports nothing a second time. `--no-preflight`, `AUTOMETA_PREFLIGHT=0`, `--dry-run`, a preflight that could not finish, and a project with a file the preflight could not load whole (a detector stopped it) get a static manifest, which lists none and is not checked. A worker checks a definitions manifest against what it registers and against the step roots' globs, which the manifest records: a step file added, changed or deleted after it was written is [AM1010](./error-codes.md#am1010). A definitions manifest also carries the plan's **recorded bindings** (`bindings`: the definition each step of each feature runs), which every worker executes instead of matching the step again; a feature the manifest has no bindings for is AM1010 too, and a binding a worker cannot honour is [AM1018](./error-codes.md#am1018). See [Running without the CLI](../../concepts/for-tool-authors/running-without-the-cli.md#a-definitions-manifest-and-a-static-one).
- **If it cannot be written**, for example because the cache folder is read-only, the CLI prints [AM1013](./error-codes.md#am1013) as a warning and the runner resolves the project itself. The run is not stopped.
- **Pruning.** Writing a manifest keeps the project's newest ten (by modification time) and deletes the rest; other projects' manifests are not touched. Delete the `manifests/` folder in the cache folder whenever you like.

### Cache directory configuration

The CLI compiles TS modules (e.g., configs) into a cache directory, and writes the [project manifest](#the-project-manifest) under `manifests/` in it. Both use the cache rule of `resolveProjectCacheDir` from `@autometa/project`. Defaults:

- `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root (the config file's folder). When that `node_modules` belongs to a folder above the project, as in a monorepo package, the cache is a subfolder named after a short hash of the project root (`node_modules/.cache/autometa/<hash>`), so sibling projects sharing one `node_modules` do not share a cache
- OS cache fallback when there is none

You can override via environment variables:

- `AUTOMETA_CACHE_DIR` – absolute or relative path to use as the cache dir
- `AUTOMETA_HOME` – base directory; the CLI writes a `cache/` subfolder under it

A relative value resolves against the project root (the config file's folder), not the working folder, so a run from a subfolder reuses the same cache:

```bash
# config at ./autometa.config.ts; both commands use ./.autometa-cache
AUTOMETA_CACHE_DIR=.autometa-cache pnpm exec autometa run
cd features/orders && AUTOMETA_CACHE_DIR=.autometa-cache pnpm exec autometa run
```

#### Runs at the same time, and a cache folder anywhere

Several `autometa run` processes can share one cache folder, such as two test files that each run the CLI, an IDE run beside a terminal run, or two CI jobs in one checkout. Each run bundles your step files into a folder of its own, `modules/<format>/<host>-<pid>-<random>/` (for example `modules/cjs/3fa9c1-48213-9be07a21/`), which holds the aggregate entry, `__modules__.cjs` (or `.mjs`), its source map and a `package.json` that says how to read it. No run removes or rewrites another's. Everything else in the cache folder is written under a name that says what is inside it, to a temporary file that is renamed into place: the compiled config (`configs/<hash>/config.cjs`, named by the config's path, its modification time and the `node_modules` folders the project and the cache folder see) and the manifests under `manifests/`. A run never reads half of a file.

What is left behind: a run removes its own folder when the process exits. A run that is killed (`kill -9`, a CI timeout) leaves its folder, and the next run clears it once its process is gone on this machine. A folder from another machine, as when the cache folder is on a shared drive, is cleared when it is a day old. Nothing is removed that does not carry a run folder's name. With `builder.outDir` set, the run folder is created inside it (`<outDir>/<format>/<run folder>/`) and kept after the run, so you can read the bundle; a later run clears it by the same rule. The `outDir` your `builder.hooks` receive is the folder that holds the bundle: the run folder, or a folder inside it (below).

The cache folder can be anywhere, including outside the project (`AUTOMETA_CACHE_DIR=$(mktemp -d)`). The packages that your files import and that the bundle leaves out (`@autometa/*`, `@cucumber/*`, `p-limit` and anything in `builder.external`) are imported by name when the bundle runs, and Node finds them by looking in the `node_modules` folders above the file. The default cache folder is inside the project's `node_modules`, so they are found and nothing more is done. For a folder that is not, Autometa makes `node_modules` inside the folder it compiles into (the run's own folder, and the folder of the compiled config) a link to the project's `node_modules`. Node then resolves everything as it would from the project, with the same `exports` conditions and any `--conditions` the process was started with. The link is removed with the run's folder and never touches the project's packages. If that folder already holds a `node_modules` that is not the project's, or the link cannot be made, the run stops with [AM1023](./error-codes.md#am1023).

A project can take packages from more than one `node_modules`: its own, and a workspace's above it. All of them are linked, one folder each, and the compiled code goes in the innermost, so the nearest copy of a package wins as it does from the project:

```text
# the project is /repo/app, which has /repo/app/node_modules; /repo/node_modules holds @autometa/autometa
/tmp/cache/modules/cjs/<run folder>/node_modules     -> /repo/node_modules
/tmp/cache/modules/cjs/<run folder>/in/node_modules  -> /repo/app/node_modules
/tmp/cache/modules/cjs/<run folder>/in/__modules__.cjs
```

A link in the path is fine too: a `node_modules` that is a link to another folder, or a cache folder reached through one, such as macOS's `$TMPDIR`. Step locations and the manifest check ([AM1010](./error-codes.md#am1010)) name your files as they do with the default folder.

```bash
# two runs at once, one cache folder, both pass
pnpm exec autometa run --standalone -g brew-buddy &
pnpm exec autometa run --standalone -g backoffice &
wait

# a cache folder in the OS temp folder
AUTOMETA_CACHE_DIR="$(mktemp -d)" pnpm exec autometa run --standalone
```

### Environment variables

| Variable | Effect |
| --- | --- |
| `AUTOMETA_TAGS` | Tag expression that overrides `test.tagFilter`. `--tags` takes precedence over it. See [Tag filtering](#tag-filtering). |
| `AUTOMETA_NO_EXCLUDE` | `1` or `true` drops `test.exclude` for the run, as `--no-exclude` does. `autometa run --no-exclude` sets it for the Vitest, Jest or Playwright process it starts. See [Excluding scenarios](#excluding-scenarios). |
| `CUCUMBER_FILTER_TAGS` | Same as `AUTOMETA_TAGS`, at lower precedence. Kept for parity with v0 and other Cucumber tooling. |
| `AUTOMETA_ENVIRONMENT` | Selects the config environment (profile). Wins over the config's own `environment(selector)` and loses to an explicit `environment` option. `-e` sets it for spawned native runners. See [Environments (profiles)](#environments-profiles). |
| `AUTOMETA_CONFIG` | Path of the config file, relative to the working folder or absolute. Used when there is no `-c`. The CLI sets it to the absolute path of the loaded config for spawned native runners. See [Config discovery and the project root](#config-discovery-and-the-project-root). |
| `AUTOMETA_PREFLIGHT` | Set to `0`, `false`, `no` or `off` to skip the [preflight](#the-preflight), as `--no-preflight` does. For one minor release. |
| `AUTOMETA_DRY_RUN` | Turns on a [dry run](#dry-run) when set to anything other than `0`, `false`, `no`, `off` or an empty string. `--dry-run` sets it to `1` for native runners. |
| `AUTOMETA_RETRIES` | How many times a scenario that fails is run again: a whole number, `0` or more. Wins over `test.retries`, and loses to `--retries`, which sets it to the same value for spawned native runners. Needs `test.timeout` ([AM1022](./error-codes.md#am1022)). A host you start yourself reads it too: `AUTOMETA_RETRIES=1 pnpm vitest run`. See [A scenario that fails now and then](../../how-to/running/flaky-scenarios.md). |
| `AUTOMETA_REPEAT` | How many times each scenario is run: a whole number, `1` or more. Wins over `test.repeat`, and loses to `--repeat`, which sets it to the same value for spawned native runners. Needs `test.timeout` when above `1` ([AM1022](./error-codes.md#am1022)). A host you start yourself reads it too: `AUTOMETA_REPEAT=5 pnpm vitest run`. See [Run a scenario many times](../../how-to/running/repeat-runs.md). |
| `AUTOMETA_WORKERS` | How many worker processes the standalone runtime runs feature files on: a whole number, `1` or more, or `auto`. Wins over `test.workers`, and loses to `--workers`. A value that is not a number of workers is [AM1024](./error-codes.md#am1024). Under a native runner it does nothing and says so with [AM3504](./error-codes.md#am3504). See [Workers](#workers). |
| `AUTOMETA_RUN_ID` | The run's id (`run.id` in a suite): 8 to 32 lower-case letters and digits. `autometa run` makes one for each run (13 characters from 64 random bits) when this is not set, writes it as the `id` of `testRunStarted` in the Messages stream, and hands it to every worker and every native runner it starts. Set it to name a run on purpose, such as a CI build; two runs that share an id can make the same `unique.id()` values. Anything else is [AM2537](./error-codes.md#am2537), exit code `2`. See [Unique test data](../../how-to/steps-and-data/unique-test-data.md#where-the-run-id-comes-from). |
| `AUTOMETA_WORKER` | The number of the process in the run (`run.worker`): a whole number, `0` or more. The standalone runtime sets it in each worker it forks (from `1`, and a new number, above the worker count, for a worker that replaces one that ended); you do not set it. Where it is not set, `run.worker` is read from the host's own worker variable (`TEST_WORKER_INDEX`, `VITEST_WORKER_ID`, `JEST_WORKER_ID`), and is `0` when there is none. A value that is not a whole number is [AM2537](./error-codes.md#am2537). |
| `AUTOMETA_MANIFEST` | Project manifest for a runner to read. `autometa run` sets it to the manifest it wrote; a value you set is left alone. See [The project manifest](#the-project-manifest). |
| `AUTOMETA_FEATURES` | Path of a JSON file that lists the absolute feature file paths for the Playwright loader to run (it reads the file once per process); it imports every other feature as an empty module. `autometa run` sets it when you name features, groups or modules under the Playwright runner. Unset, every feature a spec file imports runs. A file that cannot be read or is not a list stops loading with [AM1020](./error-codes.md#am1020). See [Playwright](#playwright). |
| `AUTOMETA_CACHE_DIR` | Cache directory for compiled modules and manifests. A relative value resolves against the config's folder. It can be outside the project: your files still import the project's packages. See [Cache directory configuration](#cache-directory-configuration). |
| `AUTOMETA_HOME` | Base directory; the cache is written to its `cache/` subfolder. |
| `AUTOMETA_WATCH` | Internal. The message the [watch supervisor](#watch-mode) gives each run it starts: what changed, as JSON. Do not set it. |
| `AUTOMETA_WATCH_SESSION` | Internal. The id of the watch a run belongs to, which names the folder under `<cache dir>/watch/` where the watch keeps what each file affected. Set by the supervisor; do not set it. |

All of them work with the standalone runtime and when you invoke Vitest, Jest or Playwright directly.

---

## JSON documents

`autometa verify`, `autometa steps`, `autometa list` and `autometa env check` can print a JSON document. All four start it the same way. A script reads `ok`, then `diagnostics`, and only then the fields the command adds.

`autometa run` prints no document: it has no `--json`, and its `--format messages[:path]` writes a report file, not a document on standard output. A feature path that does not exist is [AM1207](./error-codes.md#am1207) for `run`, `steps` and `verify` alike, with exit code `2`. `steps` and `verify` print it in `diagnostics` under `--json`; `run` prints it on standard error.

A command that prints a document prints one on standard output for **every** exit code the command itself sets, including `2` and `3`. Under `--json` (or `--format json` on `list`) nothing is written to standard error for a config, selection or load error: the error is in `diagnostics`. Two errors stay text on standard error: an error of the argument parser (an unknown option, a missing argument), which stops the command before it starts, and an unexpected error (a bug, exit code `1`).

| Field | Type | Meaning |
| --- | --- | --- |
| `schema` | string | `autometa.<command>/v1`. It changes only when a field is removed or changes meaning. 1.0 has not shipped, so the four documents' fields can still change within `v1` until it does; from 1.0 a field is only removed in a new version. |
| `autometaVersion` | string | The release the project is on, as `autometa --version` prints it: the installed `@autometa/autometa`'s version, or `@autometa/cli`'s where that is not installed. |
| `ok` | boolean | `exitCode === 0`. |
| `exitCode` | number | The code the process exits with. |
| `profile` | string or `null` | The profile in effect. `null` when the project did not load. |
| `tags` | string or `null` | The tag expression in effect (`-t`, the environment variables or `test.tagFilter`), or `null`. With a [`test.exclude`](#excluding-scenarios) it is the two joined, `(<selection>) and not (<exclude>)`. |
| `selection` | object | What was asked for, as typed: `{ groups, modules, paths }`, with paths relative to the project root. `verify` adds `changed`. `list` takes no paths, so its `paths` is always `[]`. |
| `diagnostics` | array | Every error and warning, in one shape, sorted by file, line, code and message (`verify`: by stage first) and numbered. |

A diagnostic is:

| Field | Meaning |
| --- | --- |
| `id` | `d1`, `d2`, ... Stable within one document. |
| `code` | An [error code](./error-codes.md), `AM####`. |
| `severity` | `"error"` or `"warning"`. Information is never in `diagnostics`. |
| `message` | One line. |
| `location` | `{ file, line?, column? }`, relative to the project root with forward slashes. Absent when the finding is about no file. |
| `scope` | The node the finding is about, for example `back-office/refunds`. |
| `details` | What a tool needs without parsing the message: `step`, `candidates` (definitions), `detail`, `key`, `suggestion`, `reason`. |

`verify` adds `stage` and `fixes` to each diagnostic. After the head come the command's own fields: `rev`, `stages`, `counts` and `next` for `verify`; `wholeProject`, `counts`, `unused`, `limits` and `unchecked` for `steps`; the groups, modules, features and shards for `list`; `status`, `files`, `notices`, `counts` and `nodes` for `env check`. They are present when the command produced its result. A command that was stopped by a config, selection or load error (exit code `2` or `3`) prints the head with the error in `diagnostics` and none of its own fields, with `profile` and `tags` `null` and an empty `selection`. `verify` is the one exception: it always has `stages`, because a project that does not load is its `parse` stage failing.

```bash
autometa steps --json -g nope
```

```json
{
  "schema": "autometa.steps/v1",
  "autometaVersion": "1.0.0-rc.8",
  "ok": false,
  "exitCode": 2,
  "profile": null,
  "tags": null,
  "selection": {
    "groups": [],
    "modules": [],
    "paths": []
  },
  "diagnostics": [
    {
      "id": "d1",
      "code": "AM1201",
      "severity": "error",
      "message": "Unknown group \"nope\" in -g. Available groups: back-office, shop.",
      "scope": "nope"
    }
  ]
}
```

### `counts`

`verify` and `steps` print `counts` with the same keys, in the same order, and the same meaning: `features`, `scenarios`, `steps` and `resolved` come from the plan, and `undefined`, `ambiguous`, `outOfScope` and `stepData` are the number of diagnostics of those kinds in the same document ([AM2101](./error-codes.md#am2101); [AM2102](./error-codes.md#am2102); [AM2103](./error-codes.md#am2103) and [AM2104](./error-codes.md#am2104); [AM2301](./error-codes.md#am2301) to [AM2304](./error-codes.md#am2304), [AM2309](./error-codes.md#am2309) and [AM2312](./error-codes.md#am2312)). A count can never disagree with the list it counts. `steps` adds `definitions`, `unused` and `warnings`.

### Reading the three the same way

```bash
# did it pass?
autometa steps --json | jq '.ok'

# every error, as file:line, code and message, whichever command printed it
autometa verify --json | jq -r '.diagnostics[] | select(.severity == "error") | "\(.location.file):\(.location.line // 0) \(.code) \(.message)"'

# the undefined steps (the `undefined[]` list of an earlier release)
autometa steps --json | jq -r '.diagnostics[] | select(.code == "AM2101") | "\(.location.file):\(.location.line) \(.details.step)"'
```

`rev` is not in the head. `verify` hashes every file for it and `steps` and `list` do not, so one name would carry two values for the same project. It can join the head when the three load the same way.

`--format github-matrix` on `list` is not an Autometa document: it prints a matrix on standard output, or nothing, with the error on standard error.

---

## `autometa perf`

Runs the scenarios tagged `@perf` as a load: many iterations, on many virtual users at once, against the origins the environment lists in `perf.targets` and nowhere else. It prints how long each scenario, step and HTTP call took, and how many failed. [Run your suite as a load test](../../how-to/running/run-a-load-test.md) walks through it.

```bash
autometa perf -e <environment> [paths...] [options]
```

`perf` runs in this process on the standalone runtime, whatever `runner` the config names. It loads the config, the step files and the features as `autometa run --standalone` does, then:

1. Checks that the environment declares `perf` ([AM3603](./error-codes.md#am3603)), that the model keeps within its limits ([AM3602](./error-codes.md#am3602)), that at least one scenario is tagged for the load ([AM3605](./error-codes.md#am3605)), that with `perf.groups` each of those is selected by one group ([AM3610](./error-codes.md#am3610)), that `perf.periods` neither overlap nor pass the load's planned end ([AM3611](./error-codes.md#am3611)), and that every threshold names a scenario, step or period the load has ([AM3606](./error-codes.md#am3606)).
2. Prints the environment, its targets, the model or [each group](../../how-to/running/scale-a-load-test.md#give-groups-of-scenarios-a-model-each), the [periods](../../how-to/running/scale-a-load-test.md#compare-periods) when it declares any, the limits and the mix.
3. Runs each suite's `BeforeAll` hooks, then each scenario once, untimed. If one fails, the load does not start. Then, with `perf.warmUp`, the model runs that long unmeasured.
4. Runs the load, refusing any request through `fetch` or Autometa's clients to an origin `perf.targets` does not list ([AM3601](./error-codes.md#am3601); [what is and is not checked](../../how-to/running/scale-a-load-test.md#what-the-target-guard-covers)).
5. Runs the `AfterAll` hooks, prints the figures, and judges the thresholds (exit code `8` when one fails).

A scenario is in the load when it or its feature carries `@perf` or any `@perf:` tag. `@perf:weight=N` sets its share of the mix (default 1, [AM3604](./error-codes.md#am3604) for a weight that is not a number above 0), and an outline's weight is shared by its rows. This is the command's own rule and not a tag expression: `-t` and `test.tagFilter` narrow the load further, and nothing widens it.

### Options

| Option | Description |
| --- | --- |
| `[paths...]` | Feature files, folders or globs to take the load's scenarios from. Default: the whole project. |
| `-e, --environment <name>` | The environment whose `perf` block declares the load. Required in practice: `default` cannot declare one. |
| `-c, --config <path>` | The config file, as for `run`. |
| `-t, --tags <expression>` | Narrows the load further. |
| `-g, --group <group>`, `-m, --module <module>` | Narrow the modules, as for `run`. |
| `--vus <n>` | A closed model's virtual users, or an open model's `maxVus`. |
| `--rate <n>` | An open model's arrivals a second, held steady. Replaces its `stages`. |
| `--duration <duration>` | How long the load runs, a [duration](./configuration.md#durations-under-perf) with its unit: `30s`, `5m`, `1m30s`. A closed model runs for it in place of `iterations`. |
| `--iterations <n>` | A closed model's iterations for each virtual user, in place of `duration`. |
| `--seed <n>` | The seed the mix is picked with. Default: 1, so two loads of a suite run the same sequence. |
| `--workers <n>` | How many processes carry the load. Default: 1, this process. Each [worker](../../how-to/running/scale-a-load-test.md#carry-more-users-with-workers) drives its share of the model with its own clock; the figures and the thresholds are of the whole load. No more workers than virtual users ([AM3607](./error-codes.md#am3607)). |
| `--record-assertions` | Every iteration records its assertions, so the examples list what each step asserted, as [`perf.assertionRecords: "all"`](./configuration.md#perf) does, whatever the config says. For debugging: latencies include the cost. |
| `--format messages[:path]` | Writes the load's [Messages stream](./messages.md), by default to `reports/run.ndjson`; the path is relative to the folder you run from, as for `run`: the head and the [run record](./messages.md#the-run-record) as any run writes them, then the warm-up iteration of each scenario as its test cases, with their ordinary results (a smoke failure shows with its steps), then the load-summary record as an attachment of the test run, then `testRunFinished`, `success: false` when a threshold failed or the load was stopped. The load's iterations are never test cases. Once only. |
| `--format json:<path>` | Writes the [load-summary record](./messages.md#autometa-media-types) to the path, relative to the folder you run from: each group's model as run, a latency histogram per scenario, step and HTTP operation, the error groups and each threshold's outcome, redacted. Written when the load ran, whether it passed or not; not when it did not start. Repeatable. Any other format is refused before the load starts. |
| `--dry-run` | Print the environment, model, limits and mix, and send nothing. |

An override that does not fit the model is a usage error with exit code 2: `--rate` on a closed model, `--iterations` on an open one, or `--duration` alone on an open model with `stages`. With `perf.groups`, all four of `--vus`, `--rate`, `--duration` and `--iterations` are: each group's model is its own. `test.retries` and `test.repeat` do not apply: each iteration runs once, and the command says so when the config sets them.

### Exit codes

| Code | When |
| --- | --- |
| `0` | The load ran its course. |
| `1` | A scenario failed its untimed run, a feature could not be loaded, or, while every threshold held, the load did not run its course: a worker ended before its share was done ([AM3608](./error-codes.md#am3608)), or a closed model that counts iterations reached `perf.limits.duration`. |
| `2` | A usage error, AM3601 to AM3607, AM3610 or AM3611. |
| `8` | A threshold failed: the load ran, and a bound on it was not met. With none declared, the run's error rate must stay below 1%. |
| `130` | Stopped with Ctrl-C: no iteration starts after it, those running end, and the figures so far are printed. |

## `autometa list`

Lists the groups and modules of a project, as text for people or as JSON for CI. The config is the single source of truth for how a suite splits into parallel jobs: a CI pipeline reads this listing, so adding a group to `autometa.config.ts` adds a job without editing the workflow.

```bash
autometa list [options]
```

`list` loads the project the same way `autometa run` does (it uses the same project model as [`@autometa/project`](../../concepts/for-tool-authors/project-api.md)), so the names it prints are the ones `-g` and `-m` accept, and `-c`, `-e`, `-g`, `-m` and `-t` mean what they mean for a run. It never runs a step or imports a step file.

### Options

| Option | Description |
| --- | --- |
| `--groups` | List groups. |
| `--modules` | List modules, submodules included. With neither `--groups` nor `--modules`, both are listed. |
| `--json` | Print JSON ([schema `autometa.list/v1`](#the-json-listing), with the [head](#json-documents) every command's document has). The same as `--format json`. |
| `--format <format>` | `text` (default), `json`, or `github-matrix` (see [Job matrices](#job-matrices)). |
| `--features` | List feature files, each with the scenarios it would run. |
| `--shards <count>` | Split the feature files into this many [shards](#shards) of about the same number of scenarios. Implies `--features`. |
| `--by <granularity>` | With `--format github-matrix`: `group` (default), `module`, or `feature` (one job per feature file). With `text` or `json`, only `feature` is accepted, and it means `--features`. |
| `-c, --config <path>` | The config file, as for `run`. |
| `-e, --environment <name>` | The profile, as for `run`. |
| `-t, --tags <expression>` | A tag expression. Without it the listing uses `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter`, as a run does. |
| `--no-exclude` | Count the scenarios `test.exclude` keeps out of a run. Without it the counts leave them out and the listing names the exclusion: a line `Excluding @wip (test.exclude)` in the text, an `exclude` key in the JSON. See [Excluding scenarios](#excluding-scenarios). |
| `-g, --group <group>` | Only list these groups. Repeatable. |
| `-m, --module <module>` | Only list these modules (by id or unambiguous suffix). Repeatable. |

### Text output

```bash
autometa list --groups --modules
```

```text
Profile: default

Groups:
  api  2 features, 3 scenarios
  back-office  1 feature, 1 scenario
  web  1 feature, 1 scenario

Modules:
  api/orders  1 feature, 1 scenario
  api/products  1 feature, 2 scenarios
  back-office/users  1 feature, 1 scenario
  web/checkout  1 feature, 1 scenario
```

Counts are the features and scenarios that would run: scenarios the tag expression removes are not counted, and a group or module with nothing left reads `nothing to run`. A group's counts include its modules, and a module's include its submodules. Features that belong to no group are shown on a last line, `Outside any group`.

### Skipped scenarios are left out

What [`test.skipTag`](#skipping-with-skip) skips (`@skip` by default) is not work, so no count, matrix or shard includes it, and a feature with nothing else is not listed. The listing says how many it left out, once:

```bash
autometa list
# Profile: default
# 3 scenarios left out: test.skipTag "@skip" skips them
# ...
```

Under `--json` this is `"skipped": { "skipTag": "@skip", "scenarios": 3 }`, absent when nothing was left out. With `--format github-matrix` the line goes to stderr, so stdout stays the matrix. An outline counts as skipped when every Examples block the tags keep is skipped; one with only some of its blocks tagged is still counted, with all of its rows weighed in a shard.

### The JSON listing

```bash
autometa list --groups --modules --json
```

```json
{
  "schema": "autometa.list/v1",
  "autometaVersion": "1.0.0-rc.8",
  "ok": true,
  "exitCode": 0,
  "profile": "default",
  "tags": null,
  "selection": { "groups": [], "modules": [], "paths": [] },
  "diagnostics": [],
  "groups": [
    {
      "name": "api",
      "modules": ["orders", "products"],
      "features": 2,
      "scenarios": 3,
      "empty": false,
      "args": ["-g", "api"],
      "command": "autometa run -g api"
    }
  ],
  "modules": [
    {
      "id": "api/products",
      "group": "api",
      "module": "products",
      "features": 1,
      "scenarios": 2,
      "empty": false,
      "args": ["-g", "api", "-m", "api/products"],
      "command": "autometa run -g api -m api/products"
    }
  ],
  "root": { "features": 0, "scenarios": 0, "empty": true }
}
```

The output is stable: the same project prints the same bytes, so a CI step can diff it or cache on it. Groups are sorted by name and modules by id, keys are always in the order below, and no absolute path appears.

| Field | Meaning |
| --- | --- |
| `schema`, `autometaVersion`, `ok`, `exitCode` | The [head](#json-documents). A listing that was printed is `ok: true` with exit code `0`. |
| `profile` | The profile in effect: `-e`, `AUTOMETA_ENVIRONMENT`, the config's selector, or `default`. |
| `tags` | The tag expression the counts use, or `null` when none applies. |
| `selection` | `{ groups, modules, paths }`: the `-g` and `-m` you typed. `paths` is always `[]`, because `list` takes no paths. |
| `diagnostics` | The warnings the listing met (the model's own). Under `--json` they are here and not on standard error; for `text` and `github-matrix` they stay on standard error. An empty selection ([AM1204](./error-codes.md#am1204), [AM1205](./error-codes.md#am1205)) is a normal answer for a listing and is not reported. |
| `groups` | Present unless the listing was asked for modules only (`--modules` without `--groups`). Sorted by `name`. |
| `groups[].name` | The group, as `-g` takes it. |
| `groups[].modules` | The group's modules as paths inside it (`orders`, `orders/cancellations`), sorted. |
| `modules` | Present unless the listing was asked for groups only. Sorted by `id`. |
| `modules[].id` | `<group>/<module path>`, as `-m` takes it. Always unambiguous, unlike a bare module name. |
| `modules[].group`, `modules[].module` | The two halves of `id`. |
| `modules[].parent` | The enclosing module's id. Absent on a top-level module. |
| `features`, `scenarios` | Features with at least one kept scenario, and kept scenarios (an outline counts once). |
| `empty` | `true` when `scenarios` is `0`: nothing would run. |
| `args` | The arguments after `autometa run` that run exactly this group or module. They repeat the `-c`, `-e` and `-t` you gave to `list`, so a job reproduces the listing without rebuilding the command. Environment variables are not repeated: the job has its own. |
| `command` | `args` as one shell-quoted command, `autometa run ...`. |
| `features` (the list) | Present with `--features`, `--by feature` or `--shards`. One entry per feature file with something to run, sorted by `path`: `path`, `node` (the group, module or `root` that owns it), `scenarios`, `weight`, `args`, `command`. |
| `features[].path` | The file as `autometa run` takes it on its command line: relative to the folder you ran `list` in, with forward slashes. |
| `features[].weight` | What shards balance: the kept scenarios, with an outline counting once per example row. |
| `shards` | Present with `--shards`. See [Shards](#shards). |
| `root` | The counts for features outside every group and module. `-g` and `-m` cannot select these, so no matrix includes them. |

`-g` and `-m` narrow the listing. `-m api/products` lists the `api` group holding only that module, and the group's `args` carry the same `-m` (`-g api -m api/products`), so its job runs what the listing counted and not the group's other modules. A module selected below an unselected parent (`-m api/orders/items`) still counts towards its group and gets its own job in a `--by module` matrix.

A tag on an `Examples` block counts: with `-t @smoke`, an outline is kept when any one of its Examples blocks is tagged `@smoke` (or the outline itself is), as `autometa run` does, so its group or module is not dropped from the matrix. The same holds for the checks: `autometa steps`, `autometa verify` and the preflight of `autometa run` resolve only the rows of the blocks that run, so a `@wip` row whose step nothing defines is not reported under `-t @smoke`, and a step only that row uses is not called unused.

### Job matrices

`--format github-matrix` prints a ready-made `strategy.matrix`, one line of JSON:

```bash
autometa list --format github-matrix
```

```json
{"include":[{"name":"api","group":"api","args":"-g api"},{"name":"back-office","group":"back-office","args":"-g back-office"},{"name":"web","group":"web","args":"-g web"}]}
```

`--by module` makes one job per top-level module instead, each with a `module` entry; a module's job already runs its submodules, so submodules get no job of their own:

```bash
autometa list --format github-matrix --by module
```

```json
{"include":[{"name":"api/orders","group":"api","module":"api/orders","args":"-g api -m api/orders"},{"name":"api/products","group":"api","module":"api/products","args":"-g api -m api/products"},{"name":"back-office/users","group":"back-office","module":"back-office/users","args":"-g back-office -m back-office/users"}]}
```

Anything with no scenarios to run is left out of a matrix. With `AUTOMETA_TAGS=@smoke` (or `-t @smoke`), a group with no `@smoke` scenario produces no job, so CI never starts a job that runs nothing. An empty matrix (`{"include":[]}`) is a problem for GitHub Actions, which rejects it; see the `if:` guard in the example below.

`--by feature` makes one job per feature file. Each job has the `feature` path, its `group` (left out for a feature outside every group), the `scenarios` it runs, and `args`, which are the shared flags followed by the file:

```bash
autometa list --format github-matrix --by feature
```

```json
{"include":[{"name":"features/health.feature","feature":"features/health.feature","scenarios":1,"args":"features/health.feature"},{"name":"groups/billing/invoices/invoice.feature","group":"billing","feature":"groups/billing/invoices/invoice.feature","scenarios":2,"args":"groups/billing/invoices/invoice.feature"},{"name":"groups/orders/cancellations/refund.feature","group":"orders","feature":"groups/orders/cancellations/refund.feature","scenarios":3,"args":"groups/orders/cancellations/refund.feature"},{"name":"groups/orders/place.feature","group":"orders","feature":"groups/orders/place.feature","scenarios":4,"args":"groups/orders/place.feature"}]}
```

One job per file is only sensible for a small suite (GitHub allows 256 jobs per matrix). For a large one, use shards.

### Shards

`--shards N` splits the feature files into at most `N` jobs of about the same size, so the number of CI jobs is yours to choose and does not depend on how the suite is split into groups:

```bash
autometa list --format github-matrix --shards 3 -t "not @wip"
```

```json
{"include":[{"name":"shard 1/3","shard":1,"shards":3,"features":1,"scenarios":4,"args":"-t 'not @wip' groups/orders/place.feature"},{"name":"shard 2/3","shard":2,"shards":3,"features":1,"scenarios":3,"args":"-t 'not @wip' groups/orders/cancellations/refund.feature"},{"name":"shard 3/3","shard":3,"shards":3,"features":2,"scenarios":3,"args":"-t 'not @wip' features/health.feature groups/billing/invoices/invoice.feature"}]}
```

- **Balanced by work, not by file.** A feature weighs its kept scenarios, and an outline counts once per example row (only the rows of the Examples blocks the tag expression keeps), so a file with one outline of fifty rows is not mistaken for a light file. The tag expression applies first: a feature with no scenario left is in no shard.
- **Deterministic.** The files are taken heaviest first (ties by path) and each goes to the lightest shard so far (ties to the lowest number). The same project and flags always give the same shards, whatever order the files are found in. Adding a feature changes only the shards its weight pushes the others past; it is a greedy split, not consistent hashing, so a few files may move.
- **No empty jobs.** With fewer features than shards you get one shard per feature; `shards` in each entry says how many there really are. With nothing to run the matrix is `{"include":[]}`; guard on it as in the [example below](#github-actions).
- **The jobs run files, not selections.** `args` ends with the feature paths, so the job is `autometa run <flags> <paths>`. `-g` and `-m` are not repeated: the paths already say what to run, and `run` uses explicit paths as they are. The flags you give to `list` (`-c`, `-e`, `-t`) are repeated. A file name with glob characters (`case[1].feature`) is written escaped in `args` (`case[[]1[]].feature`), because `run` reads every path as a glob (and Jest and Playwright read filters as regular expressions, so for those two `run` expands each argument the way it does everywhere else and passes every file it names as an anchored expression for exactly that file: `case+1.feature`, or `case[+]1.feature` and `case[[]1[]].feature` as written here for `case+1.feature` and `case[1].feature`, each select only themselves, also when you type them by hand; an argument that matches no file passes unchanged; Vitest and the standalone runtime expand globs themselves). Jest, Playwright and Vitest are started with Node from the runner's own entry file (found the way your project resolves the package), with the arguments as an array and no shell, so nothing rewrites a regular expression on the way; only when that file cannot be found does `run` fall back to the `.bin` command, through a shell on Windows; the plain name stays in `path` and `features`. A very large suite means a long argument; Linux allows 128 KB in one argument, which is a few thousand files.

The JSON form has the same data, with the files of each shard:

```bash
autometa list --json --shards 2
```

```json
{
  "schema": "autometa.list/v1",
  "autometaVersion": "1.0.0-rc.8",
  "ok": true,
  "exitCode": 0,
  "profile": "default",
  "tags": null,
  "selection": { "groups": [], "modules": [], "paths": [] },
  "diagnostics": [],
  "features": [
    { "path": "features/health.feature", "node": "root", "scenarios": 1, "weight": 1, "args": ["features/health.feature"], "command": "autometa run features/health.feature" }
  ],
  "shards": [
    {
      "shard": 1,
      "of": 2,
      "features": ["features/health.feature", "groups/orders/place.feature"],
      "scenarios": 5,
      "weight": 5,
      "args": ["features/health.feature", "groups/orders/place.feature"],
      "command": "autometa run features/health.feature groups/orders/place.feature"
    }
  ],
  "root": { "features": 1, "scenarios": 1, "empty": false }
}
```

(The `features` array is shortened here.) `--shards` leaves groups and modules out unless you also pass `--groups` or `--modules`.

A sharded workflow differs from the group one only in the plan step and the job name:

```yaml title=".github/workflows/e2e-sharded.yaml"
name: e2e-sharded

on: [push]

jobs:
  plan:
    runs-on: ubuntu-latest
    outputs:
      matrix: ${{ steps.matrix.outputs.matrix }}
      any: ${{ steps.matrix.outputs.any }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - id: matrix
        env:
          AUTOMETA_TAGS: "not @wip"
        run: |
          matrix="$(pnpm exec autometa list --format github-matrix --shards 4)"
          echo "matrix=$matrix" >> "$GITHUB_OUTPUT"
          echo "any=$(echo "$matrix" | jq '.include | length > 0')" >> "$GITHUB_OUTPUT"

  test:
    needs: plan
    if: needs.plan.outputs.any == 'true'
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}
    name: e2e (${{ matrix.name }}, ${{ matrix.scenarios }} scenarios)
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec autometa run ${{ matrix.args }}
        env:
          AUTOMETA_TAGS: "not @wip"
```

`--shards 4` gives four jobs however many groups there are. Change the number to trade job start-up cost against wall-clock time.

#### GitHub Actions

Plan the jobs in one step, then fan out with `fromJSON`:

```yaml title=".github/workflows/e2e.yaml"
name: e2e

on: [push]

jobs:
  plan:
    runs-on: ubuntu-latest
    outputs:
      matrix: ${{ steps.matrix.outputs.matrix }}
      any: ${{ steps.matrix.outputs.any }}
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - id: matrix
        env:
          AUTOMETA_TAGS: "not @wip"
        run: |
          matrix="$(pnpm exec autometa list --format github-matrix)"
          echo "matrix=$matrix" >> "$GITHUB_OUTPUT"
          echo "any=$(echo "$matrix" | jq '.include | length > 0')" >> "$GITHUB_OUTPUT"

  test:
    needs: plan
    if: needs.plan.outputs.any == 'true'
    runs-on: ubuntu-latest
    strategy:
      fail-fast: false
      matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}
    name: e2e (${{ matrix.name }})
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec autometa run ${{ matrix.args }}
        env:
          AUTOMETA_TAGS: "not @wip"
```

The jobs for the `api`, `back-office` and `web` groups are created from the config. Add a group to `autometa.config.ts` and the next run has a job for it. The tag expression is set in both places because the listing and the run each read their own environment.

To split by module instead, use `--by module`; the rest of the workflow is the same, since `matrix.args` and `matrix.name` are always present.

#### A plain shell loop

Without a matrix, the JSON listing works from any shell with `jq`:

```bash
# Run each group one after the other and keep going after a failure.
status=0
for group in $(pnpm exec autometa list --groups --json | jq -r '.groups[] | select(.empty | not) | .name'); do
  pnpm exec autometa run -g "$group" || status=1
done
exit $status
```

`command` is a ready-to-run line, so a job runner that takes whole commands can use it directly:

```bash
pnpm exec autometa list --groups --json | jq -r '.groups[] | select(.empty | not) | .command' | while read -r command; do
  echo "would run: $command"
done
```

Fan out to a pool of workers with `xargs`, one group per process:

```bash
pnpm exec autometa list --groups --json \
  | jq -r '.groups[] | select(.empty | not) | .name' \
  | xargs -P 3 -I{} pnpm exec autometa run -g {}
```

### Exit codes and errors

| Result | Exit code |
| --- | --- |
| The listing was printed (even when every count is zero) | `0` |
| An unknown group in `-g` ([AM1201](./error-codes.md#am1201)), an unknown module in `-m` ([AM1202](./error-codes.md#am1202)), an ambiguous module suffix ([AM1203](./error-codes.md#am1203)), an invalid tag expression ([AM1206](./error-codes.md#am1206)), a missing config ([AM1001](./error-codes.md#am1001)), an unknown config key ([AM1004](./error-codes.md#am1004)), or an option that cannot be used, such as an unknown `--format` or a bad `--shards` ([AM1016](./error-codes.md#am1016)) | `2` |

For `text` and `github-matrix`, errors are printed to stderr and nothing is written to stdout, so `$(autometa list ...)` never captures half a document. Warnings also go to stderr. Under `--json` (or `--format json`) the error is a [document](#json-documents) on stdout instead, with the error in `diagnostics` and the exit code in `exitCode`, and nothing on stderr; the warnings are in `diagnostics` too. A selection that matches nothing is not an error for `list`: it prints empty counts.

```bash
autometa list -g billing
# AM1201 error: Unknown group "billing" in -g. Available groups: web, back-office, api.

autometa list --json -g billing
# {"schema": "autometa.list/v1", "ok": false, "exitCode": 2, "diagnostics": [{"code": "AM1201", ...}], ...}
```

### Known limitations

- Shards balance by scenario count, not by how long a scenario takes. Timing-based balancing needs a timings file from an earlier run and is not part of this command.
- There is no `autometa run --shard i/N`: the plan step (`list`) decides the split once and the jobs receive their files, so every job agrees on it even if the checkout differs.
- Only `github-matrix` is available as a matrix format. Other CI systems can build theirs from `--json`.
- The tag counts use the config's profile and the tag expression, but not step definitions: a scenario whose steps are undefined still counts. Use [`--dry-run`](#dry-run) to find those.

## `autometa steps`

Checks every step in the selected scenarios against the step definitions, without running anything, and reports what is undefined, ambiguous or defined out of scope, and which definitions nothing uses. It is the suite-wide version of the dry run, and it works on the same project model as `autometa run` and `autometa list`: the profile, the groups and modules, the tag filter and the scope rules are the ones a run uses. A guide with a worked project is [Check your steps](../../how-to/checking/check-your-steps.md).

```bash
autometa steps [paths...] [options]
```

`steps` loads the config, expands the roots, imports the event, support and step files (their top level runs, so the steps register; no scenario and no hook runs) and parses the features. The files are imported in [introspection mode](../../concepts/for-tool-authors/project-api.md#introspection-mode), the same as the [preflight](#the-preflight) of `autometa run`, so importing a step file cannot start a service: a connect, a spawn, a listen and a write outside the temp and cache folders are blocked, and each is reported as a warning ([AM1101](./error-codes.md#am1101) to [AM1105](./error-codes.md#am1105)) that names the file and line. A file that throws while it loads is [AM1109](./error-codes.md#am1109) and exits `3`, unless what it threw is a diagnostic of Autometa's own (a mapping with a mistyped key, say), which is reported under its own code, such as [AM4501](./error-codes.md#am4501), and also exits `3` (see [a diagnostic thrown while a file loads](./error-codes.md#a-diagnostic-thrown-while-a-file-loads)). So is a call to an Autometa API that needs a running scenario ([AM1108](./error-codes.md#am1108)). Each names the file; AM1109 and AM1108 show what it threw. The step files are loaded as TypeScript directly (with jiti), not through the `builder` options of the config and not through your runner, so a Vite alias or a path only the runner maps does not apply. A file that fails for that reason is [AM1110](./error-codes.md#am1110), a warning, not AM1109: the command does not stop, the file is listed under "Not checked" (JSON: `unchecked`), and undefined steps under the nodes it feeds are not reported.

### Options

| Option | Description |
| --- | --- |
| `[paths...]` | Feature files, folders or glob patterns to check, relative to the working folder, as `autometa run` takes them. Default: the whole project. |
| `--json` | Print JSON ([schema `autometa.steps/v1`](#the-json-report), with the [head](#json-documents) every command's document has). |
| `--strict` | A warning fails too (exit `4`). An undefined, ambiguous or out-of-scope step is exit `4` without it. Also makes an unknown config key an error ([AM1004](./error-codes.md#am1004)), as for `run`. |
| `-c, --config <path>` | The config file, as for `run`. |
| `-e, --environment <name>` | The profile, as for `run`. |
| `-t, --tags <expression>` | A tag expression: only matching scenarios are checked. Without it the check uses `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter`, as a run does. |
| `-g, --group <group>` | Only check these groups. Repeatable. |
| `-m, --module <module>` | Only check these modules (by id or unambiguous suffix). Repeatable. |

An unknown group or module is an error ([AM1201](./error-codes.md#am1201) to [AM1203](./error-codes.md#am1203)) and a tag expression that does not parse is [AM1206](./error-codes.md#am1206), both exit `2`.

### What it reports

| Finding | Code | Meaning |
| --- | --- | --- |
| Undefined | [AM2101](./error-codes.md#am2101) | a step with no definition anywhere in the project |
| Ambiguous | [AM2102](./error-codes.md#am2102) | a step that two or more definitions on the same node match; a run takes the first |
| Out of scope | [AM2103](./error-codes.md#am2103), [AM2104](./error-codes.md#am2104) | a definition matches, but on a node the feature does not see; AM2104 when it is in a sibling module |
| Unused | [AM2109](./error-codes.md#am2109) | a definition on a selected node that no scenario of the project uses |
| Warnings | [AM2106](./error-codes.md#am2106), [AM2107](./error-codes.md#am2107), and the model's own (an empty selection, [AM1205](./error-codes.md#am1205)) | an expression that does not compile, a definition written twice; each names the file and line of the definition |
| Loading warnings | [AM1101](./error-codes.md#am1101) to [AM1105](./error-codes.md#am1105) | a step, support or event file connected, read an environment variable, started a process, wrote a file or left a timer running while it was imported. Printed as in the preflight, one block per code with the files under it. They are warnings until 1.0, so `--strict` exits `4` |
| Not checked | none | a file that was stopped half-way (a blocked connect, say) may define steps nobody saw, so an undefined step under the nodes it feeds is left out. The text report lists the file under **Not checked** and JSON has it in `unchecked` |

Matching is the one a run uses: an `And`, `But` or `*` step matches a definition of any keyword; a definition on a more specific node (module over group over root) wins over a broader one and is not ambiguous; an outline step is checked once per example text; custom parameter types are the ones the runner registered. [`planProject`](../../concepts/for-tool-authors/project-api.md#planprojectmodel-options) has the rules in full.

Selection changes what is checked and reported, not what counts as used: unused is reported for the definitions on the selected nodes, and a scenario outside the selection still counts as a use.

### Text output

```text
Profile: default
Checked 8 steps in 2 scenarios against 8 step definitions.

Undefined steps (1)
  groups/back-office/refunds/refund.feature
    line 8  When the admin approves the refund
      AM2101: no definition matches; runs on "back-office/refunds"

Ambiguous steps (1)
  groups/shop/cart/cart.feature
    line 7  And a shopper arrives
      AM2102: matches 2 definitions on one node; a run takes the first
      - Given "a shopper arrives"  [shop]  groups/shop/autometa.steps.ts:6
      - Given "a {word} arrives"  [shop]  groups/shop/autometa.steps.ts:7

Steps defined out of scope (1)
  groups/back-office/refunds/refund.feature
    line 9  And a shopper arrives
      AM2103: runs on "back-office/refunds", which does not see:
      - Given "a shopper arrives"  [shop]  groups/shop/autometa.steps.ts:6
      - Given "a {word} arrives"  [shop]  groups/shop/autometa.steps.ts:7

Unused definitions (1)
  Given "the audit log is empty"  [back-office]  groups/back-office/autometa.steps.ts:7
```

Each kind of finding appears only when there is one. A project with nothing wrong prints three lines:

```text
Profile: default
Checked 7 steps in 2 scenarios against 7 step definitions.
No undefined, ambiguous or out-of-scope steps, and no unused definitions.
```

### The JSON report

`--json` prints one JSON document. The same project prints the same bytes: diagnostics are sorted by file and line, definitions by node and file, keys are always in this order, and no absolute path appears. A full example is in [Check your steps](../../how-to/checking/check-your-steps.md#json-for-tools).

| Field | Meaning |
| --- | --- |
| `schema`, `autometaVersion`, `ok`, `exitCode`, `profile`, `tags`, `selection`, `diagnostics` | The [head](#json-documents). `schema` is `autometa.steps/v1`. `ok` is `exitCode === 0`, so a document with an undefined step in it is `ok: false` with exit code `4`. |
| `wholeProject` | `false` when `-g`, `-m`, `-t` or a path narrowed the project. |
| `counts` | The [counts](#counts) `verify` prints, `features`, `scenarios`, `steps`, `resolved`, `undefined`, `ambiguous`, `outOfScope` and `stepData` (a Background step counts once for each scenario it runs in), then `definitions` in the project, `unused` and `warnings`. |
| `unused` | Definitions no scenario uses. |
| `limits` | What the check could not know, as sentences. Empty when it checked everything it can. |
| `unchecked` | Files that did not finish loading, `{ file, skipped }`: the undefined-step findings left out because of them. |

Every finding is a diagnostic, in the shape of the [head](#json-documents):

| Finding | `code` | `severity` | `location` | `scope` | `details` |
| --- | --- | --- | --- | --- | --- |
| Undefined | AM2101 | `error` | the feature and the step's line | the node the feature runs on | `step`: the step as written (for an outline, the example text that failed) |
| Ambiguous, out of scope | AM2102, AM2103, AM2104 | `error` | as above | as above | `step`, and `candidates`: the definitions, in the order a run tries them |
| A table or doc string that does not fit | AM2301 to AM2304, AM2309, AM2312 (suite tree) | `error` | as above | as above | `step`, and `definition` (the file and line of the one definition) |
| Warning | AM1101 to AM1105, AM2105 to AM2107, the model's own | `warning` | the file and line of the definition, or the feature | the node, when there is one | `detail`: what the file did, for example `127.0.0.1:5432` or `BASE_URL` |

A definition is `{ id, keyword, expression: { kind, source, flags? }, node, pack?, file?, line? }`. `id` is the model's step id, the same one a manifest uses.

The earlier `undefined[]`, `ambiguous[]`, `outOfScope[]`, `stepData[]` and `warnings[]` lists are gone: they were the same findings a second time. To read one kind, select on `code`:

```bash
pnpm exec autometa steps --json | jq '[.diagnostics[] | select(.code == "AM2101") | {file: .location.file, line: .location.line, step: .details.step}]'
```

When the command is stopped by a config, selection or load error, it prints the head with the error in `diagnostics` and none of the fields above, and nothing on standard error.

### Exit codes

| Exit code | Meaning |
| --- | --- |
| `0` | The report was printed, and it holds no error. A warning does not change it, unless `--strict` is given. |
| `2` | A usage or config error: no config ([AM1001](./error-codes.md#am1001)), an unknown config key under `--strict`, an unknown group or module, an invalid tag expression, a feature path that does not exist ([AM1207](./error-codes.md#am1207)), an unknown profile. Under `--json` the error is in `diagnostics`. |
| `3` | A step, support or event file threw while it loaded ([AM1109](./error-codes.md#am1109), or the code of the diagnostic it threw: [AM4501](./error-codes.md#am4501), say) or called an API that needs a running scenario ([AM1108](./error-codes.md#am1108)), or the config threw ([AM1002](./error-codes.md#am1002)). The message names the file. |
| `4` | The report holds an error: an undefined, ambiguous or out-of-scope step, or a table or doc string that does not fit its definition ([AM2101](./error-codes.md#am2101) to [AM2104](./error-codes.md#am2104), [AM2301](./error-codes.md#am2301) to [AM2304](./error-codes.md#am2304), [AM2309](./error-codes.md#am2309), [AM2312](./error-codes.md#am2312)). Under `--strict`, a warning too ([AM1101](./error-codes.md#am1101) to [AM1105](./error-codes.md#am1105) and the model's own). Unused definitions are information ([AM2109](./error-codes.md#am2109)) and never fail it. |

This is the rule [`autometa verify`](#autometa-verify) uses. Before this change `steps` exited `0` whatever it found unless `--strict` was given; a CI step that ran `autometa steps` without the flag passed on the thing it was added to catch. [`autometa run`](#the-preflight) is unchanged: its preflight reports a step finding and the run goes on, because the run is the gate.

### In CI

```yaml
- name: Check steps
  run: pnpm exec autometa steps --strict
```

A pull request that adds a feature step nothing defines, or a definition in the wrong group, fails here with the file and line, before any service is started, with or without `--strict`; `--strict` also fails on a warning. To fail on unused definitions too, read `counts.unused` from `--json`.

A feature glob that matches no file selects nothing (the report says so, [AM1205](./error-codes.md#am1205)); it no longer falls back to the whole project.

#### A step file that does something on import

```ts title="src/steps/orders.steps.ts"
import { Given } from "../suite";

// Wrong: this runs when the file is imported, on every `autometa steps` and every run.
export const baseUrl = process.env.ORDERS_URL;

Given("an order exists", () => {});
```

```text
Warnings (1)
  AM1102  A project file read an environment variable while Autometa was loading it (1)
    Read the variable in a hook or a step, where the profile is chosen.
      src/steps/orders.steps.ts:4  ORDERS_URL
```

## `autometa verify`

Verifies the project in stages, cheapest first, and stops at the first stage that fails: the one command that answers "is this right yet?", for a person, an agent and CI. It runs no scenario, calls no handler, hook or fixture and starts no service. A guide with worked examples, agent and CI use is [Verify your project](../../how-to/checking/verify-your-project.md).

`verify` reads no env value, with or without `-e`: whether a profile has the keys a node needs is a property of the machine, and [`autometa env check`](#autometa-env-check) answers it.

```bash
autometa verify [paths...] [options]
```

| Stage | What it proves | Built on |
| --- | --- | --- |
| `parse` | the config loads and its keys are known; every event, support and step file imports (in [introspection mode](../../concepts/for-tool-authors/project-api.md#introspection-mode), as `steps` does, with the detectors as warnings); every feature file parses; `-g`, `-m`, `-t` and the paths name something that exists; a selected feature on a config group or module with no node is a warning ([AM2532](./error-codes.md#am2532)); the [quarantine file](./quarantine.md), if there is one, is valid ([AM7001](./error-codes.md#am7001)); two scenarios of a feature that nothing tells apart are a warning ([AM2114](./error-codes.md#am2114)) | `loadProject` and `resolveLoadedProject` |
| `resolve` | every step of the verified scenarios binds to exactly one definition its feature's node can see: undefined ([AM2101](./error-codes.md#am2101)), ambiguous ([AM2102](./error-codes.md#am2102)) and out-of-scope ([AM2103](./error-codes.md#am2103), [AM2104](./error-codes.md#am2104)) steps are errors; on a suite tree, a step whose feature gives it a table or doc string its definition does not declare ([AM2302](./error-codes.md#am2302), [AM2309](./error-codes.md#am2309)), or lacks one it declares and does not make `.optional()` ([AM2301](./error-codes.md#am2301), [AM2309](./error-codes.md#am2309)), or writes a table header that does not fit the columns the definition declares ([AM2303](./error-codes.md#am2303), [AM2304](./error-codes.md#am2304), [AM2312](./error-codes.md#am2312)), is an error at the feature's line; [AM2105](./error-codes.md#am2105) to [AM2107](./error-codes.md#am2107) are warnings; a [quarantine](./quarantine.md) entry that has expired ([AM7002](./error-codes.md#am7002)) or names more than one scenario ([AM7004](./error-codes.md#am7004)) is an error, as is one `@id:` value on two scenarios ([AM2115](./error-codes.md#am2115)); one that names none ([AM7003](./error-codes.md#am7003)) and a `@failing` or `@fails` tag ([AM2402](./error-codes.md#am2402)) are warnings, as are a `@perf:` tag that performance mode does not read ([AM1028](./error-codes.md#am1028)); a perf weight that is not a number above 0 ([AM3604](./error-codes.md#am3604)) is an error and, from the command itself, an entry of `test.serial` that matches no feature file ([AM1027](./error-codes.md#am1027)) | [`planProject`](../../concepts/for-tool-authors/project-api.md#planprojectmodel-options), as `autometa steps` and the [preflight](#the-preflight) use it |
| `bind` | for every bound step, the parameter types of the step's own runner convert the arguments the feature gives (every example row of an outline), exactly as a run does before it calls the handler; a transform that throws or rejects is [AM2110](./error-codes.md#am2110) | the executor's argument conversion, and the live table |

A stage that did not run says why: `blocked-by:<stage>`. Without `--all-stages`, every stage after the first failing one is `blocked-by:` that stage. A warning does not fail a stage.

Not in this release: the `types`, `lint`, `guard` and `run` stages, machine-readable fixes, `--stages`, and a token-lean `--format agent`. The stage list is open, so each appears in `stages` when it exists. On a suite tree, `bind` converts with the parameter types of the feature's own node. It does not check hooks and fixtures yet: the current runner builds them per scenario. A suite tree's transformer never has the world, so one that reads it is reported.

### Options

| Option | Description |
| --- | --- |
| `[paths...]` | Feature files, folders or glob patterns to verify, relative to the working folder, as `autometa run` takes them. Default: the whole project. |
| `--json` | Print JSON ([schema `autometa.verify/v1`](#the-verify-json-report), with the [head](#json-documents) every command's document has). |
| `--strict` | A warning fails too (exit `4`). Also makes an unknown config key an error ([AM1004](./error-codes.md#am1004)), as for `run`. |
| `--changed` | Verify only the features reached by the files git reports as changed against `HEAD`, plus untracked files that are not ignored. |
| `--since <ref>` | As `--changed`, against a branch, tag or commit. The comparison is with the merge base of `<ref>` and `HEAD`, so `--since origin/main` is what changed on this branch. Implies `--changed`. |
| `--all-stages` | Run the later stages even when an earlier one failed. A stage whose input was not produced (the project did not load, or the selection is wrong) is still `blocked-by:parse`. |
| `-c, --config <path>` | The config file, as for `run`. |
| `-e, --environment <name>` | The profile, as for `run`. |
| `-t, --tags <expression>` | A tag expression: only matching scenarios are verified. Without it `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter` applies, as for a run. |
| `-g, --group <group>` | Only verify these groups. Repeatable. |
| `-m, --module <module>` | Only verify these modules (by id or unambiguous suffix). Repeatable. |

### `--changed`: which features a change reaches

The project is always loaded whole, because a step file anywhere may define what a feature uses. `--changed` narrows `resolve` and `bind` to the features the changed files reach, among those the other options select:

| Changed file | Features verified |
| --- | --- |
| a feature file | that feature |
| a step file | every feature with a scenario that binds to, is ambiguous between, or matches out of scope (and so cannot see) one of its definitions; every feature under a node the file feeds that still has an undefined step; and every feature under that node with a step bound to a broader node's definition (a definition removed from the file may have overridden it, and leaves no id to find); and the features of every file that imports it (their definitions and hooks). A step file that registers nothing (no definition, no hook) and that no file imports reaches every feature the other options select, because there is no telling what it registered before |
| a deleted step file | every feature the file's node feeds |
| the config file, the [quarantine file](./quarantine.md), a support file or an event file | every feature the other options select |
| any other `.ts` or `.js` file | the features that use anything defined in it or in any file that imports it, directly or through other files, by the import graph of the bundle (esbuild reads the files in memory; nothing is written). A file that none of them imports reaches no feature, and `selection.changed.notes` says so. When the files do not bundle, the graph cannot be built, and every feature the other options select is verified, with a note that says why |
| anything else (documentation, data) | none |

When no feature is reached, `resolve` and `bind` pass with nothing to check and the text says so. Outside a git work tree, with a ref that does not exist, or in a repository with no commits and no `--since`, the command stops with [AM1017](./error-codes.md#am1017) (exit `2`).

### Text output

```text
Profile: default
Changed since HEAD: 1 file, reaching 1 feature.

  parse    ok       396 ms
  resolve  failed   13 ms     1 finding
  bind     skipped  blocked-by:resolve

Undefined steps (1)
  groups/shop/cart/cart.feature
    line 11  And the cart is empty
      AM2101: no definition matches; runs on "shop/cart"

Checked 5 steps in 2 scenarios across 1 feature.
Not ok (exit 4).
Rerun: autometa verify --changed
rev b06472447755
```

The stage table comes first, then the findings of each stage in the block style `autometa steps` and the preflight print (a section appears only when it has findings), then notes (what a stage could not check), a closing line and the command that repeats the run.

### The verify JSON report

`--json` prints one JSON document on standard output for every exit code, including `2` and `3`: a project that could not load is a failed `parse` stage with its findings. It starts with the [head](#json-documents) `steps` and `list` print too (`schema`, `autometaVersion`, `ok`, `exitCode`, `profile`, `tags`, `selection` and `diagnostics`), then `rev`, `stages`, `counts` and `next`.

| Field | Meaning |
| --- | --- |
| `schema`, `autometaVersion` | `autometa.verify/v1`, and the [release](#json-documents). |
| `ok`, `exitCode` | `ok` is `exitCode === 0`. |
| `profile`, `tags` | The profile and the tag expression in effect. `profile` is `null` when the project did not load. |
| `selection` | `{ groups, modules, paths, changed }`: what was typed. `changed` is `null`, or `{ since, files, features, notes }`: the git ref, the changed files under the project root, the features they reach, and why more or fewer were verified. All paths are relative to the project root. |
| `diagnostics` | Findings of every stage, sorted by stage, file and line, each `{ id, stage, code, severity, message, location?, scope?, details?, fixes }`: the [head's diagnostic](#json-documents) with the `stage` that found it and `fixes`, which is always `[]` for now. `details` holds what a tool needs without parsing the message: `step`, `candidates` (definitions, as in the [steps report](#the-json-report)), `reason`, `detail`, `key`, `suggestion`, and for the quarantine file's findings ([AM7001](./error-codes.md#am7001) to [AM7004](./error-codes.md#am7004)) `entry`, the index of the entry in `entries`, with `location.file` the file. |
| `rev` | The project model's revision: a hash of the config file, the profile, the selection typed on the command line, every feature file and every step, support and event file. It changes when any of them does, so a tool can tell that what it read is stale. `--changed` does not change it. `null` when the project could not be loaded. |
| `stages` | One entry per stage that exists: `{ name, ok, ms }` with `diagnostics` (the number of findings, warnings included) when there are any and `notes` (sentences about what the stage could not check) when there are any, or `{ name, skipped: "blocked-by:<stage>" }`. |
| `counts` | The [counts](#counts) of the verified set: `{ features, scenarios, steps, resolved, undefined, ambiguous, outOfScope, stepData }`. `undefined`, `ambiguous`, `outOfScope` and `stepData` are the number of diagnostics of those kinds in this document. |
| `next` | `[]` when `ok`, else `[{ "do": "rerun", "argv": [...] }]`: the command that repeats the run with the options as typed, as an argument array, never a shell string. |

### Exit codes

| Exit code | Meaning |
| --- | --- |
| `0` | every stage that ran passed (a warning does not fail, unless `--strict`). |
| `2` | A usage or config error: no config ([AM1001](./error-codes.md#am1001)), an unknown config key under `--strict`, an unknown group or module, an invalid tag expression ([AM1206](./error-codes.md#am1206)), a feature path that does not exist ([AM1207](./error-codes.md#am1207)), a feature that does not parse ([AM2111](./error-codes.md#am2111)), a `--changed` git cannot answer ([AM1017](./error-codes.md#am1017)), a quarantine file that is not valid ([AM7001](./error-codes.md#am7001)). |
| `3` | A step, support or event file threw while it loaded ([AM1109](./error-codes.md#am1109), or the code of the diagnostic it threw: [AM4501](./error-codes.md#am4501), say) or called an API that needs a running scenario ([AM1108](./error-codes.md#am1108)), or the config threw ([AM1002](./error-codes.md#am1002)). 3 outranks 2. |
| `4` | `resolve` or `bind` found an error (an undefined, ambiguous or out-of-scope step, a quarantine entry that has expired or is ambiguous, a conversion that throws), or `--strict` met a warning. [`autometa steps`](#autometa-steps) exits the same way for the errors it finds: a finding fails the command without `--strict`, because the commands exist to say whether the project is right. |

### In CI

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0 # --since needs the base branch's history
- name: Verify the project
  run: pnpm exec autometa verify --since origin/main --strict
```

## `autometa env check`

Says whether this machine, in this profile, has the [env](../../guide/suite-tree.md#environment) the selected scenarios need, before a run starts. It loads the project as [`autometa verify`](#autometa-verify) does (no scenario runs and no service is touched), reads the `.env` files and the process environment once for the profile, and asks, for each node a selected scenario runs on, the question the run asks when the node's first scenario starts. The answer is the same: the run and the check use one function, so they cannot disagree.

```bash
autometa env check [paths...] [options]
```

Three commands, three questions: `verify` asks whether the files are right, `env check` asks whether this machine can run this selection, and `run` runs it. `verify` never reads an env value, with or without `-e`, because its answer is a function of the checkout and must not change from one machine to the next. `autometa env` alone prints the help of the subcommands.

### What a node can be

| Status | What the run does with the node's scenarios |
| --- | --- |
| `ok` | Runs them: every `requires` from the root to the node is met, and the node's env resolves. |
| `pending` | Leaves them pending, as the run reports them, with the reason: a `requires` on the way is not met and `env.onMissing` is `skip` (the default). Nothing is wrong, so a pending node is not a finding. |
| `failed` | Fails them: a `requires` is not met and `env.onMissing` is `fail` ([AM2525](./error-codes.md#am2525)), or the requirements are met and a key is missing or does not parse ([AM2524](./error-codes.md#am2524)). |

`requires` is read before the node's own env, as in a run, so a key that is both required by the node and listed in its `requires` makes the node `pending`, not `failed`. A node a selected scenario does not run on is not read: with `-g public-api`, a missing key of the `back-office` group is not reported. A node of the config with no node in the tree is reported as its nearest ancestor that has one.

### Options

| Option | Description |
| --- | --- |
| `[paths...]` | Feature files, folders or glob patterns to check, relative to the working folder, as `autometa run` takes them. Default: the whole project. |
| `--json` | Print JSON ([schema `autometa.env-check/v1`](#the-env-check-json-document), with the [head](#json-documents) every command's document has). |
| `-c, --config <path>` | The config file, as for `run`. |
| `-e, --environment <name>` | The profile, as for `run`. It decides which `.env.<name>` files are read. |
| `-t, --tags <expression>` | A tag expression: only the scenarios it keeps are counted. Without it `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter` applies, as for a run. |
| `-g, --group <group>` | Only check these groups. Repeatable. |
| `-m, --module <module>` | Only check these modules. Repeatable. |

There is no `--quiet` (redirect the output) and no `--all` (a machine that was never given another profile's secrets would report them all).

### Exit codes

The exit code counts the scenarios that can run:

| Exit code | Status | Meaning |
| --- | --- | --- |
| `0` | `ok` | Every selected node is `ok`. A selection with no scenario is `ok`, and warns as `verify` does ([AM1204](./error-codes.md#am1204), [AM1205](./error-codes.md#am1205)). |
| `7` | `partial` | Some selected node is `ok` and some is not. |
| `78` | `unavailable` | No selected node is `ok`. |
| `2`, `3` | | The check could not start, with the code `verify` gives the same cause: a project that does not load, a profile the config does not define ([AM1005](./error-codes.md#am1005)), a feature path that does not exist ([AM1207](./error-codes.md#am1207)), a tag expression that does not parse ([AM1206](./error-codes.md#am1206)), a feature that does not parse ([AM2111](./error-codes.md#am2111)), a file that threw while it loaded ([AM1109](./error-codes.md#am1109), or the code of the diagnostic it threw, `3`), or a `.env` file that cannot be read ([AM2524](./error-codes.md#am2524) with the file and the line). |

Whether a node that cannot run is left pending or fails is the project's policy (`requires`, `env.onMissing`), and it is in the report, not in the exit code. A job that must not start when anything would fail checks the selection it needs and reads `counts.failed`, or takes exit code `0`.

### Text output

For the [cafe example](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), in a profile that has the loyalty key and not the gold card:

```bash
autometa env check -g loyalty
```

```text
Env for the profile "default": .env, the process environment

  ok       loyalty       2 scenarios
  pending  loyalty/gold  1 scenario
           requires env CAFE_GOLD_CARD, which the profile "default" does not set

partial: 2 of 3 scenarios can run; 1 would be pending.
```

Exit code `7`. Each node is a row, with the number of selected scenarios on it (an outline counts one per kept row of its Examples), and a node that is not `ok` says why in the words the run uses: the `requires` sentence, or the lines of [AM2524](./error-codes.md#am2524). A value is never printed: a secret that does not parse is described by its length, and a key that is missing is named. The pool's notices (a `.local` file skipped under `CI`) follow as `note:` lines. The last line is one of:

```text
ok: the env of every selected node is complete (23 scenarios).
partial: 18 of 23 scenarios can run; 1 would be pending and 4 would fail.
unavailable: none of the 5 selected scenarios can run; 1 would be pending and 4 would fail.
```

A key with a value that does not parse fails every node that sees it, and the check says where the value came from:

```bash
CAFE_URL=cafe autometa env check -g loyalty
```

```text
Env for the profile "default": .env, the process environment

  failed   loyalty       2 scenarios
           AM2524: invalid: CAFE_URL: expected a URL such as http://localhost:3005, got "cafe" (from process)
  pending  loyalty/gold  1 scenario
           requires env CAFE_GOLD_CARD, which the profile "default" does not set

unavailable: none of the 3 selected scenarios can run; 1 would be pending and 2 would fail.
```

Exit code `78`. `loyalty/gold` is pending, not failed: its `requires` is not met, and that is read first.

### The env-check JSON document

`--json` prints one document on standard output for every exit code the command sets. It starts with the [head](#json-documents), then `status`, `files`, `notices`, `counts` and `nodes`. A check that was stopped (exit code `2` or `3`) prints the head alone, with the error in `diagnostics`.

| Field | Meaning |
| --- | --- |
| `status` | `"ok"`, `"partial"` or `"unavailable"`. |
| `files` | The `.env` files that were read, in order, relative to the project root. The process environment is always read after them. |
| `notices` | The pool's one-line notices. |
| `counts` | `{ scenarios, runnable, pending, failed }`: the selected scenarios, and how many sit on a node that is `ok`, `pending` or `failed`. A scenario that `test.skipTag` skips is not one of them: no run reads an env for it. |
| `nodes` | One entry per node a selected scenario runs on, the root first and then by id: `{ node, status, scenarios, unmet?, missing, invalid }`. `unmet` is the requirement as a sentence (it names the node when an ancestor's `requires` is the one that is not met). `missing` lists the keys no layer sets. `invalid` lists `{ key, message }`, with no secret's value. |
| `diagnostics` | One error for each `failed` node, with the code the run would give it ([AM2524](./error-codes.md#am2524) or [AM2525](./error-codes.md#am2525)) and the node as its `scope`, and the warnings the selection raised. A `pending` node is not in it. |

```json
{
  "schema": "autometa.env-check/v1",
  "autometaVersion": "1.0.0-rc.8",
  "ok": false,
  "exitCode": 78,
  "profile": "default",
  "tags": null,
  "selection": { "groups": ["loyalty"], "modules": [], "paths": [] },
  "diagnostics": [
    {
      "id": "d1",
      "code": "AM2524",
      "severity": "error",
      "message": "The env of \"loyalty\" could not be resolved for the profile \"default\":",
      "scope": "loyalty",
      "details": {
        "detail": "invalid: CAFE_URL: expected a URL such as http://localhost:3005, got \"cafe\" (from process)"
      }
    }
  ],
  "status": "unavailable",
  "files": [".env"],
  "notices": [],
  "counts": { "scenarios": 3, "runnable": 0, "pending": 1, "failed": 2 },
  "nodes": [
    {
      "node": "loyalty",
      "status": "failed",
      "scenarios": 2,
      "missing": [],
      "invalid": [
        { "key": "CAFE_URL", "message": "CAFE_URL: expected a URL such as http://localhost:3005, got \"cafe\" (from process)" }
      ]
    },
    {
      "node": "loyalty/gold",
      "status": "pending",
      "scenarios": 1,
      "unmet": "requires env CAFE_GOLD_CARD, which the profile \"default\" does not set",
      "missing": [],
      "invalid": []
    }
  ]
}
```

### In CI

Skip a job that cannot run, when the project's own policy is to skip:

```bash
autometa env check -g back-office || exit 0
autometa run -g back-office
```

Refuse to start when anything the selection needs is not there:

```bash
autometa env check -t @smoke && autometa run -t @smoke
```

The first form leaves the job green when the check says `partial` or `unavailable`, so use it only where a skipped job is what you mean. The second stops the job with exit code `7` or `78`. A job that tolerates a pending node and refuses a failed one reads `counts.failed`:

```bash
autometa env check --json | jq -e '.counts.failed == 0' > /dev/null
```

`autometa env check` is how to ask without starting a run, whichever host the project runs on.

`autometa run` asks the same question of the nodes it is about to run, by the same function, and prints the ones that would fail in an `Env` section of its [preflight](#the-preflight). It goes on (those scenarios fail when they start, exit code `1`), and `--strict` stops with exit code `4`. A node that would only be left pending prints nothing there, and a `.env` file that does not parse is a warning there ([AM1014](./error-codes.md#am1014)) where `env check` exits `2`. The preflight does not run under Vitest, Jest or Playwright on their own, so `env check` is the way to ask there.

## `autometa generate openapi`

Generates typed code from the OpenAPI specs in the config. For each spec in [`openapi.specs`](./configuration.md#openapi-specs) it writes `index.ts`, `schemas.ts`, `spec.ts` and `types.ts` into `src/generated/openapi/<name>/`, relative to the config's folder. Commit them: `--check` is the CI gate that keeps them current. What the files hold, and how types and names are chosen, is in the [OpenAPI reference](../api/openapi.md#generating-code).

```bash
autometa generate openapi [specs...] [options]
```

The command needs `@autometa/openapi`. A project with `@autometa/autometa` has it; it is an optional peer of `@autometa/cli`, so one that installs the CLI on its own adds it (`pnpm add -D @autometa/openapi`). Without it the command stops with [AM4412](./error-codes.md#am4412).

### Arguments and options

| Argument or option | Description |
| --- | --- |
| `[specs...]` | Only these specs, by their name in `openapi.specs`. Default: every spec in the config. A name that is not there is [AM4411](./error-codes.md#am4411). |
| `--check` | Write nothing. Compare the files with what the specs produce now, and exit with `1` if a file is missing, differs or is left over ([AM4410](./error-codes.md#am4410)). |
| `-c, --config <path>` | The config file, as for `run`. |
| `-e, --environment <name>` | The profile, as for `run`: it can point a spec at a different file. |

### Output

Generating prints one line per spec on stdout, with what was written (`written`, `unchanged`, `removed`):

```text
cafe: specs/cafe.yaml -> src/generated/openapi/cafe: 4 written
```

`--check` prints `<name>: <folder> is up to date` for a spec that is current. Each file that differs is an [AM4410](./error-codes.md#am4410) finding on stderr. Warnings from reading a spec (an operation without an `operationId`, or the errors a spec's `validate: "warn"` tolerates) go on stderr too, so stdout stays one line per spec.

```bash
autometa generate openapi --check
# AM4410 src/generated/openapi/cafe/types.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.
```

Generating only replaces files that start with `// @generated by autometa`, and deletes such files when the spec no longer produces them. A file you wrote yourself in the same folder is never touched: if it has the name of a file the generator writes (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`), generating stops with [AM4415](./error-codes.md#am4415) and writes nothing. Spec names that differ only by case (`cafe` and `Cafe`) are refused ([AM4417](./error-codes.md#am4417)), because they are one folder on Windows and macOS. A config warning such as an ignored key ([AM1004](./error-codes.md#am1004)) prints on stderr.

### Exit codes and errors

| Result | Exit code |
| --- | --- |
| Generated, or `--check` found everything current | `0` |
| `--check` found generated files that differ from the specs ([AM4410](./error-codes.md#am4410)) | `1` |
| A spec that cannot be read or breaks the OpenAPI schema ([AM4401](./error-codes.md#am4401) to [AM4409](./error-codes.md#am4409)), a JSON Schema dialect that is not supported ([AM4413](./error-codes.md#am4413)), a spec name that is not configured, or no spec configured at all ([AM4411](./error-codes.md#am4411)), `@autometa/openapi` not installed ([AM4412](./error-codes.md#am4412)), a missing or invalid config ([AM1001](./error-codes.md#am1001)) | `2` |

Every problem in a spec is printed at once, each with its file, line and column.

### Without the CLI

The same work is available from code, for a script or another tool: `runGenerateOpenapi` in `@autometa/openapi/runner` is what the command calls, and `generateOpenapi`, `writeGenerated` and `checkGenerated` in `@autometa/openapi/generate` are the pieces under it. The command writes the umbrella import (`@autometa/autometa/openapi`) when the project has `@autometa/autometa` installed, and `@autometa/openapi` otherwise; `--check` makes the same choice. Code from `generateOpenapi` imports from `@autometa/openapi` unless told otherwise. See the [OpenAPI reference](../api/openapi.md#running-it-from-code) and [the generated files](../api/openapi.md#the-files).

## `autometa coverage openapi`

Measures the OpenAPI specs in the config against the HTTP calls a run made, and writes a `coverage.json` and a Markdown summary for each spec. It reads the run's [Cucumber Messages stream](./messages.md), where each call of a client that has [a spec attached](../api/http-client.md#the-exchange-ledger) is an attachment on its step. What is counted, and a real report, are in [API coverage from an OpenAPI spec](../../how-to/http-and-apis/openapi-coverage.md).

```bash
autometa run --format messages:reports/run.ndjson
autometa coverage openapi --messages reports/run.ndjson [options]
```

The command needs `@autometa/openapi`, which comes with `@autometa/autometa`; it is an optional peer of `@autometa/cli`, so a project that installs the CLI on its own adds it (`pnpm add -D @autometa/openapi`). Without it the command stops with [AM4412](./error-codes.md#am4412).

### Options

| Option | Description |
| --- | --- |
| `--messages <files...>` | **Required.** The run stream or streams (`run.ndjson`), relative to the folder you run from. Several streams (shards, runs) are merged. A file that is missing, empty or cut off is [AM4418](./error-codes.md#am4418). |
| `--spec <names...>` | Only these specs, by their name in [`openapi.specs`](./configuration.md#openapi-specs). Default: every configured spec. A name that is not there is [AM4411](./error-codes.md#am4411). |
| `--out <dir>` | The folder for `<spec>.coverage.json` and `<spec>.coverage.md`, relative to the folder you run from. Default `reports`. |
| `--threshold <measure=percent...>` | Fail with exit code `8` when a measure is below its percent: `operations=80 statuses=50`. The comparison uses the exact ratio. A measure with nothing to cover cannot fail. An unusable value is [AM4419](./error-codes.md#am4419). |
| `--fail-on <finding...>` | Fail with exit code `8` when there is at least one of: `undocumented-operation`, `undeclared-status`, `ambiguous-match`. |
| `-c, --config <path>` | The config file, as for `run`. |
| `-e, --environment <name>` | The profile, as for `run`. |

### Output

One line per spec on stdout, then the files it wrote. A failed gate adds a line:

```text
cafe: operations 3/4 (75%), statuses 5/7 (71.4%), 2 findings
  reports/cafe.coverage.json
  reports/cafe.coverage.md
  gate failed: operations 75% < 80%; 1 undocumented exchange (undocumented-operation)
```

Warnings from reading a spec go on stderr. The report files are written whether or not a gate fails.

### Exit codes and errors

| Result | Exit code |
| --- | --- |
| Reports written, and any gate met (or none given) | `0` |
| A `--threshold` is missed or a `--fail-on` finding is present: the [report gate](./error-codes.md#exit-codes) | `8` |
| A spec that cannot be read ([AM4401](./error-codes.md#am4401) to [AM4409](./error-codes.md#am4409)), a spec name that is not configured ([AM4411](./error-codes.md#am4411)), `@autometa/openapi` not installed ([AM4412](./error-codes.md#am4412)), a stream that cannot be read ([AM4418](./error-codes.md#am4418)), an option that cannot be used ([AM4419](./error-codes.md#am4419)), a missing or invalid config ([AM1001](./error-codes.md#am1001)) | `2` |

A gate is only meaningful on the whole picture: give it the merged streams of every shard, not one shard's.
