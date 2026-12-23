---
title: "Quarantine a scenario"
sidebar_label: "Quarantine a scenario"
description: "List a scenario that fails for a known reason, so that it runs and reports without failing the run."
slug: /how-to/running/quarantine-a-scenario
---

# Quarantine a scenario

A quarantined scenario still runs and still reports its failure, but the failure does not fail the run.

## Before you start

A scenario that fails for a reason you know and someone is fixing. In the café, it does not accept vouchers yet, so this one fails:

```gherkin title="src/features/vouchers.feature" file=examples/cafe-guide/src/features/vouchers.feature
Feature: Vouchers

  Scenario: Paying with a voucher
    When a customer orders a latte and pays with a voucher
    Then the café accepts the order
```

## 1. List it

Add `autometa.quarantine.json` to the project root, the folder of the config file. Each entry names the feature and the scenario, with a reason, an owner and the day it began:

```json title="autometa.quarantine.json" file=examples/cafe-guide/autometa.quarantine.json
{
  "version": 1,
  "entries": [
    {
      "feature": "src/features/vouchers.feature",
      "scenario": "Paying with a voucher",
      "reason": "The café does not accept vouchers: it answers 501",
      "owner": "payments-team",
      "since": "2026-12-14"
    }
  ]
}
```

`expires` and `issue` are optional. [The quarantine file](../../reference/technical/quarantine.md#the-keys) has every key, and how to name one row of an outline.

## 2. Run

```bash
pnpm exec autometa run
```

## Check it worked

The standalone runtime marks the scenario `◇`, counts it as `Held` rather than `Passed` or `Failed`, and lists it with its reason under the summary. Vitest and Playwright report it as a skipped test; Jest reports it as passed with a warning.

## 3. Take it out again

When the scenario passes first time, the run warns that the entry holds nothing ([AM7005](../../reference/technical/error-codes.md#am7005)). `pnpm exec autometa run --strict` fails it, which is a gate for removing the entry.

## Related

- [The quarantine file](../../reference/technical/quarantine.md)
- [Retry failed scenarios](./flaky-scenarios.md), for a scenario that fails now and then.
