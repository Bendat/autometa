---
title: "Retries, repeats and quarantine"
sidebar_label: "15 Retries, repeats and quarantine"
description: "Retry a scenario that fails now and then, repeat it to find out how often, and hold a known failure so it does not fail the run."
slug: /guide/retries-repeats-and-quarantine
---

# Retries, repeats and quarantine

By the end of this chapter you know which of the café's scenarios is flaky and how often it fails, and the one known failure runs and reports without failing the run.

## Retry a scenario

The café's loyalty service is slow to wake: its first answer about Sam is a 503. This scenario asks once:

```gherkin title="src/features/loyalty/waking.feature" file=examples/cafe-guide/src/features/loyalty/waking.feature region=loyalty-flaky-feature
Scenario: The loyalty service is slow to wake
  When I look up the card of Sam
  Then the service answered
  And the card shows 4 stamps for Sam
```

```ts title="src/glue/loyalty/loyalty.steps.ts" file=examples/cafe-guide/src/glue/loyalty/loyalty.steps.ts region=loyalty-flaky
// The loyalty service is slow to wake: its first answer about Sam is a 503. The step fails, the run tries the scenario again,
// and it passes. The scenario is reported as flaky, and the run is green.
Then("the service answered", ({ state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
});
```

The config lets a scenario that fails run again:

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-test
// A scenario that fails is run again, up to twice. One that passes on a retry is reported as flaky.
test: { retries: 2, timeout: "30s" },
```

```bash
pnpm exec autometa run --standalone src/features/loyalty/waking.feature
```

```text title="Output" output=run-flaky
Feature: A slow loyalty service
  ✓ Scenario: The loyalty service is slow to wake (flaky: passed on attempt 2 of 3) (5 ms)
    attempt 1 failed: expect(received).toHaveStatus(200)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

The run is green, and the line still says what happened: the scenario is **flaky**. Each attempt is a whole run of the scenario, with a new world and its own hooks. Retries need a `test.timeout`, which holds each attempt.

<details>
<summary><code>src/features/loyalty/waking.feature</code>, <code>src/glue/loyalty/loyalty.steps.ts</code> and <code>autometa.config.ts</code> at this point</summary>

```gherkin title="src/features/loyalty/waking.feature" file=examples/cafe-guide/src/features/loyalty/waking.feature
Feature: A slow loyalty service

  Scenario: The loyalty service is slow to wake
    When I look up the card of Sam
    Then the service answered
    And the card shows 4 stamps for Sam
```

```ts title="src/glue/loyalty/loyalty.steps.ts" file=examples/cafe-guide/src/glue/loyalty/loyalty.steps.ts
import { Then, When } from "#groups/loyalty";

When("I look up the card of {word}", async (holder: string, { app, state }) => {
  state.card = await app.cards.cardOf(holder);
});

Then("the card shows {int} stamps for {word}", (stamps: number, holder: string, { state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
  ensure(state.card.data).toEqual({ holder, stamps });
});

// The loyalty service is slow to wake: its first answer about Sam is a 503. The step fails, the run tries the scenario again,
// and it passes. The scenario is reported as flaky, and the run is green.
Then("the service answered", ({ state, ensure }) => {
  ensure(state.card).toHaveStatus(200);
});
```

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/stages/retries/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts", "src/glue/**/node.ts", "src/glue/**/*.steps.ts"],
    },
    // A scenario that fails is run again, up to twice. One that passes on a retry is reported as flaky.
    test: { retries: 2, timeout: "30s" },
    modules: {
      stepScoping: "scoped",
      // Each folder of src/features is a group, and each folder inside one is a module: orders, with counter and takeaway,
      // and loyalty. A feature that sits directly in src/features is the root's.
      discover: "src/features",
    },
    // A customer's name is personal: wherever Autometa writes a request, a response or a failed check, it is hidden.
    reporting: { mask: { fields: ["**.customer"] } },
    // The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
    openapi: { specs: { cafe: { source: "openapi.json" } } },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
```

</details>

## Repeat it

One retry says the scenario can pass. To find out how often it fails, turn retries off and run it five times:

```bash
pnpm exec autometa run --standalone --retries 0 --repeat 5 src/features/loyalty/waking.feature
```

```text title="Output" output=run-repeat
Feature: A slow loyalty service
  ✗ Scenario: The loyalty service is slow to wake (1 of 5 failed) (5 ms)
    ✓ Before
        starting "The loyalty service is slow to wake"
    ✓ When I look up the card of Sam
        attached GET /cards/Sam 503 (text/plain, 389 B)
    ✗ Then the service answered  src/features/loyalty/waking.feature:6
        EnsureError: expect(received).toHaveStatus(200)
        Expected response status to be 200

        Expected: '200'
        Received: 503

        src/glue/loyalty/loyalty.steps.ts:18:22
          16 | // and it passes. The scenario is reported as flaky, and the run is green.
          17 | Then("the service answered", ({ state, ensure }) => {
        > 18 |   ensure(state.card).toHaveStatus(200);
             |                      ^
          19 | });
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ○ And the card shows 4 stamps for Sam
    ✓ After
        failed: "The loyalty service is slow to wake"
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
```

Every repetition has to pass, so one failure in five fails the scenario, and the block shows the first one that failed. The service wakes once and then stays awake, so only the first of the five failed. The exit code is `1`.

A retry asks "did it pass once?". A repetition asks "does it pass every time?". [Retry failed scenarios](../../how-to/running/flaky-scenarios.md) and [Repeat scenarios](../../how-to/running/repeat-runs.md) say the rest.

## Hold a failure you know about

The café does not accept vouchers. It answers 501, and no retry changes that:

```gherkin title="src/features/vouchers.feature" file=examples/cafe-guide/src/features/vouchers.feature
Feature: Vouchers

  Scenario: Paying with a voucher
    When a customer orders a latte and pays with a voucher
    Then the café accepts the order
