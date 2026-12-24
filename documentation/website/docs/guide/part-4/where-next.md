---
title: "Where next"
sidebar_label: "19 Where next"
description: "What the café did not need, listed by what you want to do next."
slug: /guide/where-next
---

# Where next

By the end of this chapter you know where to look for whatever your own suite needs that the café did not.

## Start your own suite

- From nothing: the [Quick start](../quick-start.md), then [Best practices](../../how-to/project/best-practices.md) for how to lay out what you add.
- In a repository with several applications: [Monorepos](../../how-to/project/monorepos.md).
- From another tool: [cucumber-js](../../migrating/coming-from-cucumber-js.md), [Cucumber JVM](../../migrating/coming-from-cucumber-jvm.md), [Karate](../../migrating/coming-from-karate.md) or [Autometa 0.x](../../migrating/from-autometa-v0.md).

## Write more scenarios

- Phrases with parameters of your own: [Cucumber expressions](../../how-to/steps-and-data/cucumber-expressions.md).
- Tables that become objects: [Data tables](../../reference/api/data-tables.md).
- Values that no other scenario has: [Unique test data](../../how-to/steps-and-data/unique-test-data.md).
- Checks of your own, or from another library: [Assertion plugins](../../how-to/assertions/assertion-plugins.md).
- Step classes: [Standard decorators](../../how-to/steps-and-data/standard-decorators.md).

## Test more of the system

- Steps over an API, with no step code: [Technical HTTP steps](../../how-to/http-and-apis/technical-http-steps.md) and [Mapped HTTP steps](../../how-to/http-and-apis/mapped-http-steps.md).
- A contract to hold the API to: [OpenAPI](../../how-to/http-and-apis/openapi.md).
- What a service does with an event: [Test an event consumer](../../how-to/http-and-apis/test-an-event-consumer.md).
- A database or another service that the run needs first: [Start the services a run needs](../../how-to/running/services-for-a-run.md).
- A browser: [Use the browser and request fixtures](../../how-to/running/playwright-browser.md).

## Run it your way

- Only part of the suite: [Select what runs](../../how-to/running/select-what-runs.md).
- While you write: [Rerun on save](../../how-to/running/rerun-on-save.md).
- Before anything runs: [Which check to run](../../how-to/checking/which-check-to-run.md).

## Feed other tools

- Your own reporting, as the run happens: [Listen to events](../../how-to/ci-and-reporting/listen-to-events.md).
- The run as a file other tools read: [Messages](../../how-to/ci-and-reporting/messages-stream.md).
- TestRail: [TestRail and Cucumber reports](../../how-to/integrations/testrail-cucumber.md).

## Understand it, and look things up

- Why a run does what it does: [How a run works](../../concepts/how-a-run-works.md) and [The suite tree](../../concepts/suite-tree-and-scoping.md).
- Every command and flag: [Command line](../../reference/technical/cli.md). Every setting: [Configuration](../../reference/technical/configuration.md).
- An `AM` code a run printed: [Error codes](../../reference/technical/error-codes.md).

## What you have now

The café is a finished suite: features in the business's language, steps that call an API, a tree of groups and modules, hooks and tags, checks that run before anything does, four hosts, a CI workflow and a report. Its source is [`examples/cafe-guide`](https://github.com/Bendat/autometa/tree/main/examples/cafe-guide), and the code in these chapters is checked against it.
