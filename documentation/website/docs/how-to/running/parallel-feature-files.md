---
title: "Run feature files in parallel"
sidebar_label: "Run in parallel"
description: "Run feature files on several worker processes, and keep the ones that cannot share a run apart."
slug: /how-to/running/parallel-feature-files
---

# Run feature files in parallel

A run that spends its time waiting for services gets shorter when whole feature files run at the same time on several worker processes. This page shows how to turn workers on, what a worker shares and does not share, and how to make the feature files that cannot run beside others run last and alone.

## Before you start

You need a suite that runs with `pnpm exec autometa run --standalone`. Workers belong to the standalone runtime: Vitest, Jest and Playwright have a worker option of their own.

## 1. Turn workers on

Ask for workers on the command line, or write the count in the config:

```bash
pnpm exec autometa run --standalone --workers 4     # four worker processes
pnpm exec autometa run --standalone --workers auto  # half the processors
pnpm exec autometa run --standalone --workers 1     # one process: how a run works without workers
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps/*.steps.ts"] },
    test: { workers: "auto" },
  },
});
```

A worker takes one whole feature file at a time, and asks for the next one when it is free, so a slow file does not hold up the others. Workers pay when the scenarios wait (on a database, an API, a model). They do not when the scenarios compute: a suite of fast steps is as quick on one process, and `--workers 1` is the way to see a failure in one process.

## 2. Know what a worker shares

Each worker is a process of its own. Whatever the steps keep in module variables, and every `worker` and `scenario` fixture, is built once for each worker. A `run` fixture, `BeforeRun` and `AfterRun` still happen [once for the whole run](./share-set-up-data.md), in the command's process. What the files share outside the process (a database, a folder, a port) is shared by all workers at once.

So two feature files that both empty the same table, or both start a server on one port, fail now and then when they run in parallel. Give each worker its own copy of what it uses (a database name with the worker's number in it), or take those files out of the parallel run, in the next step.

## 3. Take a file out of the parallel run

Tag the feature with `@serial`:

```gherkin title="features/clearing.feature"
@serial
Feature: Clearing the till

  Scenario: The till is cleared
    Given a till
```

Or list files and folders in the config, when you do not want to touch the feature files:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps/*.steps.ts"] },
    test: {
      workers: 4,
      serial: ["features/billing", "features/payments/refund.feature"],
    },
  },
});
```

An entry is a path or a glob relative to the project root, and a folder takes every feature file under it. `"."` (or `"./"`) is the whole project, so every file runs alone, one after another. An entry with nothing in it (`""`, `" "`, `"/"`) stops the run with [AM1029](../../reference/technical/error-codes.md#am1029). A tag on a scenario, a rule or an Examples block takes the whole file, because a file is never split between workers.

An entry is matched against the feature files the run has, not against the disk, so it covers a feature under a hidden folder as it does any other. With feature roots of `.specs/features` and `features`, `serial: ["."]` makes every file in both run alone, and `serial: [".specs"]` takes the ones under the hidden folder:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    roots: { features: [".specs/features", "features"], steps: ["steps/*.steps.ts"] },
    test: { workers: 4, serial: [".specs"] },
  },
});
```

A feature outside the project root is covered like any other, by an entry that leaves the root the way the feature root does. With a feature root of `../shared/features` (a folder next to the project, shared with other projects), `serial: ["../shared/features"]` makes each of its files run alone, and an entry that matches none of them is warned about with [AM1027](../../reference/technical/error-codes.md#am1027) like any other:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    roots: { features: ["features", "../shared/features"], steps: ["steps/*.steps.ts"] },
    test: { workers: 4, serial: ["../shared/features/billing"] },
  },
});
```

The files that are not serial run first. When the last of them is done, every worker but one is ended (the `AfterAll` hooks run and the worker fixtures close), and the serial files run one after another on the one that is left. No other file runs while a serial file does.

## 4. Check it worked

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

`Ledger` and `Refunds` are under `features/billing`, which `test.serial` lists, and `Clearing the till` carries the tag, so all three are written last, as they ran. On a terminal the run also shows a status line below the output, with the files that are running.

A mistake in an entry would leave a file in the parallel run without a word, so `autometa verify` and the preflight check the list. An entry that matches no feature file is warned about with [AM1027](../../reference/technical/error-codes.md#am1027), and `--strict` makes it exit `4`:

```text
AM1027: The test.serial entry "features/biling" matches no feature file, so it makes no file run alone. An entry is a path or a glob relative to the project root, a file or a folder: check its spelling.  (autometa.config.ts)
```

## Related

- [Serial files](../../reference/technical/cli.md#serial-files) and [the status line](../../reference/technical/cli.md#the-status-line), in the CLI reference.
- [Workers](../../reference/technical/cli.md#workers), for what happens when a worker dies and how Ctrl-C ends a run.
- [Share set-up data with every worker](./share-set-up-data.md), for a `run` fixture and the run's hooks with workers.
- [Start services for a run](./services-for-a-run.md), for the services a run starts.