```

```ts title="src/steps/vouchers.steps.ts" file=examples/cafe-guide/src/steps/vouchers.steps.ts
import { type OrderReply, When } from "../suite";

When("a customer orders a {drink} and pays with a voucher", async (name, { http, state }) => {
  state.order = await http.route("orders").data({ drink: name, payment: "voucher" }).returns<OrderReply>().post();
});
```

Deleting the scenario loses the question. Leaving it red trains everyone to ignore a red run. A **quarantine** entry keeps it running and stops it failing the run. Add `autometa.quarantine.json` beside the config:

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

Each entry says which scenario, why, who is fixing it and since when.

```bash
pnpm exec autometa run --standalone src/features/vouchers.feature
```

```text title="Output" output=run-held
Feature: Vouchers
  ◇ Scenario: Paying with a voucher (quarantined: The café does not accept vouchers: it answers 501, payments-team, since 2026-12-14) (5 ms)
    attempt 1 failed: expect(received).toHaveStatus(201)
    attempt 2 failed: expect(received).toHaveStatus(201)
    ✓ Before
        starting "Paying with a voucher"
    ✓ When a customer orders a latte and pays with a voucher
        attached POST /orders 501 (text/plain, 389 B)
    ✗ Then the café accepts the order  src/features/vouchers.feature:6
        EnsureError: expect(received).toHaveStatus(201)
        Expected response status to be 201

        Expected: '201'
        Received: 501

        src/steps/ordering.steps.ts:16:23
          14 | // #region order-then
          15 | Then("the café accepts the order", ({ state, ensure }) => {
        > 16 |   ensure(state.order).toHaveStatus(201);
             |                       ^
          17 | });
        2 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
    ✓ After
        failed: "Paying with a voucher"
Environment: default | Total: 1 | Held: 1 | Duration: 300 ms
quarantined: 1 held, 0 passing
  ◇ Vouchers › Paying with a voucher (The café does not accept vouchers: it answers 501; payments-team, since 2026-12-14)
```

The scenario ran, failed three times, and was **held**: counted apart from passed and failed, and listed under the summary. Its steps and last error are still printed, so you can see that it fails for the reason you wrote down. The report counts it as Held too. The other hosts, in chapter 16, show it as a skipped test, and Jest as a passed one with a warning.

## Run it

An entry is for a failure, so an entry for a scenario that passes is stale. Try one: add a second entry, for a scenario that passes.

```json title="autometa.quarantine.json" file=examples/cafe-guide/integration/drafts/stale.quarantine.json
{
  "version": 1,
  "entries": [
    {
      "feature": "src/features/vouchers.feature",
      "scenario": "Paying with a voucher",
      "reason": "The café does not accept vouchers: it answers 501",
      "owner": "payments-team",
      "since": "2026-12-14"
    },
    {
      "feature": "src/features/ordering.feature",
      "scenario": "A customer orders a latte",
      "reason": "The till lost orders before lunch",
      "owner": "counter-team",
      "since": "2026-12-01"
    }
  ]
}
```

Then run that feature with `--strict`:

```bash
pnpm exec autometa run --standalone --strict src/features/ordering.feature
```

```text title="Output" output=run-stale-entry
Feature: Ordering a drink
  ✗ Scenario: A customer orders a latte (5 ms)
    ✓ Before
        starting "A customer orders a latte"
    ✓ When a customer orders a latte
        attached POST /orders 201 (text/plain, 389 B)
    ✓ Then the café accepts the order
    ✓ And the order is for a latte
    ✓ After
        passed: "A customer orders a latte"
    DiagnosticError: AM7005: "A customer orders a latte" passed in every repetition, first time, so its quarantine entry (autometa.quarantine.json, entries[1]) holds nothing. Remove the entry. Owner: counter-team, since 2026-12-01. Reason: The till lost orders before lunch. The run is strict (--strict), so a quarantined scenario that passes fails it.

    10 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Environment: default | Total: 1 | Failed: 1 | Duration: 300 ms
quarantined: 0 held, 1 passing: remove the entries of the passing ones from autometa.quarantine.json (AM7005)
  ✓ Ordering a drink › A customer orders a latte (The till lost orders before lunch; counter-team, since 2026-12-01)
```

Without `--strict` the run passes and warns ([AM7005](../../reference/technical/error-codes.md#am7005)). With it, a fixed scenario cannot stay in the file. Remove the second entry again.

## What you have now

A flaky scenario that is named as one, a way to measure how flaky it is, and a known failure with a reason, an owner and a date that does not hide anything else. [The quarantine file](../../reference/technical/quarantine.md) has every key.

## Next

[Choose a host](./choose-a-host.md) runs the same suite on Vitest, Jest and Playwright.
