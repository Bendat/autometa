---
title: "Coming from cucumber-js"
sidebar_label: "From cucumber-js"
description: "What a cucumber-js suite's tables, steps and command-line options become in Autometa."
slug: /migrating/coming-from-cucumber-js
---

# Coming from cucumber-js

This page is for you if you have a cucumber-js suite. Features, Cucumber expressions and tag expressions read the same way; what changes is where steps live and how they reach the world.

## Steps and the world

| cucumber-js | Autometa |
| --- | --- |
| `Given`, `When`, `Then` imported from the library | the same names, taken from a node of the [suite tree](../guide/part-1/install-and-run.md) |
| `this` is the world in a `function` step | the same; an arrow function takes the world after the expression's parameters |
| `setWorldConstructor` | [state and fixtures](../guide/part-2/fixtures-and-scopes.md) declared on the root |
| `defineParameterType` | [`defineParameterType`](../how-to/steps-and-data/cucumber-expressions.md#define-the-types-you-need), listed on a node |
| a regular expression step | the same; groups arrive as strings, then the world |

## Command line

| cucumber-js | Autometa |
| --- | --- |
| `--tags` | `--tags` |
| `--dry-run` | `--dry-run` |
| `--retry <n>` | [`--retries <n>`](../how-to/running/flaky-scenarios.md), with a `test.timeout` |
| `--parallel <n>` | [`--workers <n>`](../how-to/running/parallel-feature-files.md), on the standalone runtime |
| `--format message:<path>` | [`--format messages:<path>`](../reference/technical/messages.md), on the standalone runtime |

## Data tables

| cucumber-js | Autometa |
| --- | --- |
| a `DataTable` handler parameter | `table` on the world |
| `table.raw()`, `rows()`, `hashes()`, `rowsHash()`, `transpose()` | the same, with the same behaviour |
| the table's cells | strings, as in cucumber-js |
| a handler with the wrong number of parameters fails at run time | a step declares its table, `{ table: tableOf() }`; one that declares none fails on a table the feature gives it ([AM2302](../reference/technical/error-codes.md#am2302)), and `tableOf().optional()` takes a step with or without one |
