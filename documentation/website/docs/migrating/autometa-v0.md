---
title: "Autometa v0"
sidebar_label: "Autometa v0 docs"
description: "What Autometa v0 was, where its documentation is kept, and how to move a v0 project to v1."
slug: /migrating/autometa-v0
---

# Autometa v0

Autometa v0 was the line of releases before v1: one `App`, one `World`, and step files that the runner found by their names. Its main package is `@autometa/runner`, whose last v0 release is `0.6.4`.

This site documents v1 only. The v0 pages are kept in the repository, at the commit that carries the last v0 release of `@autometa/runner`:

- [The v0 documentation folder](https://github.com/Bendat/autometa/tree/%40autometa%2Frunner%400.6.4/documentation/website/docs) at the tag `@autometa/runner@0.6.4`. The pages are Markdown and MDX and read well on GitHub: start with `cucumber/test_runner/getting_started.mdx`.

If you have a v0 project and want to move it to v1, follow [Migrating to v1](./from-autometa-v0.md). It maps each v0 idea to its place in the suite tree, with before and after code, and moves a project in one pass.

Related pages: [The v0 parameter types](./v0-parameter-types.md) and [Migrating a v0 event subscriber](./v0-event-subscribers.md).
