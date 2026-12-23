---
title: "Which check to run"
sidebar_label: "Which check to run"
description: "Choose between verify, steps, env check, dry run and the preflight by the question you are asking."
slug: /how-to/checking/which-check-to-run
---

# Which check to run

Each check answers one question, and none of them runs a scenario or starts a service.

## Before you start

A suite with a config file, a root and at least one feature.

## Pick by question

| Your question | Run | It reads |
| --- | --- | --- |
| Is this project right yet? | [`autometa verify`](./verify-your-project.md) | the checkout: config, step files, features, parameter conversion |
| Which steps are undefined, ambiguous, out of scope or unused? | [`autometa steps`](./check-your-steps.md) | the checkout: step files and features |
| Does this machine have the env values these scenarios need? | [`autometa env check`](./check-the-environment.md) | this machine and profile: `.env` files and the process environment |
| Will this selection resolve? | `autometa run --dry-run` | the selected scenarios' steps |
| Is anything wrong before services start? | nothing to run: [`autometa run`](./preflight.md) checks first | the project, with the profile's env |

`verify` never reads an env value, so it gives the same answer on every machine. `env check` is the one that depends on where you run it.

## In what order

While you write, run `verify`. Before a slow run, or in a job that holds secrets, run `env check` with the job's profile:

```bash
pnpm exec autometa verify
pnpm exec autometa env check -e ci
pnpm exec autometa run -e ci
```

## Related

- [Exit codes](../../reference/technical/cli.md#exit-codes)
- [JSON documents](../../reference/technical/cli.md#json-documents), for a script or an agent that reads a check's result.
