---
title: "Runtime architecture"
sidebar_label: "How a run works"
description: "The layers a run is built from, from authoring concerns to executors, reporters and fixture scopes."
slug: /concepts/how-a-run-works
---

# Runtime architecture

Autometa v1 separates authoring concerns (steps, phrases, DTO builders) from runtime concerns (executors, reporters, and fixture scopes). The released runtime is composed of the following layers:

- **Umbrella entrypoint (`@autometa/autometa`)** – ergonomic re-exports for user-facing APIs: `defineSuite`, `fixture`, `override`, `slot`, the env helpers and the node types from the root, the whole HTTP client (everything `@autometa/http` and `@autometa/http/runner` export), and subpaths such as `/config`, `/assert`, `/http/steps`, `/env`, `/openapi`, `/events` and `/gherkin`.
- **Suite tree (`@autometa/suite-tree`)** – the nodes you declare (root, groups, modules) and the steps, hooks, fixtures, state and env on them. You import it through `@autometa/autometa`. For each feature, its executor builds a runner environment from the steps and hooks the feature's node can see.
- **Coordinator (`@autometa/coordinator`)** – takes one feature and the scope plan for it, builds the feature's test plan with the scopes adapter and registers that plan with the executor.
- **Executor core (`@autometa/executor`)** – shared runtime used by all runner-specific executors.
- **Executors (`@autometa/*-executor`)** – bind to a specific runner (Jest, Vitest, or Playwright) and drive Autometa’s lifecycle.
- **Runner adapters** – jest transformer, vitest plugin, and Playwright loader map `.feature` files into the host runner.
- **Scopes & world (`@autometa/scopes`, `@autometa/runner`)** – the registry the tree's executor registers steps and hooks on, and the plan that orders them. The world a step receives is built by the tree from its node's fixtures, env and state.
- **Builder (`@autometa/dto-builder`, `Builder` on `@autometa/autometa`)** – optional but common for constructing deterministic test data before each scenario.
- **Assertions (`@autometa/assertions`)** – the `ensure(...)` facade. Matchers and facets declared on a node extend it for that node and the nodes below it.

```mermaid
flowchart LR
    FeatureFiles[".feature files"] --> Adapter["Runner adapter\n(transformer / plugin / loader)"]
    Config["autometa.config.ts"] --> Adapter
    StepBundle["Step modules (roots.steps)\nbuild the suite tree"] --> Adapter

    Adapter --> Executor["Runner executor\n(@autometa/*-executor)"]
    Executor --> Core["@autometa/executor (core)"]
    Core --> Coordinator["@autometa/coordinator"]
    Coordinator --> Scopes["@autometa/scopes"]
    Scopes --> World["@autometa/suite-tree (node worlds + fixtures)"]

    World --> Builder["@autometa/dto-builder"]
    World --> Assertions["@autometa/assertions"]
```

## Lifecycle at a glance

1. **Feature discovery** – the runner adapter feeds `.feature` files to the coordinator along with tags and location data.
2. **World construction** – each node's fixtures (HTTP clients, data builders, db connections) are built on first read, in the scope they declare (`run`, `worker`, `feature` or `scenario`), producing the world a step receives.
3. **Executor orchestration** – the executor translates host-runner lifecycle signals into Autometa lifecycle events (feature/scenario/step/hook).
4. **Step execution** – phrases resolve to step handlers; builders and assertion factories pull from the active world to stay deterministic.
5. **Reporting** – results flow back through the coordinator so reporters and formatters can emit JSON, the [terminal report](../reference/technical/terminal-output.md), or custom streams.

## Key artifacts you own

- `autometa.config.ts` describes what to load (`roots.*`), how to run (`runner`, optional: with none, the built-in runtime), and how to filter (`test.tagFilter`, optional group/module selection).
- Your step entrypoints build the suite tree: `defineSuite()` for the root, `.group(...)` and `.module(...)` for the nodes under it. The `Given/When/Then` and hooks you destructure from a node are how the runtime discovers your steps, and the world they receive carries `ensure(...)`.
- Your nodes' `state`, `fixtures` and `env` declarations are the place to define what a scenario holds; a group or module adds to, or overrides, what the nodes above it declare.

## Coordinating runners and plugins

- The Jest stack relies on `@autometa/jest-transformer` to compile `.feature` documents, then delegates execution to `@autometa/jest-executor`.
- Vitest hosts the runtime through `@autometa/vitest-plugins`, which registers a custom suite per `.feature` document and injects hooks via the plugin API.
- Playwright consumes `.spec.ts` files emitted by `@autometa/playwright-loader` and drives them via `@autometa/playwright-executor`.

Across all runners, the same tree supplies the same world, DTO factories and matchers. That parity is what lets one project run its steps under any of them, and the host changes only by changing `runner` in the config (or leaving it out, for the built-in runtime).

## CLI orchestrator & config discovery

The CLI (`@autometa/cli`) reads your config and picks an execution mode:

- Starts the host (Vitest, Jest or Playwright) that `runner` in the config names.
- Runs the standalone runtime when the config names no `runner` (or names `"standalone"`), or when `--standalone` is set.
- Compiles TypeScript configs on the fly into a cache dir (override via `AUTOMETA_CACHE_DIR` or `AUTOMETA_HOME`).
- Locates config by searching upward for `autometa.config.*` or `autometa.<name>.config.*` (use `--config` to override).

