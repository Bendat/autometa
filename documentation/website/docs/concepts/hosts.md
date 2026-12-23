---
title: "Hosts: one executor, four hosts"
sidebar_label: "Hosts"
description: "Vitest, Jest, Playwright and the standalone runtime run the same scenarios; this is what each one adds and what differs."
slug: /concepts/hosts
---

# Hosts: one executor, four hosts

If the same suite runs on four hosts, what is shared and what differs?

A **host** is what runs the tests: Vitest, Jest, Playwright, or the standalone runtime that is part of the CLI. Autometa turns a feature into a plan of scenarios, hooks and steps, and one executor registers that plan with whichever host is there. The host owns the process, the files and the timeouts of its own tests.

```mermaid
flowchart TD
    Feature[".feature file"] --> Entry["Project model: place, load, build"]
    Entry --> Executor["One executor: suites, hooks, steps"]
    Executor --> Standalone["Standalone runtime"]
    Executor --> Vitest
    Executor --> Jest
    Executor --> Playwright
```

## What brings a feature to each host

| Host | How a `.feature` file becomes tests |
| --- | --- |
| Standalone | the CLI finds the feature files, bundles the step files and registers each feature |
| Vitest | the `@autometa/vitest-plugins` plugin transforms the file; step files load through Vite |
| Jest | `@autometa/jest-transformer` transforms the file; step files load through Jest's `require` |
| Playwright | `@autometa/playwright-loader` is a Node loader that turns the file into a test module |

Step files load through the host, so its aliases, transforms and module mapping apply to them.

## What differs

| | Standalone | Vitest | Jest | Playwright |
| --- | --- | --- | --- | --- |
| A `worker` is | the process, or each worker with `--workers` | one test file | one test file | one worker process |
| `run` fixtures, `BeforeRun`, `AfterRun` | once per run, with or without `--workers` | refused | refused | refused |
| A step's `skip(reason)` is shown as | pending | skipped | passed | skipped |

With `--workers` the standalone runtime runs the run's hooks and builds its fixtures in the command's own process, and each worker reads a copy of a fixture's value: see [Share set-up data with every worker](../how-to/running/share-set-up-data.md).

"Refused" means a feature that reaches one does not load there ([AM2534](../reference/technical/error-codes.md#am2534)): no process of that host is the whole run. Put the work in `BeforeAll` and `worker` fixtures, or in the host's global setup. A failed test makes Playwright end its worker and start another, so worker-scoped work happens again.

Playwright also puts its own `page`, `context`, `request` and `browserName` on the world (see [On Playwright](../reference/api/suite-tree-api.md#on-playwright)).

Some options belong to the standalone runtime. `--workers` and `--format messages` do nothing under another host, and the CLI warns you. Under another host, the counterparts are the runner's own workers and reporters.

## A worked example

The config names the host, and `--standalone` overrides it:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["src/suite.ts"] },
  },
});
```

```bash
pnpm exec autometa run                # starts Vitest
pnpm exec autometa run --standalone   # runs the same features in the CLI
```

The feature files and step files do not change. A project that will move between hosts keeps to what all four share, and uses `BeforeAll` and `worker` scope rather than `run` scope.

## Where this shows up

- [Runners and loaders](../how-to/running/runners.md): the setup of each host.
- [Scopes on each host](../reference/api/suite-tree-api.md#scopes-on-each-host).
- [Terminal output under Playwright](../reference/technical/terminal-output.md#under-playwright).
