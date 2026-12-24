---
title: "How a run works"
sidebar_label: "How a run works"
description: "What happens between typing a command and reading the results: the config, the preflight, the host and each feature file."
slug: /concepts/how-a-run-works
---

# How a run works

What happens between `pnpm exec autometa run` and the results on your screen?

## From the command to the exit code

`autometa run` first decides **what** to run, then **where** to run it.

```mermaid
flowchart TD
    Command["autometa run"] --> Config["Find and resolve the config"]
    Config --> Preflight["Preflight: load, resolve and plan the project"]
    Preflight --> Runner{"config.runner"}
    Runner -- "vitest, jest, playwright" --> Manifest["Write the project manifest and start the runner"]
    Runner -- "unset or standalone" --> Plan["Plan: bundle step files, register every feature"]
    Plan --> Execute["Execute: this process, or workers"]
    Manifest --> Results["Results and exit code"]
    Execute --> Results
```

1. **The config.** The CLI takes `-c`, else `AUTOMETA_CONFIG`, else it searches the working folder and then each folder above it, for `autometa.config.*` or else `autometa.<name>.config.*`. The folder that holds the config is the **project root**, and every relative path in the config starts there. The environment you select (`-e`) is merged over `default`.
2. **The preflight.** Before a service starts or a runner spawns, the CLI imports your step files, reads your features and matches every step. A config or load error stops the command. A step that is undefined, ambiguous or out of scope is printed and the run goes on; `--strict` stops it instead. A dry run skips the preflight, and `--no-preflight` turns it off. See [the preflight](../reference/technical/cli.md#the-preflight).
3. **The host.** `runner` in the config names Vitest, Jest or Playwright, and the CLI starts it. With no `runner`, or with `--standalone`, the CLI runs the scenarios itself. See [Hosts](./hosts.md).

## What happens to one feature file

Every host does the same five things with a `.feature` file, through one function of the project model:

1. **Place it** on a node of the suite tree, from its folder or its `@scope` tag.
2. **Load** the `events` files, the support roots, and the step files that node can see, in that order, each group sorted by path.
3. **Read** what those files declared on the tree: steps, hooks, fixtures, state, env and parameter types.
4. **Build** an environment for the node, with the steps in the order they are tried.
5. **Register** the feature, its rules and its scenarios as tests of the host.

Because the rules are shared, a feature has the same node and the same visible steps under every host. A runner you start yourself, without `autometa run`, does the same work: its adapter reads the config and resolves the project in its own process.

## How a standalone run is built: plan, then execute

The standalone runtime runs in two halves. The **plan** finds the feature files, bundles the event, support and step files once, and registers every feature. No step, hook or scenario runs. **Execution** then walks what was registered, runs the scenarios, draws the [terminal report](../reference/technical/terminal-output.md), writes the [Messages stream](../reference/technical/messages.md) when you ask for one, and returns the summary.

A dry run plans in the same way and executes without calling a step.

## Running on workers

By default execution stays in the CLI's process. With `--workers 4` (or `test.workers`, or `AUTOMETA_WORKERS`) the standalone runtime forks worker processes, and the plan is what they share: the main process plans once, and each worker imports the bundle the plan built.

```mermaid
flowchart LR
    Plan["Plan (main process)"] --> Queue["One queue of whole feature files"]
    Queue --> W1["Worker 1"]
    Queue --> W2["Worker 2"]
    W1 --> Report["Main process: ordered report, summary, exit code"]
    W2 --> Report
```

- **Whole files.** A worker asks for the next file when it is free. A file is never split, so more workers than files change nothing.
- **Ordered output.** Only the main process writes to the terminal, in the order a serial run uses.
- **Serial files run last, alone.** A file with a [`@serial` tag](../reference/technical/cli.md#serial-files), or one `test.serial` lists, waits for the others.
- **The main process is the whole run.** `worker` scope belongs to each worker process. `run`-scoped fixtures, `BeforeRun` and `AfterRun` happen once, in the main process, which gives each worker a copy of the values. See [Lifecycle and scopes](./lifecycle-and-scopes.md#run-wide-and-worker-wide-hooks).

The options and what happens when a worker dies are in the [CLI reference](../reference/technical/cli.md#workers).

## A worked example

A project with one feature and no `runner` in its config:

```bash
pnpm exec autometa run --verbose
```

`--verbose` names the stages as they happen: how long the preflight took, which runner was detected, and that the standalone runtime is in use. Add `--workers 2` to a project with several feature files and it also says how many files run on how many workers, and how long each worker took to start.

## Where this shows up

- [`autometa run`](../reference/technical/cli.md): every option, and the exit codes.
- [How Autometa decides what runs](./how-autometa-decides-what-runs.md): placing features and choosing scenarios.
- [Hosts: one executor, four hosts](./hosts.md): what differs between them.
- [Running without the CLI](./for-tool-authors/running-without-the-cli.md): the same stages from your own program.
