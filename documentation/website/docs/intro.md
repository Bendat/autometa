---
sidebar_position: 1
---

# Autometa v1 Docs

Autometa v1 runs Gherkin features on Jest, Vitest, Playwright or its own built-in runtime. You write your step definitions as a **suite tree**: a root, groups and modules that sit in the same folders as your features, with the steps, hooks, fixtures, state and environment each node needs. This site documents the release you can install from the public registry today.

## What you can expect

- **Task-focused guides** that start from an empty folder and end with a project running on every runner. The finished project, a small café, is in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe).
- **Architecture notes** describing how the coordinator, executors, scopes and plugins cooperate at runtime.
- **Reference docs** you can trust during delivery. Callouts highlight when a feature still varies by runner or package version.

## Where to start

1. Read [Getting Started](getting-started/intro) for the prerequisites and the shape of a project.
2. Follow [Installation](getting-started/installation) for the runner-specific setup tabs.
3. Build a project step by step with [From scratch](getting-started/from-scratch), then read [Write a project as a suite tree](getting-started/suite-tree) for fixtures, state, environment variables and step packs.
4. Use the [suite tree reference](reference/suite-tree-api) and the [error codes](reference/error-codes) when you need the details.

:::tip Looking for Autometa v0?
The v0 documentation is no longer part of this site. [Autometa v0](/docs/migrating/autometa-v0) says where it is kept. If you are moving a v0 project to v1, start with [Migrating to v1](getting-started/migration-v1).
:::
