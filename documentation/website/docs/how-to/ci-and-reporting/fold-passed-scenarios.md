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

The examples below are one feature with a scenario that passes and one that fails:

```gherkin title="src/features/ci-logs.feature" file=examples/cafe-guide/integration/drafts/ci-logs.feature
Feature: The morning rush

  Scenario: A customer orders a latte
    When a customer orders a latte
    Then the café accepts the order

  Scenario: The order names the wrong drink
    When a customer orders a latte
    Then the order is for a cortado
```

Each output was made with `--ci-groups` naming the provider, which writes the same lines as the run in that CI.

### GitHub Actions

```yaml title=".github/workflows/features.yml" file=none reason="one step of a workflow, not a whole one"
- run: pnpm exec autometa run
```

```text title="Output" output=howto-ci-github
Feature: The morning rush
::group::✓ The morning rush › A customer orders a latte (5 ms)
  ✓ Scenario: A customer orders a latte (5 ms)
::endgroup::
  ✗ Scenario: The order names the wrong drink (5 ms)
    ✓ Before
        starting "The order names the wrong drink"
    ✓ When a customer orders a latte
        attached POST /orders 201 (text/plain, 389 B)
    ✗ Then the order is for a cortado  src/features/ci-logs.feature:9
        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: "cortado"
        Received: "latte"

        src/steps/ordering.steps.ts:20:34
          18 |
          19 | Then("the order is for a {drink}", (name, { state, ensure }) => {
        > 20 |   ensure(state.order.data.drink).toBe(name);
             |                                  ^
          21 |   ensure(state.order.data.drink).toBeOnTheMenu();
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "The order names the wrong drink"
::error file=src/features/ci-logs.feature,line=9,title=The morning rush › The order names the wrong drink::EnsureError: ensure(received).toBe(expected)%0AExpected values to be strictly equal%0A%0AExpected: "cortado"%0AReceived: "latte"
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 300 ms
```

The log shows the passed scenario as one line you can open. The `::error` line also puts the failure on the run's summary and on the feature file in a pull request.

### GitLab CI

```yaml title=".gitlab-ci.yml" file=none reason="the example project runs on GitHub"
features:
  script:
    - pnpm exec autometa run
```

The passed scenario is a collapsed section. The markers are written with terminal control characters, shown here as `\e` and `\r`:

```text title="Output" output=howto-ci-gitlab
Feature: The morning rush
\e[0Ksection_start:1700000000:autometa_scenario_1[collapsed=true]\r\e[0K✓ The morning rush › A customer orders a latte (5 ms)
  ✓ Scenario: A customer orders a latte (5 ms)
\e[0Ksection_end:1700000000:autometa_scenario_1\r\e[0K
  ✗ Scenario: The order names the wrong drink (5 ms)
    ✓ Before
        starting "The order names the wrong drink"
    ✓ When a customer orders a latte
        attached POST /orders 201 (text/plain, 389 B)
    ✗ Then the order is for a cortado  src/features/ci-logs.feature:9
        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: "cortado"
        Received: "latte"

        src/steps/ordering.steps.ts:20:34
          18 |
          19 | Then("the order is for a {drink}", (name, { state, ensure }) => {
        > 20 |   ensure(state.order.data.drink).toBe(name);
             |                                  ^
          21 |   ensure(state.order.data.drink).toBeOnTheMenu();
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "The order names the wrong drink"
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 300 ms
```

### Azure Pipelines

```yaml title="azure-pipelines.yml" file=none reason="the example project runs on GitHub"
steps:
  - script: pnpm exec autometa run
```

```text title="Output" output=howto-ci-azure
Feature: The morning rush
##[group]✓ The morning rush › A customer orders a latte (5 ms)
  ✓ Scenario: A customer orders a latte (5 ms)
##[endgroup]
  ✗ Scenario: The order names the wrong drink (5 ms)
    ✓ Before
        starting "The order names the wrong drink"
    ✓ When a customer orders a latte
        attached POST /orders 201 (text/plain, 389 B)
    ✗ Then the order is for a cortado  src/features/ci-logs.feature:9
        EnsureError: ensure(received).toBe(expected)
        Expected values to be strictly equal

        Expected: "cortado"
        Received: "latte"

        src/steps/ordering.steps.ts:20:34
          18 |
          19 | Then("the order is for a {drink}", (name, { state, ensure }) => {
        > 20 |   ensure(state.order.data.drink).toBe(name);
             |                                  ^
          21 |   ensure(state.order.data.drink).toBeOnTheMenu();
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "The order names the wrong drink"
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 300 ms
```

## 2. Turn it off or choose a provider

For one run:

```bash
pnpm exec autometa run --ci-groups off
```

For every run of a project:

```ts title="autometa.config.ts" file=none reason="the example project leaves the key unset"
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