## How a standalone run is built: plan, then execute

The standalone runtime (`autometa run --standalone`, or `autometa run` when the config names no `runner`) runs in two halves that the CLI keeps apart, so that what the first half produces can be reused without running anything twice:

1. **The plan** reads the config, finds the feature files, bundles every event, support and step file once with esbuild, and registers each feature with the CLI's runtime. No step, hook or scenario runs. What it holds is the list of feature files in the order a serial run uses, the project model the run resolved, the compiled bundle (its path and esbuild's metafile, which lists every file the bundle imported), the catalogue of step and hook definitions, and the features that failed before any scenario could run.
2. **The execution** takes that plan and runs it in the CLI's own process: it starts the [Messages stream](../reference/technical/messages.md) when `--format messages` asks for one, walks the registered suites one after another, draws the [terminal report](../reference/technical/terminal-output.md) as each scenario ends, and returns the summary. The CLI then prints the summary line and sets the exit code.

```mermaid
flowchart LR
    Config["autometa.config.ts\n+ flags"] --> Plan["Plan\n(features, model, bundle, catalogue)"]
    Plan --> Execute["Execute in this process\n(stream, scenarios, report)"]
    Execute --> Summary["Summary + exit code"]
```

Nothing about a run changes for you: the same files are bundled, the same features register in the same order, and the output is the same. Running the café example before and after the split prints the same report, apart from the timings. The split is the ground for [running feature files on workers](#running-on-workers), which take the plan's bundle and model instead of compiling the project again.

```bash
# The standalone run, as always: plan and execute in this process
pnpm exec autometa run --standalone

# A dry run plans exactly the same way and executes without calling a step
pnpm exec autometa run --standalone --dry-run
```

## Running on workers

By default the execution half runs every feature file in the CLI's process. With `--workers 4` (or `test.workers: 4`, or `AUTOMETA_WORKERS=4`) it forks worker processes instead, and the plan is what they share: the main process plans once, so the project is compiled once, and each worker imports the bundle the plan built, takes the project model it is sent, and never reads the config or compiles anything.

```mermaid
flowchart LR
    Plan["Plan (main process)\nfeatures, model, bundle"] --> Queue["One queue\nwhole feature files, in file order"]
    Queue --> W1["Worker 1"]
    Queue --> W2["Worker 2"]
    Queue --> W3["Worker 3"]
    W1 --> Report["Main process\nordered report, summary, exit code,\nrun.ndjson"]
    W2 --> Report
    W3 --> Report
```

- **One queue, whole files.** A worker asks for the next feature file when it is free, so a slow file does not hold up the others. A file is never split between workers, so more workers than files change nothing.
- **The report keeps the serial order.** Only the main process writes to the terminal. A worker sends the views of each scenario as it ends; the main process draws the files in the order they were handed out, holds the later ones while an earlier one is running, and writes one summary line.
- **Serial files run last, alone.** A feature file with a `@serial` tag, or one that `test.serial` lists, waits until the other files are done. Then all workers but one are ended, and the serial files run on the one that is left, one after another. See [Serial files](../reference/technical/cli.md#serial-files).
- **One Messages stream, written by the main process.** With `--format messages` the main process writes the head of the file (the sources, pickles and definitions) and its end, and each worker maps the scenarios it runs and sends each as one batch when it finishes. The main process appends the batches as they arrive, so the file is in arrival order, and every `testCaseStarted` carries the `workerId` of the worker that ran it. Cucumber's readers and the Autometa Report read it as they read the stream of a single process. See [A run with workers](../reference/technical/messages.md#a-run-with-workers).
- **A worker is a process.** `worker` scope, `BeforeAll` and `AfterAll` belong to each worker process: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. No process is the whole run, so a `run` fixture, `BeforeRun` or `AfterRun` that a feature reaches is refused with [AM2534](../reference/technical/error-codes.md#am2534), and its advice is to run with `--workers 1`, which is one process.
- **A worker that dies costs its file.** The scenario it was running fails with [AM3501](../reference/technical/error-codes.md#am3501), the rest of the file is skipped, a new worker takes its place, the other files run on and the run exits `1`. A worker that will not exit after its teardown is killed ([AM3502](../reference/technical/error-codes.md#am3502)).
- **Ctrl-C ends it in order.** The workers finish the scenario they are in, tear down, and the run reports what had run and exits `130`. A second Ctrl-C kills them.
- **`--workers 1` is today's path.** Nothing is forked, and the plan executes in the CLI's process exactly as above.

```bash
pnpm exec autometa run --standalone --workers 4
pnpm exec autometa run --standalone --workers auto   # half the processors, at least one
pnpm exec autometa run --standalone --workers 1      # one process: the whole run
```

A worker needs about 0.2 to 0.3 seconds to start and import the bundle (measured on the café example: the worker reports it in `--verbose` as `Worker 1 ready in 215 ms`), so workers pay for themselves on suites whose files wait for services, and not on a suite that runs in a second. The options are in the [CLI reference](../reference/technical/cli.md#workers) and the [configuration reference](../reference/technical/configuration.md).

## Next: discovery details

If you are debugging “why didn’t my steps load?”, see [Step discovery & module loading](./discovery.md).
