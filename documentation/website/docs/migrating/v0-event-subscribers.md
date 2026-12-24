---
title: "Migrating a v0 event subscriber"
sidebar_label: "v0 event subscribers"
description: "Turn a v0 EventSubscriber class into an Autometa v1 event listener."
slug: /migrating/v0-event-subscribers
---

# Migrating a v0 event subscriber

In v0, an events module default-exported a class implementing `EventSubscriber`, with `@Bind` on each handler. In
v1, an events module is imported for its side effects and registers a listener object with `registerTestListener`.
There is no default-export contract. Handlers are called with the listener as `this`, so a class instance with fields
and private state works without `@Bind`.
`@autometa/bind-decorator` is gone in 1.0; see [Binding `this`](./from-autometa-v0.md#binding-this).

| v0 | v1 |
| --- | --- |
| `export default class X implements EventSubscriber` | `registerTestListener(new X())` at module level in a side-effect module listed in `events` |
| `@Bind` on each handler | Not needed: handlers run with the listener as `this` |
| `onFeatureStart` / `onFeatureEnd` | `onFeatureStarted` / `onFeatureCompleted` |
| `onScenarioStart` / `onScenarioEnd` | `onScenarioStarted` / `onScenarioCompleted` |
| `onStepStart` / `onStepEnd` | `onStepStarted` / `onStepCompleted` |
| `title` (feature) | `event.feature.name` |
| `title` (scenario) | `event.scenario.name` or `event.pickle.name` |
| `title`, `keyword` (step) | `event.step.text`, `event.step.keyword` |
| `tags` | `envelope.tags` or `event.pickle.tags` (feature, rule and scenario tags combined); `event.feature.tags` for the feature's own tags |
| `path` | `event.feature.uri` |
| `status` | `event.metadata.status` (step: `passed`, `failed`, `skipped`; scenario: also `pending`) |
| `error` | `event.metadata.error` (only present when `status` is `failed`) |
| Skipped scenarios: re-read the feature file, post `Skip` | `onScenarioCompleted` with `event.metadata.status === "skipped"` and `event.metadata.reason` (see [Skipped scenarios](../reference/technical/events.md#skipped-scenarios)) |
| Skipped features: a host-runner reporter at the end of the run | `onFeatureStarted` and `onFeatureCompleted` fire for a feature where every scenario is skipped |
| `try`/`catch` around every handler body | Not needed: a throwing listener is isolated (see [Listener errors](../reference/technical/events.md#listener-errors)) |
| `args` | `event.metadata.args`: the resolved arguments, so a `DataTable` instance is there when the step takes one |
| `table.asJson()` | The `DataTable` instance from `event.metadata.args` (`table.hashes()` gives one object per row keyed by the header; `table.raw()` the grid), or the raw rows (`string[][]`) as `envelope.table`. The v1 `DataTable` has no `asJson()` |

## Before and after: posting results to a test-management API

A v0 subscriber that remembers the feature path, collects step results and posts one result per scenario:

```ts title="v0: __subscribers__/results.subscribe.ts"
import { Bind } from "@autometa/bind-decorator";
import type { EventSubscriber } from "@autometa/events"; // v0

export default class ResultsSubscriber implements EventSubscriber {
  private featurePath = "";
  private caseId?: string;
  private steps: { text: string; status: string; table?: unknown }[] = [];

  @Bind
  onFeatureStart({ path }: { path: string }) {
    this.featurePath = path;
  }

  @Bind
  onScenarioStart({ tags }: { tags: string[] }) {
    this.caseId = tags.find((tag) => tag.startsWith("@C"))?.slice(2);
    this.steps = [];
  }

  @Bind
  onStepEnd({ title, status, args }: { title: string; status: string; args: unknown[] }) {
    const table = args.find((arg) => typeof (arg as any)?.asJson === "function");
    this.steps.push({ text: title, status, table: (table as any)?.asJson() });
  }

  @Bind
  async onScenarioEnd({ status, error }: { status: string; error?: Error }) {
    if (!this.caseId) return;
    await fetch("https://test-management.example.com/api/results", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        file: this.featurePath,
        caseId: this.caseId,
        status,
        comment: error?.message,
        steps: this.steps,
      }),
    });
  }
}
```

The same listener in v1. Register it in a module listed under `events`:

```ts title="v1: support/results.events.ts"
import {
  registerTestListener,
  type EventEnvelope,
  type ScenarioCompletedEvent,
  type ScenarioStartedEvent,
  type StepCompletedEvent,
  type TestListener,
} from "@autometa/autometa/events";
import { DataTable } from "@autometa/autometa/gherkin";

class ResultsListener implements TestListener {
  #caseId?: string;
  #steps: { text: string; status?: string; table?: unknown }[] = [];

  onScenarioStarted({ event }: EventEnvelope<ScenarioStartedEvent>) {
    this.#caseId = event.pickle.tags.find((tag) => tag.startsWith("@C"))?.slice(2);
    this.#steps = [];
  }

  onStepCompleted({ event }: EventEnvelope<StepCompletedEvent>) {
    const table = event.metadata?.args?.find((arg) => arg instanceof DataTable);
    this.#steps.push({
      text: event.step.text,
      status: event.metadata?.status,
      table: table instanceof DataTable ? table.hashes() : undefined,
    });
  }

  async onScenarioCompleted({ event }: EventEnvelope<ScenarioCompletedEvent>) {
    if (!this.#caseId) return;
    // If the API is down, this throws. The listener is isolated, so the scenario still passes and
    // the run gets one AM3101 warning.
    await fetch("https://test-management.example.com/api/results", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        file: event.feature.uri,
        caseId: this.#caseId,
        status: event.metadata?.status,
        comment: event.metadata?.error instanceof Error ? event.metadata.error.message : undefined,
        steps: this.#steps,
      }),
    });
  }
}

registerTestListener(new ResultsListener());
```

Notes on the port:

- A scenario the tag filter excludes reaches `onScenarioCompleted` too, with `status: "skipped"` and a `reason`, so
  the same listener can post the skipped cases. There is no need to re-read the feature file.
- `event.feature.uri` is the feature file path, available on every event that carries a feature, so there is no need to
  remember it from a feature-start handler.
- `onScenarioCompleted` is awaited inside the scenario's own test, so an async handler finishes before the worker moves
  on.
- If a step takes a table, the raw rows are also on the envelope as `table` (`string[][]`), when you do not need the
  `DataTable` helpers. The v1 `DataTable` has no `asJson()`; `hashes()` is the closest equivalent.

## Limits

See [Current limits](../reference/technical/events.md#current-limits) of listeners.
