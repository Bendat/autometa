---
title: "Choose a host"
sidebar_label: "Choose a host"
description: "Choose between Vitest, Jest, Playwright and the standalone runtime, and select the profile and config file each one uses."
slug: /how-to/running/runners
---

# Choose a host

A host is what runs your scenarios. The same project runs on all four; only the host's own config differs.

| Host | Choose it when | Set up |
| --- | --- | --- |
| Standalone runtime | you want no test runner, and Autometa's own workers, watch and Messages stream | [Run on the standalone runtime](./standalone.md) |
| Vitest | you want a fast loop for API tests, or the repository already uses it | [Run on Vitest](./vitest.md) |
| Jest | the repository already standardises on it | [Run on Jest](./jest.md) |
| Playwright | you drive a browser, or want its traces and reports | [Run on Playwright](./playwright.md) |

With `runner` set in `autometa.config.ts`, `pnpm exec autometa run` hands the run to that host. You can also start the host yourself. For each feature, a host asks the project which step files the feature can see, loads them with its own module system, and registers the feature as its own suite, so the same steps run everywhere.

Playwright needs the loader registered to import `.feature` files, so starting it yourself takes `node --import @autometa/playwright-loader/register` ([Run on Playwright](./playwright.md#6-run)).

## Choose a profile

Each host resolves `autometa.config.ts` itself, so the profile it uses is chosen by `AUTOMETA_ENVIRONMENT` (or by `-e` when you start through the CLI, which sets the variable for you):

```bash
pnpm exec autometa run -e ci              # any host
AUTOMETA_ENVIRONMENT=ci pnpm vitest run
AUTOMETA_ENVIRONMENT=ci pnpm jest
AUTOMETA_ENVIRONMENT=ci node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test
```

Precedence and more examples are in the [CLI reference](../../reference/technical/cli.md#environments-profiles). To give each kind of test its own host and step files, see [Run several kinds of test from one project](./test-kinds.md).

## Choose a config file

Each host finds the config the same way the CLI does, using the shared `@autometa/project` package. In order:

1. `AUTOMETA_CONFIG`, a path relative to the folder the runner runs in, or absolute.
2. An upward search from the runner's root (the Vite root, Jest's `rootDir`, the project root the Playwright loader works from) for `autometa.config.{ts,mts,cts,js,mjs,cjs}`, then `autometa.<name>.config.*`. The nearest folder that holds one wins, so a runner started in a subfolder finds the config above it.

Jest also accepts `configPath`, an option of the transformer (relative to `rootDir`), ahead of `AUTOMETA_CONFIG`: see [Run on Jest](./jest.md#check-it-worked).

`autometa run -c <file>` sets `AUTOMETA_CONFIG` to the absolute path of the file for whichever host it starts, so you can pick a config on the command line:

```bash
pnpm exec autometa run -c configs/autometa.ci.config.ts   # any host
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm vitest run
AUTOMETA_CONFIG=configs/autometa.ci.config.ts pnpm jest
AUTOMETA_CONFIG=configs/autometa.ci.config.ts node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test
```

A file named by `AUTOMETA_CONFIG` that does not exist stops the run with `AM1001`. The folder that holds the config is the project root, and the config's relative paths resolve against it. Details, with the search order and the `AM1006` warning, are in [Config discovery and the project root](../../reference/technical/cli.md#config-discovery-and-the-project-root).

With Vitest, the config can sit above the Vite root (for example `/repo/autometa.config.ts` with the Vite root at `/repo/tests`). Its step roots, event roots and module group roots still resolve against the config's folder; see [A config above the Vite root](../../reference/technical/cli.md#a-config-above-the-vite-root).

The Jest transformer and the Playwright loader do not read the config when they build a feature's module. Each feature resolves it when it loads, so switching `AUTOMETA_CONFIG` needs no cache to be cleared, and a missing config stops the run with `AM1001`.

## Empty blocks in a feature file

A scenario with no steps is skipped on every host, with the reason `no-steps` ([A scenario with no steps](../../guide/authoring.md#a-scenario-with-no-steps)). A `Rule:` with no scenario and a `Scenario Outline:` with no example rows are not declared, so they are not a problem on any host. [AM2113](../../reference/technical/error-codes.md#am2113) names each of these blocks as a warning before a run, with its file and line, so the draft is visible on every host. A feature file with **no scenarios at all** is the host's to judge:

| Host | A feature file with no scenarios |
| --- | --- |
| Vitest | fails the file (`No test found in suite`) |
| Jest | fails the file (`Your test suite must contain at least one test`) |
| Playwright | runs nothing |
| Standalone | prints the feature's heading and runs nothing; the exit code is `0` |

## Related

- [Command line: runner detection](../../reference/technical/cli.md#runner-detection-and-modes)
- [`autometa.config.ts`](../../reference/technical/configuration.md)
