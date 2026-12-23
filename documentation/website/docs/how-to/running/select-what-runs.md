---
title: "Select what runs"
sidebar_label: "Select what runs"
description: "Run some of a suite: by tag, by group or module, by path, or one shard of it."
slug: /how-to/running/select-what-runs
---

# Select what runs

This page runs part of a suite: the scenarios you are working on, one area of it, or one job's share.

## Before you start

A suite that runs with `pnpm exec autometa run`. The group and module examples need a suite with [groups and modules](../project/monorepos.md), as the [café suite](../../guide/part-1/the-cafe.md) has.

## 1. By path

Name feature files, folders or globs. A path is relative to the folder you run from. A path that does not exist stops the run with [AM1207](../../reference/technical/error-codes.md#am1207); a glob that matches nothing selects nothing.

```bash
pnpm exec autometa run --standalone src/features/menu.feature
pnpm exec autometa run --standalone "src/groups/**/*.feature"
```

```text title="Output" output=run-menu
Feature: The menu
  Scenario Outline: A drink is priced
    ✓ Example: A drink is priced [drink: espresso · price: 3] (5 ms)
    ✓ Example: A drink is priced [drink: latte · price: 4] (5 ms)
    ✓ Example: A drink is priced [drink: cortado · price: 4] (5 ms)
Environment: default | Total: 3 | Passed: 3 | Duration: 300 ms
```

## 2. By tag

`--tags` takes a tag expression (`and`, `or`, `not`, brackets). It replaces the `test.tagFilter` of the config for this run.

```bash
pnpm exec autometa run --tags "@smoke and not @slow"
AUTOMETA_TAGS=@regular pnpm exec autometa run
```

A scenario the expression does not keep is **not selected**. The standalone runtime counts them on the summary line (`Not selected: 7`), and `--verbose` lists each one; Vitest, Jest and Playwright show them as skipped tests. To keep a scenario out of every run, whatever you select, see [Choose and exclude scenarios with tags](./tag-filters.md).

A scenario tagged `@skip` is different: it is selected, then **skipped**, and the report lists it. `--tags @skip` does not run it either. See [Skip a scenario](./tag-filters.md#skip-a-scenario).

## 3. By group or module

`-g` names a group and `-m` a module. Both repeat. A module is named `<group>/<module>`, or by its own name when only one module has it.

```bash
pnpm exec autometa run -g orders
pnpm exec autometa run -m orders/refusals
pnpm exec autometa list --groups --modules    # the names -g and -m accept
```

## 4. One share of a large suite

`autometa list --shards` splits the feature files into jobs of about the same number of scenarios, and each entry says which paths to run.

```bash
pnpm exec autometa list --format github-matrix --shards 2
```

The options combine, and each narrows the run further: `pnpm exec autometa run -g orders --tags @regular`.

## Check it worked

Run `pnpm exec autometa run --dry-run` with the same options: it resolves every step of the selected scenarios without running them. `pnpm exec autometa list --features` shows each file with the number of scenarios a run would start.

## Related

- [How Autometa decides what runs](../../concepts/how-autometa-decides-what-runs.md)
- [Command line: run](../../reference/technical/cli.md#autometa-run), [tag filtering](../../reference/technical/cli.md#tag-filtering) and [shards](../../reference/technical/cli.md#shards)
- [Rerun on save](./rerun-on-save.md), which keeps your selection while you edit.
