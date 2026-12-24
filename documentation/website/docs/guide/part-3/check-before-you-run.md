---
title: "Check before you run"
sidebar_label: "14 Check before you run"
description: "Verify the project, find steps a feature cannot see, check the environment of this machine, and read what a run checks first."
slug: /guide/check-before-you-run
---

# Check before you run

By the end of this chapter you can ask, before any scenario runs, whether the project is wired correctly, whether every phrase has a step its feature can see, and whether this machine has what the scenarios need.

## Which check answers what

- **Is the project right?** `autometa verify` loads the config and every file, finds the step behind each phrase, and converts its arguments.
- **Which steps are wrong or left over?** `autometa steps` lists the undefined, ambiguous and out-of-scope ones, and the definitions no scenario uses.
- **Can this machine run it?** `autometa env check` asks whether each node has the variables it needs, in the profile you name.
- **What does a run look at first?** The preflight, which `autometa run` does before it starts.

The first three run no scenario, no hook and no fixture, so they take seconds and need no service.

## Run it

The counts below are those of the example's finished project, so yours are smaller.

A **scenario outline** is one scenario in a feature file and one run for each row of its examples. `verify` and `steps` read the files, so they count the outline once. `env check` and `run` count what would run, so they count each row: the menu's outline has three rows, which is why the two counts below differ by two.

```bash
pnpm exec autometa verify
```

```text title="Output" output=verify
Profile: default

  parse    ok       5 ms
  resolve  ok       5 ms
  bind     ok       5 ms

Checked 48 steps in 24 scenarios across 17 features.
ok: nothing to fix.
rev 000000000000
```

`verify` works in stages, and stops at the first that fails. `rev` changes when the config, a feature or a step file does.

```bash
pnpm exec autometa steps
```

```text title="Output" output=steps
Profile: default
Checked 48 steps in 24 scenarios against 35 step definitions.
No undefined, ambiguous or out-of-scope steps, and no unused definitions.
```

```bash
pnpm exec autometa env check
```

```text title="Output" output=env-check
Env for the profile "default": .env, the process environment

  ok       root             17 scenarios
  ok       loyalty           2 scenarios
  ok       orders            3 scenarios
  ok       orders/counter    3 scenarios
  ok       orders/takeaway   1 scenario

ok: the env of every selected node is complete (26 scenarios).
```

Each line of `env check` is a node, with the number of scenarios that run on it.

## A phrase in the wrong place

Chapter 10 said that a feature of `orders` cannot use the takeaway module's phrase. Write one that does:

```gherkin title="src/features/orders/phone.feature" file=examples/cafe-guide/integration/drafts/phone.feature
Feature: Orders by phone

  Scenario: A phone order is ready to collect
    Given the customer is Maya
    When the customer orders 1 latte
    Then the cup reads "Maya: latte"
```

```bash
pnpm exec autometa verify
```

```text title="Output" output=verify-out-of-scope
Profile: default

  parse    ok       5 ms
  resolve  failed   5 ms      1 finding
  bind     skipped  blocked-by:resolve

Steps defined out of scope (1)
  src/features/orders/phone.feature
    line 6  Then the cup reads "Maya: latte"
      AM2103: runs on "orders", which does not see:
      - Then "the cup reads {string}"  [orders/takeaway]  src/glue/orders/takeaway/takeaway.steps.ts:4

Checked 51 steps in 25 scenarios across 18 features.
Not ok (exit 4).
Rerun: autometa verify
rev 000000000000
```

The finding is [AM2103](../../reference/technical/error-codes.md#am2103): the phrase has a definition, but not one this feature can see. It names the node the feature runs on, the node that has the step, and the file. Either the step belongs on the group, or the feature belongs in the module. `verify` exits with `4`, so a CI job stops here.

## What a run checks first

You do not have to remember to ask. `autometa run` loads the project and looks for problems like these before it starts, which is the **preflight**. It prints nothing when nothing is wrong. When it finds a step like this one, it prints it and runs the rest. `--strict` makes it stop instead:

```bash
pnpm exec autometa run --standalone --strict src/features/orders/phone.feature
```

```text title="Output" output=preflight-strict
Preflight: 1 step defined out of scope.

Steps defined out of scope (1)
  src/features/orders/phone.feature
    line 6  Then the cup reads "Maya: latte"
      AM2103: runs on "orders", which does not see:
      - Then "the cup reads {string}"  [orders/takeaway]  src/glue/orders/takeaway/takeaway.steps.ts:4

--strict: the run did not start (exit code 4).
See https://bendat.github.io/autometa/docs/reference/error-codes#am2103
```

Delete `phone.feature` when you have read it.

## A value this machine does not have

A new colleague's `.env.local` or a CI job's secrets can miss a value. Try it: take the loyalty key out of `.env`, so the file reads:

```bash title=".env" file=examples/cafe-guide/integration/drafts/no-loyalty-key.env
CAFE_NAME=The Corner Cafe
CAFE_API_KEY=demo-cafe-key-0001
```

```bash
pnpm exec autometa env check
```

```text title="Output" output=env-check-no-key
Env for the profile "default": .env, the process environment

  ok       root             17 scenarios
  pending  loyalty           2 scenarios
           requires env CAFE_LOYALTY_KEY, which the profile "default" does not set
  ok       orders            3 scenarios
  ok       orders/counter    3 scenarios
  ok       orders/takeaway   1 scenario

partial: 24 of 26 scenarios can run; 2 would be pending.
```

The loyalty group `requires` the key, so its scenarios would not run: the check calls them `pending`, and says so before a job spends its time. It exits with `7`, which means some of the suite can run and some cannot. A run at this point reports them as `pending` too, with the same reason. Put the line back.

[Verify your project](../../how-to/checking/verify-your-project.md), [Check your steps](../../how-to/checking/check-your-steps.md) and [The preflight](../../how-to/checking/preflight.md) take each check further, and [`autometa env check`](../../reference/technical/cli.md#autometa-env-check) lists its exit codes.

## What you have now

- One command that says whether the project is right, and one that lists its step problems.
- A check of this machine's environment, for any profile.
- A run that tells you about a missing step before the first scenario starts, and stops on it with `--strict`.

The suite now has areas of its own, hooks, mapped steps and checks to run before it does.

## Next

[Retries, repeats and quarantine](../part-4/retries-repeats-and-quarantine.md) starts part 4.
