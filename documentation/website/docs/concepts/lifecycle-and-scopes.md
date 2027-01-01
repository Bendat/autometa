---
title: "Lifecycle and scopes"
sidebar_label: "Lifecycle and scopes"
description: "The order hooks run in, the run, worker, vu, feature and scenario scopes, and what happens when one fails."
slug: /concepts/lifecycle-and-scopes
---

# Lifecycle and scopes

In what order does a run happen, how long does each thing live, and what does a failure take with it?

## Scopes

A fixture or hook belongs to a scope. `worker` is inside `run`, and `scenario` is inside everything. `feature` and `vu` stand side by side within a worker: neither is inside the other.

```mermaid
flowchart TD
    Run["run: everything one command runs"] --> Worker["worker: one test file or one process, by host"]
    Worker --> Feature["feature: one feature file"]
    Worker --> Vu["vu: one virtual user of a load"]
    Feature --> Scenario["scenario: one scenario or outline row"]
    Vu --> Scenario
```

A **fixture** is created the first time something reads it and torn down when its scope ends, the last created first. It reads only fixtures of its own scope or of a scope above it in the diagram. A `Rule:` has hooks but no scope of its own, and `vu` has fixtures but no hooks.

| Hooks | Run | World |
| --- | --- | --- |
| `BeforeRun`, `AfterRun` | once per run | run |
| `BeforeAll`, `AfterAll` | once per worker | worker |
| `BeforeFeature`, `AfterFeature` | around a feature file | feature |
| `BeforeRule`, `AfterRule` | around each `Rule:` | feature, plus `rule` |
| `Before`, `After` | around each scenario | scenario |
| `BeforeStep`, `AfterStep` | around each step | step |

A world holds what its scope can reach and nothing narrower. Only scenario and step worlds are fresh for every scenario, so what you put in `state` is that scenario's alone. Feature, worker and run worlds are shared: treat them as read-only unless you mean to share a change.

## Once for each virtual user

