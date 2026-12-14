---
title: "What Autometa is"
sidebar_label: "What Autometa is"
description: "What Autometa is, who it is for, the four hosts that run it and where to start reading."
slug: /guide/what-autometa-is
---

# What Autometa is

Autometa runs Gherkin features against TypeScript code you write. This page says what that means, who it is for and where to start.

## What you write

You write two kinds of file.

- A **feature** says what the system should do, in the words of the people who ask for it. It is plain Gherkin: "Given the café is open", "When a customer orders a latte", "Then the café accepts the order". A feature has no routes, no status codes and no JSON in it.
- A **step** is a TypeScript function that carries out one phrase of a feature. It calls the API, drives the browser or checks a value, and it receives a **world**: the assertions, the HTTP client, the environment and the values the scenario has kept so far.

Your steps live in a **suite tree**: a root, with groups under it and modules under those. The tree has the shape of your folders, and a feature sees the steps of its own node and of the nodes above it. A small suite is one root. A suite for several services is a group for each.

Autometa does the rest: it matches each phrase to a step, builds a fresh world for each scenario, runs the hooks around it, retries and quarantines flaky scenarios when you ask, and reports the run as text, as a stream of Cucumber Messages and as a report you can open in a browser.

## Who it is for

Autometa is for teams who test behaviour through an interface: an HTTP API, a web page, or both. It is written for TypeScript projects, and every value a step reads (the environment, the response of a call, a value kept for a later step) is typed.

It suits a suite that is read by people who do not write TypeScript, because the features hold the behaviour and the steps hold the mechanics.

## Four hosts, one suite

A **host** is the program that runs your scenarios. The same suite, with the same features and the same steps, runs on any of the four.

| Host | Choose it when |
| --- | --- |
| **Standalone runtime** (`autometa run --standalone`) | You want one tool and the fewest moving parts. It is the host this guide teaches first, and the one Autometa recommends. |
| **Playwright** | You test a web page, and want its browser tooling, traces and Autometa's Gherkin reporter. |
| **Vitest** | Your team already runs its tests with Vitest and wants the features beside them. |
| **Jest** | Your team already runs its tests with Jest and wants the features beside them. |

A host adds a small config file and one package. Nothing in your features or your steps names it.

## Where to start

1. The [Quick start](./quick-start.md) installs Autometa and runs one scenario in about five minutes.
2. [The café](./part-1/the-cafe.md) is the guide proper: one project, built a chapter at a time, each chapter ending with something that runs.
3. The How-to pages answer "how do I do X?" once you have a suite. [Choose a host](../how-to/running/runners.md) is the place to pick Vitest, Jest or Playwright.
4. The Reference pages say exactly what each function, command and file does. [Packages and imports](../reference/api/packages-and-imports.md) is the map of what you import.
5. The Concepts pages explain why Autometa behaves as it does. [How a run works](../concepts/how-a-run-works.md) is the first.

:::info Coming from Autometa v0
Autometa v0 used decorators and a builder, and its documentation is no longer part of this site. [Autometa v0](../migrating/autometa-v0.md) says where it is kept, and [Migrating from Autometa v0](../migrating/from-autometa-v0.md) maps what you wrote to the suite tree.
:::
