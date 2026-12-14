---
title: "Autometa v1 Docs"
sidebar_label: "What Autometa is"
description: "What Autometa is, who it is for, and where to start reading."
slug: /guide/what-autometa-is
---

# Autometa v1 Docs

Autometa v1 runs Gherkin features on Jest, Vitest, Playwright or its own built-in runtime. You write your step definitions as a **suite tree**: a root, groups and modules that sit in the same folders as your features, with the steps, hooks, fixtures, state and environment each node needs. This site documents the release you can install from the public registry today.

## What you can expect

- **Task-focused guides** that start from an empty folder and end with a project running on every runner. The finished project, a small café, is in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe).
- **Architecture notes** describing how the coordinator, executors, scopes and plugins cooperate at runtime.
- **Reference docs** you can trust during delivery. Callouts highlight when a feature still varies by runner or package version.

## Where to start

1. Read [Getting Started](./getting-started.md) for the prerequisites and the shape of a project.
2. Follow [Installation](./installation.md) for the runner-specific setup tabs.
3. Build a project step by step with [From scratch](./from-scratch.md), then read [Write a project as a suite tree](./suite-tree.md) for fixtures, state, environment variables and step packs.
4. Use the [suite tree reference](../reference/api/suite-tree-api.md) and the [error codes](../reference/technical/error-codes.md) when you need the details.

:::tip Looking for Autometa v0?
The v0 documentation is no longer part of this site. [Autometa v0](/docs/migrating/autometa-v0) says where it is kept. If you are moving a v0 project to v1, start with [Migrating to v1](../migrating/from-autometa-v0.md).
:::
