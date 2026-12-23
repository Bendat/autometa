---
title: "Coming from Cucumber-JVM"
sidebar_label: "From Cucumber-JVM"
description: "What each Cucumber-JVM data table call becomes in Autometa."
slug: /migrating/coming-from-cucumber-jvm
---

# Coming from Cucumber-JVM

This page is for you if you know Cucumber-JVM's `DataTable` and want the same call on `table`, the world's table in an Autometa step. [Data tables](../reference/api/data-tables.md) describes each accessor.

## Data tables

| Cucumber-JVM | Autometa |
| --- | --- |
| `table.cells()`, `table.asLists()` | `table.raw()` |
| `table.values()`, `table.asList()` | `table.raw().flat()` |
| `table.asMaps()`, `table.entries()` | `table.hashes()` |
| `table.asMap()` (key/value) | `table.rowsHash()` |
| `table.asMap()` with a blank top-left cell | `table.hashesBy()` |
| `table.row(i)` | `table.row(i)` (grid row, header is row 0) |
| `table.column(i)` | `table.column(i)` (grid column, header cell included) |
| `table.cell(r, c)` | `table.cell(r, c)` |
| `table.rows(from)`, `table.rows(from, to)` | `table.subTable(from, 0)`, `table.subTable(from, 0, to)` |
| `table.columns(from, to)` | `table.subTable(0, from, undefined, to)` |
| `table.subTable(fromRow, fromColumn, toRow, toColumn)` | `table.subTable(fromRow, fromColumn, toRow, toColumn)` (to is exclusive) |
| `table.height()`, `table.width()`, `table.isEmpty()` | `table.height`, `table.width`, `table.isEmpty` (properties) |
| `table.transpose()`, `@Transpose` | `table.transpose()` |
| `@DataTableType` (entry, row, table) | `defineTableType({ entry })`, `({ row })` or `({ table })`, registered with `tableTypes` and named in a step's `{ table }` option (see [Typed tables](../reference/api/data-tables.md#typed-tables)) |
| `asList(Author.class)`, `asMaps(...)`, the default object mapper | `table.hashes()` mapped in the step, or `asInstances(Class)` |
| `expected.diff(actual)` | `ensure(actual).toMatchTable(expected)` |
| `expected.unorderedDiff(actual)` | `ensure(actual).toMatchTableInAnyOrder(expected)` |
| `hasTheSameRowsAs(expected)` (Hamcrest) | `toMatchTable` / `toMatchTableInAnyOrder` |
| an empty cell is `null` | an empty cell is `""` |
| `[blank]` replacement token | none: an empty cell is already `""`; define a [parameter type](../how-to/steps-and-data/cucumber-expressions.md) for any other token |

TypeScript has no run-time types for a default object mapper to target, so the conversion is written in the step:
a map over `hashes()`, or `asInstances(Class)`.