In a [load](../how-to/running/run-a-load-test.md), many virtual users run your scenarios at once. A `vu` fixture is built on a user's first read, kept for all of that user's iterations and torn down when the load ends, so [each user signs in once](../how-to/running/run-a-load-test.md#sign-in-once-per-virtual-user). Two users in one process have an instance each. On every other run there is one user in a process, and `vu` behaves as `worker`, so the same suite runs both ways.

A `feature` fixture and a `vu` fixture cannot read each other. A user keeps theirs from one feature file to the next, and every user shares a feature file's, so a feature fixture that read one user's session would hand it to all of them. A `worker` fixture cannot read a `vu` one for the same reason.

If a `vu` fixture cannot be built, the iteration that read it fails, and the user builds it again in their next one. When the load ends, the users' fixtures are torn down before the `AfterAll` hooks and the worker's fixtures, so a user's cleanup can still use what those hold.

## Execution order

```mermaid
sequenceDiagram
  participant Process
  participant Feature
  participant Scenario
  participant Step

  Process->>Process: BeforeRun, BeforeAll
  Feature->>Feature: BeforeFeature
  Feature->>Feature: BeforeRule (at each Rule)
  loop each scenario
    Scenario->>Scenario: Before
    loop each step
      Step->>Step: BeforeStep, step, AfterStep
    end
    Scenario->>Scenario: After
  end
  Feature->>Feature: AfterRule
  Feature->>Feature: AfterFeature
  Process->>Process: AfterAll, AfterRun
```

A scenario with no steps of its own is skipped before it starts, so none of its hooks run.

### Backgrounds

A scenario runs the Feature's `Background` steps first, then its Rule's `Background` steps, then its own steps. Each
Background step is a step of the scenario like any other, with its own step hooks and events, and it owns what it
attaches.

```gherkin title="features/loyalty.feature" file=examples/cli-tags-dry-run/configs/rule-background/features/loyalty.feature region=backgrounds
Feature: Loyalty points

  Background:
    Given the café is open

  Rule: Members pay with points

    Background:
      Given Maya has 20 loyalty points

    Scenario: Maya pays for an espresso
      When Maya pays 5 points for an espresso
      Then Maya has 15 points left
```

```ts title="steps/loyalty.steps.ts" file=examples/cli-tags-dry-run/configs/rule-background/steps/loyalty.steps.ts region=rule-background-step
Given("Maya has {int} loyalty points", (points: number, { app, attach }) => {
  app.card.points = points;
  // Recorded on this Background step, in every scenario of the Rule.
  attach("loyalty card", { member: "Maya", points });
});
```

### Hooks for a rule

`BeforeRule` runs before the first scenario of each `Rule:`, and `AfterRule` after its last, inside the feature's own hooks. A scenario written outside any rule meets neither. The hook's world is the feature world plus `rule`, with its `name` and `tags`, and it has no `state`.

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();

root.BeforeRule(({ rule, log }) => log(`starting ${rule.name}`));
root.AfterRule(({ rule, log }) => log(`finished ${rule.name}`));
```

## Hook ordering

Hooks due at the same point are ordered by, in turn:

1. **`order`**, a number that defaults to `5`. `Before*` hooks run the lowest first, `After*` hooks the highest first.
2. **The node.** `Before*` hooks run root, then group, then module. `After*` hooks run module, then group, then root.
3. **Registration.** Within a node, `Before*` hooks run in the order they were registered and `After*` hooks in the reverse.

So teardown mirrors setup, and a module's `After` can still use what the root's `Before` opened.

```mermaid
flowchart LR
    R1["root Before"] --> G1["group Before"] --> M1["module Before"] --> S["steps"] --> M2["module After"] --> G2["group After"] --> R2["root After"]
```

`order` is compared before the node: a module's `Before({ order: 1 }, ...)` runs before the root's default `Before`.

## Hooks and step scoping

A hook reaches the features its node's steps reach. Under `modules.stepScoping: "scoped"` that is the features of the node and below it, so a group's hook never runs for a root feature. Under `"global"` every hook reaches every feature, so a hook a step relies on runs wherever the step does.

A `tags` option narrows a hook under either setting. It is one tag expression, matched against:

- for scenario and step hooks, the tags of the feature, rule, scenario and examples block;
- for rule hooks, the tags of the rule and its feature;
- for feature hooks, the feature's tags.

## When something fails

- **A step fails:** the steps after it do not run. `AfterStep` and `After` hooks do.
- **A `Before` or `BeforeStep` hook fails:** the remaining hooks of that kind and the steps do not run. The `After` hooks do.
- **A `BeforeRun`, `BeforeAll`, `BeforeFeature` or `BeforeRule` hook fails:** every scenario that needs it fails with its error, without running its own hooks or steps. The `After` hooks still run. Vitest does not run those scenarios and fails the file instead.
- **An `After*` hook fails:** the others still run, and so do cleanups and fixture teardowns. A failure after the scenarios have finished (`AfterFeature`, `AfterRule`, `AfterAll`, `AfterRun`) leaves them as they were and fails the run.

Several errors are reported as one, `Multiple errors occurred while running teardown hooks` or `... during scenario execution`, with each on its `cause`. Each failed hook also raises its own [`error` event](../reference/technical/events.md), with `phase: "hook"`.

## Step timeouts

A step or a hook can have a `timeout` of its own, in milliseconds or as a string such as `"5s"`. It fails the step or hook that overruns. It cannot extend the scenario's `test.timeout`, and it cannot cancel the code: a handler that has timed out may go on running, so use its `signal` or your client's own timeout when the work must stop. See [Timeouts and duration strings](../reference/api/suite-tree-api.md#timeouts-and-duration-strings).

## Run-wide and worker-wide hooks

`BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` are for work that happens once. Most such work is better written as a fixture whose `cleanup` closes what it opened.

A worker is a different thing on each [host](./hosts.md). A run is one command, so `run` scope and its hooks load only where a host can do them once for the whole run: the standalone runtime, with or without [workers](../how-to/running/share-set-up-data.md). Elsewhere the feature is refused ([AM2534](../reference/technical/error-codes.md#am2534)). A `run` fixture's value is plain data, because every part of the run reads the same value ([why](../reference/api/suite-tree-api.md#a-run-fixtures-value-is-data)).

## A worked example

A root and a group each register a pair of scenario hooks:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();

root.Before(({ log }) => log("before root"));
root.After(({ log }) => log("after root"));
```

```ts title="src/groups/counter/node.ts"
import { root } from "../../suite";

export const counter = root.group("counter");

counter.Before(({ log }) => log("before counter"));
counter.After(({ log }) => log("after counter"));
counter.Given("Maya is at the counter", ({ log }) => log("step"));
```

A scenario on the `counter` group that uses the step runs `before root`, `before counter`, `step`, `after counter`, `after root`.

## Where this shows up

- [Hooks](../reference/api/suite-tree-api.md#hooks): registering them, and every option.
- [Fixtures](../reference/api/suite-tree-api.md#fixtures) and [Scopes on each host](../reference/api/suite-tree-api.md#scopes-on-each-host).
- [Fixtures and scopes](../guide/part-2/fixtures-and-scopes.md), in the guide.
