---
title: "Check the environment"
sidebar_label: "Check the environment"
description: "Find out before a run whether this machine and profile have the env values the selected scenarios need."
slug: /how-to/checking/check-the-environment
---

# Check the environment

`autometa env check` says whether this machine, in this profile, has the env the selected scenarios need.

## Before you start

A suite whose root or nodes declare env with `defineEnv`, as the café's root does:

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=env
/**
 * What the café reads from its environment. The values come from `.env` (committed, with demo values), then
 * `.env.<profile>`, `.env.local` (never committed) and the process environment.
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  // Unset, the scenarios call the café the worker started (see the `cafe` fixture).
  CAFE_URL: e.url().optional(),
  LOYALTY_URL: e.url().optional(),
  // Sent with every call as the `api-key` header. A secret: it is masked wherever the client writes text.
  CAFE_API_KEY: e.string().secret().default("demo-cafe-key-0001"),
  // Optional at the root: only the loyalty group needs the key.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
});
```

## 1. Check the default profile

```bash
pnpm exec autometa env check
```

```text title="Output" output=env-check
Env for the profile "default": .env, the process environment

  ok       root             16 scenarios
  ok       loyalty           2 scenarios
  ok       orders            3 scenarios
  ok       orders/counter    3 scenarios
  ok       orders/takeaway   1 scenario

ok: the env of every selected node is complete (25 scenarios).
```

Each row is a node that a selected scenario runs on, with the number of scenarios on it. A node is `ok`, `pending` (a `requires` is not met, and the policy is to skip: the run reports its scenarios pending) or `failed`. A value is never printed.

## 2. Check the profile a job runs

`-e` names the profile, and the paths, `-t`, `-g` and `-m` narrow the selection as they do for `run`:

```bash
pnpm exec autometa env check -e ci src/features/environment.feature
```

```text title="Output" output=env-check-ci
Env for the profile "ci": .env, .env.ci, the process environment

  ok       root  1 scenario

ok: the env of every selected node is complete (1 scenario).
```

## Check it worked

The exit code is `0` when every selected node is `ok`, `7` when only some are, and `78` when none is.

## Related

- [Command line: env check](../../reference/technical/cli.md#autometa-env-check): every option, the JSON document and each exit code.
- [Configuration and environment](../../guide/part-2/configuration-and-environment.md)
