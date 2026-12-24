---
title: "Fold passed scenarios in CI logs"
sidebar_label: "Fold passed scenarios"
description: "Collapse the output of passed scenarios in GitHub Actions, GitLab CI and Azure Pipelines, and leave failures open."
slug: /how-to/ci-and-reporting/fold-passed-scenarios
---

# Fold passed scenarios in CI logs

A long run is easier to read when what passed is folded away and what failed is in front of you. This page shows what `autometa run` writes in each CI, and how to change it.

## Before you start

You have a suite that runs under `pnpm exec autometa run` on the built-in runtime, with no `runner` in the config or with `--standalone`. Under Vitest, Jest and Playwright the runner owns the output.

## 1. Run it in CI

There is nothing to set up. The run reads the environment of the CI it is in and writes that CI's syntax.

```bash
pnpm exec autometa run
```

The examples below are one feature with a scenario that passes and one that fails.

### GitHub Actions

```yaml title=".github/workflows/features.yml"
- run: pnpm exec autometa run
```

```text
Feature: Orders
::group::✓ Orders › A customer orders a flat white (5 ms)
  ✓ Scenario: A customer orders a flat white (5 ms)
    When Maya orders a flat white
        order sent to the bar
::endgroup::
  ✗ Scenario: A customer is charged for a mocha (9 ms)
    ✗ Then the mocha costs 4  features/orders.feature:6
        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal
::error file=features/orders.feature,line=6,title=Orders › A customer is charged for a mocha::EnsureError: ensure(received).toBe(expected)%0AExpected values to be strictly equal%0A%0AExpected: 4%0AReceived: 5
```

The log shows the passed scenario as one line you can open. The `::error` line also puts the failure on the run's summary and on the feature file in a pull request.

### GitLab CI

```yaml title=".gitlab-ci.yml"
features:
  script:
    - pnpm exec autometa run
```

The passed scenario is a collapsed section. The markers are written with terminal control characters, shown here as `\e` and `\r`:

```text
Feature: Orders
\e[0Ksection_start:1700000000:autometa_scenario_1[collapsed=true]\r\e[0K✓ Orders › A customer orders a flat white (5 ms)
  ✓ Scenario: A customer orders a flat white (5 ms)
    When Maya orders a flat white
        order sent to the bar
\e[0Ksection_end:1700000000:autometa_scenario_1\r\e[0K
  ✗ Scenario: A customer is charged for a mocha (10 ms)
```

### Azure Pipelines

```yaml title="azure-pipelines.yml"
steps:
  - script: pnpm exec autometa run
```

```text
Feature: Orders
##[group]✓ Orders › A customer orders a flat white (5 ms)
  ✓ Scenario: A customer orders a flat white (5 ms)
    When Maya orders a flat white
        order sent to the bar
##[endgroup]
  ✗ Scenario: A customer is charged for a mocha (12 ms)
```

## 2. Turn it off or choose a provider

For one run:

```bash
pnpm exec autometa run --ci-groups off
```

For every run of a project:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    reporting: { ciGroups: "off" },
  },
});
```

Name a provider (`github`, `gitlab` or `azure`) when the run is somewhere the environment does not say, such as a container that was not handed the CI's variables.

## Check it worked

Open the job's log. Each passed scenario is one collapsed line starting with `✓`, and a failed scenario shows its steps and error without a click.

If a script compares what the run prints, turn the groups off for it with `--ci-groups off`.

## Related

- [CI log groups](../../reference/technical/terminal-output.md#ci-log-groups), for the exact rules.
- [`reporting.ciGroups`](../../reference/technical/configuration.md#reportingcigroups).
- [Run in GitHub Actions](./github-actions.md).
