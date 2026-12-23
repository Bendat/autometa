---
title: "Choose and exclude scenarios with tags"
sidebar_label: "Tag filters"
description: "Select scenarios with a tag expression, and keep some out of every run with test.exclude."
slug: /how-to/running/tag-filters
---

# Choose and exclude scenarios with tags

Two things decide which scenarios a run starts. A **selection** says which ones you want this time, and it is yours to change for each run. An **exclusion** says which ones must not start whatever you select, and it belongs to the project. This page shows how to write each, how they combine, and how to run what the exclusion keeps out.

The scenarios on this page are tagged like this:

```gherkin title="features/orders.feature"
@orders
Feature: Ordering coffee

  @smoke
  Scenario: Order a single espresso
    Given the coffee bar is open
    When I order 1 espresso
    Then the order is accepted

  @smoke @wip
  Scenario: Pay with a loyalty card
    Given the coffee bar is open
    When I order 1 espresso
    Then the order is accepted

  @wip
  Scenario: Order by voice
    Given the coffee bar is open
    When I order 1 espresso
    Then the order is accepted

  @slow
  Scenario: Order a round for the whole office
    Given the coffee bar is open
    When I order 12 espresso
    Then the order is accepted
```

## Before you start

A suite whose features carry tags.

## Select scenarios for one run

A tag expression joins tags with `and`, `or` and `not`, and brackets group them. `--tags` (or `-t`) takes one, and so does the `AUTOMETA_TAGS` variable, which is handy in CI:

```bash
pnpm exec autometa run --tags @smoke                          # the two @smoke scenarios
pnpm exec autometa run --tags "(@smoke or @slow) and not @wip"
AUTOMETA_TAGS=@smoke pnpm exec autometa run                   # the same as --tags @smoke
```

`test.tagFilter` is the selection a run has when nothing is typed. A selection you type **replaces** it, as `--tags` replaces a filter in Cucumber and `--grep` in Playwright:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps"] },
    test: { tagFilter: "not @slow" },
  },
});
```

`autometa run` runs everything but `@slow`. `autometa run --tags @slow` runs only `@slow`: the config's `not @slow` is gone for that run. That is what you want for a filter that is a default, and it is what you do not want for a scenario that must never start, which is what the next section is for.

## Keep scenarios out of every run

`test.exclude` is a tag expression that no selection can drop. It is joined to whichever selection wins as `(<selection>) and not (<exclude>)`, or is `not (<exclude>)` alone when nothing selects:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps"] },
    test: { exclude: "@wip" },
  },
  environments: {
    nightly: { test: { exclude: "@wip or @slow" } },
  },
});
```

A run names the exclusion before anything starts, so a scenario that does not run is not a mystery:

```text
$ pnpm exec autometa run --standalone
[autometa] Excluding @wip (test.exclude)
Feature: Ordering coffee
  ✓ Scenario: Order a single espresso (6 ms)
  ✓ Scenario: Order a round for the whole office (1 ms)
Environment: default | Total: 2 | Passed: 2 | Not selected: 2 | Duration: 11 ms
```

Selecting `@smoke` does not bring `@wip` back. `Pay with a loyalty card` is `@smoke` and `@wip`, and it is not selected:

```text
$ pnpm exec autometa run --standalone --tags @smoke
[autometa] Excluding @wip (test.exclude)
Feature: Ordering coffee
  ✓ Scenario: Order a single espresso (6 ms)
Environment: default | Total: 1 | Passed: 1 | Not selected: 3 | Duration: 10 ms
```

This holds on every host. The exclusion is part of the config, which Vitest, Jest, Playwright and the built-in runtime all read, so the same scenarios are left out under each. The standalone runtime counts them as not selected (`--verbose` lists them); Vitest, Jest and Playwright show them as skipped tests.

A profile's `test.exclude` replaces the default's, as a profile's other `test` keys do. `autometa run -e nightly` excludes `@wip or @slow`:

```text
$ pnpm exec autometa run --standalone -e nightly
[autometa] Excluding @wip or @slow (test.exclude)
Feature: Ordering coffee
  ✓ Scenario: Order a single espresso (11 ms)
Environment: nightly | Total: 1 | Passed: 1 | Not selected: 3 | Duration: 26 ms
```

## Run what the exclusion keeps out

Only one thing drops `test.exclude`: `--no-exclude`, or `AUTOMETA_NO_EXCLUDE=1`, which is what `--no-exclude` sets for the Vitest, Jest or Playwright process `autometa run` starts. The run says what it set aside:

```text
$ pnpm exec autometa run --standalone --tags @smoke --no-exclude
[autometa] Not excluding @wip: --no-exclude
Feature: Ordering coffee
  ✓ Scenario: Order a single espresso (7 ms)
  ✓ Scenario: Pay with a loyalty card (1 ms)
Environment: default | Total: 2 | Passed: 2 | Not selected: 2 | Duration: 15 ms
```

Which of the two to write is a question about the scenario. A scenario that is only not wanted by default (a slow one, one that needs a service) belongs in `test.tagFilter`, so `--tags @slow` can ask for it. A scenario that must not start in any run you can type (work in progress, one a team has agreed to leave out until a fix lands) belongs in `test.exclude`, and a person who wants it anyway says `--no-exclude` out loud.

## Skip a scenario

Tag a scenario, a rule or a feature `@skip` to stop it running without removing it:

```gherkin
  @skip
  Scenario: Order by phone
    Given the coffee bar is open
```

The report lists it and counts it, on every host, so it stays in sight:

```text
  ○ Scenario: Order by phone (skipped: skip-tag)
```

This is not the same as leaving it out of a selection. `--tags @skip` selects it and it is still skipped. To use another tag, set `test.skipTag`, a tag expression like the two above; an empty string gives `@skip` no meaning, for a project that already uses the word for something else:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps"] },
    test: { skipTag: "@skip or @broken" },
  },
});
```

## See the exclusion without running

`autometa list` counts what a run would start, so it leaves the excluded scenarios out and names the exclusion. `--no-exclude` counts them back in:

```text
$ pnpm exec autometa list --features
Profile: default, tags: not (@wip)
Excluding @wip (test.exclude)

Features:
  features/orders.feature  2 scenarios

Outside any group: 1 feature, 2 scenarios
```

The JSON listing has the same: its `tags` is the joined expression, and an `exclude` key names the exclusion. `autometa steps`, `autometa verify` and `autometa env check` also leave out the scenarios an exclusion keeps out, as a run does, and `AUTOMETA_NO_EXCLUDE=1` puts them back. A listing for a CI matrix repeats `--no-exclude` in each job's command when it was asked for with it.

## Mistakes the config catches

Both keys are checked when the config loads, by the same parser the run filters with, so an expression the config accepts is one a run can use. Brackets and nested `and`, `or` and `not` are fine. One that does not parse is refused with the parser's message and where it is in the config:

```text
ZodError: [
  {
    "code": "custom",
    "message": "Invalid tag expression \"(@wip or @slow\": Unmatched (",
    "path": [
      "environments",
      "nightly",
      "test",
      "exclude"
    ]
  }
]
```

A selection typed on the command line is checked before the first scenario starts. One that does not parse is [AM1206](../../reference/technical/error-codes.md#am1206), with exit code `2`, and it names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` in the config or `test.exclude` in the config).

See [Tag filtering](../../reference/technical/cli.md#tag-filtering) in the CLI reference for the precedence rules, and the [configuration reference](../../reference/technical/configuration.md) for `test.tagFilter` and `test.exclude`.

## Related

- [Select what runs](./select-what-runs.md): by group, module or path as well.
