---
title: "Preflight"
sidebar_label: "Preflight"
description: "What autometa run checks before it starts a host, and how to read what it reports."
slug: /how-to/checking/preflight
---

# Preflight

Before `autometa run` starts a service or a runner, it loads your project in its own process, with the step files, and checks it. This is the **preflight**. It takes a fraction of a second on a small project, and about one second on one with 4,500 step definitions and 600 scenarios.

When nothing is wrong it prints nothing. When something is, it prints what and where, so you see an undefined step or a broken step file before the first test starts, not in the middle of the run.

| What it finds | What happens |
| --- | --- |
| a config problem, or a selection that names something that does not exist | the run **stops**, exit code `2` |
| a step file that throws, or calls an Autometa API that needs a running scenario | the run **stops**, exit code `3` |
| an undefined, ambiguous or out-of-scope step | printed; the run **continues**, and those scenarios fail as they always did |
| a step file that connects, spawns, writes, reads env or leaves a timer running while it loads | printed as a **warning**; the run continues |
| a step file the preflight's loader cannot import but the runner may (a Vite alias, the `vitest` package) | printed as a **warning** ([AM1110](../../reference/technical/error-codes.md#am1110)); the run continues, even under `--strict` |
| a group or module whose env would fail: a required key no layer sets, a value that does not parse, or a `requires` that is not met when the profile's `env.onMissing` is `fail` | printed as an **Env** section, once per node ([AM2524](../../reference/technical/error-codes.md#am2524), [AM2525](../../reference/technical/error-codes.md#am2525)); the run **continues**, and the scenarios of that node fail as they always did, with exit code `1`. `--strict` stops it with exit code `4` |
| a block of a feature that holds nothing to run: a scenario or an outline with no steps, an outline with no example rows, a `Rule:` with no scenarios, a Background with no steps | printed as a **warning** with its file and line ([AM2113](../../reference/technical/error-codes.md#am2113)); the run continues, and `--strict` stops it with exit code `4` |

With `--strict`, a warning or a step finding stops the run too, with exit code `4`. Exit code `3` outranks `2` when a run has both, because a file that did not load is usually why the rest looks wrong. The command reference is [`autometa run`](../../reference/technical/cli.md#the-preflight).

The examples below are five small projects, each written as a suite tree with its root in `src/suite.ts` (see [Write a project as a suite tree](../../guide/suite-tree.md)). Each lives in its own folder, and each command runs from that folder. In a bigger tree the files the preflight imports are the ones your `roots.steps` lists: the root, the `node.ts` of each group and module, and the step files.

## Before you start

A project that runs with `pnpm exec autometa run`, on any host.

## A step with no definition

```ts title="orders/autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["src/suite.ts"] } },
});
```

```ts title="orders/src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, When, Then } = root;

Given("a customer has a basket", () => {});
When("the customer pays", () => {});
Then("a receipt is issued", () => {});
Then("a {word} is issued", () => {});
```

```gherkin title="orders/features/orders.feature"
Feature: Orders

  Scenario: A customer pays for a basket
    Given a customer has a basket
    When the customer pays
    Then a receipt is issued

  Scenario: A customer is refunded
    Given a customer has a basket
    When the customer asks for a refund
    Then the refund reaches the original card
```

```bash
pnpm exec autometa run
```

```text
Preflight: 2 undefined steps, 1 ambiguous step.

Undefined steps (2)
  features/orders.feature
    line 10  When the customer asks for a refund
      AM2101: no definition matches; runs on the root
    line 11  Then the refund reaches the original card
      AM2101: no definition matches; runs on the root

Ambiguous steps (1)
  features/orders.feature
    line 6  Then a receipt is issued
      AM2102: matches 2 definitions on one node; a run takes the first
      - Then "a receipt is issued"  [root]  src/suite.ts:8
      - Then "a {word} is issued"  [root]  src/suite.ts:9

The run continues, and the scenarios with these steps fail as they do without a preflight. `autometa steps` lists every step finding.
```

The first scenario has a step two definitions match (`"a receipt is issued"` and `"a {word} is issued"`), and the second has two steps with no definition. The report goes to standard error, grouped by kind and then by feature file, each with the line to open. The run then goes on: the first scenario runs (a run takes the first of two matching definitions), and the second fails at its first undefined step, exactly as it would have without the preflight. [`autometa steps`](./check-your-steps.md) prints the same findings, plus the unused definitions, without running anything.

To make this a gate, add `--strict`. The run stops before it starts:

```bash
pnpm exec autometa run --strict
echo $?   # 4
```

```text
Preflight: 2 undefined steps, 1 ambiguous step.

Undefined steps (2)
  features/orders.feature
    line 10  When the customer asks for a refund
      AM2101: no definition matches; runs on the root
    line 11  Then the refund reaches the original card
      AM2101: no definition matches; runs on the root

Ambiguous steps (1)
  features/orders.feature
    line 6  Then a receipt is issued
      AM2102: matches 2 definitions on one node; a run takes the first
      - Then "a receipt is issued"  [root]  src/suite.ts:8
      - Then "a {word} is issued"  [root]  src/suite.ts:9

--strict: the run did not start (exit code 4).
```

## A step file that cannot load

A step file that throws when it is imported has no steps to read. The preflight reports it, with the file and the lines of your own code in the stack, and stops before anything starts.

```ts title="ledger/autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["src/suite.ts"] } },
});
```

```ts title="ledger/src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;

if (!process.env.LEDGER_URL) {
  throw new Error("LEDGER_URL is not set");
}

Given("the ledger is empty", () => {});
```

```gherkin title="ledger/features/ledger.feature"
Feature: Ledger

  Scenario: A new ledger starts empty
    Given the ledger is empty
```

```bash
pnpm exec autometa run
echo $?   # 3
```

```text
Preflight: 1 error, 1 warning.

Errors (1)
  AM1109  A project file threw while Autometa was loading it (1)
    Fix the error the stack shows.
      src/suite.ts  Error: LEDGER_URL is not set
        at src/suite.ts:7:9

Warnings (1)
  AM1102  A project file read an environment variable while Autometa was loading it (1)
    Read the variable in a hook or a step, where the profile is chosen.
      src/suite.ts:6  LEDGER_URL

The run did not start (exit code 3).
```

The same file is also reported for reading `LEDGER_URL` while it loads, as a warning. That one is explained next. The step in the feature is not reported as undefined: the preflight cannot know what a file that did not finish loading would have defined.

### A diagnostic of Autometa's own keeps its code

A step file can also fail with an error that has a code of its own. A mapping declared with `defineHttpSteps` and a mistyped key is refused while the file loads, with [AM4501](../../reference/technical/error-codes.md#am4501):

```ts title="src/steps/orders.steps.ts"
import { defineHttpSteps } from "@autometa/autometa/http/steps";

export const orders = defineHttpSteps("orders", {
  responses: { order: "Place Order" },
  actions: {
    "I place an order": { request: "POST /orders", storeAs: "order", suceeds: 201 },
  },
});
```

The preflight reports it under that code and with that text, not as AM1109, and the run stops with exit code `3`, as it does for any file that did not load:

```text
Preflight: 1 error.

Errors (1)
  AM4501 error: src/steps/orders.steps.ts:3: 'I place an order': unknown key "suceeds" in an action. Did you mean "succeeds"? ...  (src/steps/orders.steps.ts:3)

The run did not start (exit code 3).
```

For a file no selected feature can see, the same finding is a warning (`AM4501 warning: ...`), as an AM1109 would be. `autometa verify`, `autometa steps` and `autometa run --no-preflight` with the standalone runtime say the same thing, and `verify --json` marks it with `"details": { "loading": true }`. See [a diagnostic thrown while a file loads](../../reference/technical/error-codes.md#a-diagnostic-thrown-while-a-file-loads).

## A step file that does more than register steps

Importing a step file is meant to register steps and nothing else. Autometa imports every step file to learn which steps exist: before any service is up, and in an editor on every save. A file that opens a connection at the top level would connect each time. The preflight stops these calls from reaching anything and reports them.

```ts title="payments/autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["src/suite.ts"] } },
});
```

```ts title="payments/src/suite.ts"
import net from "node:net";

import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;

export const gatewayUrl = process.env.PAYMENTS_URL ?? "http://localhost:4000";
export const gateway = net.connect(4000, "127.0.0.1");

Given("the payment gateway accepts cards", () => {});
```

```gherkin title="payments/features/payments.feature"
Feature: Payments

  Scenario: A card payment is accepted
    Given the payment gateway accepts cards
```

```bash
pnpm exec autometa run
```

```text
Preflight: 2 warnings.

Warnings (2)
  AM1101  A project file opened a connection or started a server while Autometa was loading it (1)
    Build clients in a hook or a step, which run for a scenario, and start servers in a hook.
      src/suite.ts:9  127.0.0.1:4000
  AM1102  A project file read an environment variable while Autometa was loading it (1)
    Read the variable in a hook or a step, where the profile is chosen.
      src/suite.ts:8  PAYMENTS_URL

Not checked
  src/suite.ts did not finish loading, so 1 undefined step that it may define was not reported.

The run continues.
```

Both are warnings until 1.0: the run continues, and imports the file as it always has. The connection was blocked in the preflight only, so nothing was reached; because the file stopped there, its `Given` was never registered, so the step is listed under **Not checked** and not reported as undefined. The environment read was let through, since it has nothing to protect, so it does not hide steps.

The fix for both is the same, and it is better for the suite anyway: do the work where it belongs. Read env and build clients in a hook or a step, which run for a scenario or a feature, with a profile chosen and a service to talk to.

```ts title="payments/src/suite.ts"
import net from "node:net";

import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, BeforeFeature, AfterFeature } = root;

let gateway: net.Socket | undefined;

BeforeFeature(() => {
  gateway = net.connect(4000, "127.0.0.1");   // runs for the feature, not for a load
});

AfterFeature(() => {
  gateway?.destroy();
});

Given("the payment gateway accepts cards", () => {
  const baseUrl = process.env.PAYMENTS_URL ?? "http://localhost:4000";   // read when a scenario needs it
  void baseUrl;
});
```

## A step file that only the runner can load

The preflight loads your files with its own loader, which reads none of your runner's configuration. A step file that imports through a Vite alias, a tsconfig `paths` entry or a Jest `moduleNameMapper`, that imports `vitest` itself, or that uses a global such as `jest` or `vi`, may load in your runner and not in the preflight. That is not a fault in your project, so the preflight does not stop the run for it. It reports the file as [AM1110](../../reference/technical/error-codes.md#am1110), a warning, and lists what it could not check.

```ts title="inventory/vitest.config.ts"
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
```

```ts title="inventory/autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["src/suite.ts"] } },
});
```

```ts title="inventory/src/suite.ts"
import { defineSuite } from "@autometa/autometa";

import { warehouse } from "@/support/warehouse";

export const root = defineSuite({});
export const { Given } = root;

Given("the warehouse has {int} crates", (count: number) => warehouse.stock(count));
```

```gherkin title="inventory/features/stock.feature"
Feature: Stock

  Scenario: The warehouse is stocked
    Given the warehouse has 12 crates
```

```bash
pnpm exec autometa run
```

```text
Preflight: 1 warning.

Warnings (1)
  AM1110  Autometa's loader could not import a project file the test runner may be able to (1)
    No change is needed if the runner loads the file. The steps this file defines were not checked; `--no-preflight` skips the check.
      src/suite.ts  Could not resolve '@/support/warehouse'. A Vite or Vitest alias, a tsconfig path or a Jest moduleNameMapper entry may map it; Autometa's loader reads none of them, so it could not check this file. The runner loads it, and reports the error itself if it cannot.

Not checked
  src/suite.ts did not finish loading, so 1 undefined step that it may define was not reported.

The run continues.
```

The run goes on and Vitest resolves `@/support/warehouse` through its alias. The step in the feature is listed under **Not checked**, not reported as undefined. If the path really is wrong, the runner fails on it as it always did. `--strict` does not turn this warning into exit code `4`, since it is a limit of the preflight and not of your files. A relative import that does not exist (`./warehous`) is a typo, not a limit, and stays an [AM1109](../../reference/technical/error-codes.md#am1109) error that stops the run. The `#groups/*` alias that a tree uses is an `imports` entry in `package.json`, which Node resolves for the preflight as it does for the runner, so it never raises this warning.

## A node whose env would fail

A node says which environment variables it reads (see [Environment](../../guide/suite-tree.md#environment)). When a scenario of the node starts and a required variable has no value, or a value does not parse, the scenario fails with [AM2524](../../reference/technical/error-codes.md#am2524). The preflight asks the same question first, with the profile's `.env` files and the process environment, for the nodes the selected scenarios run on, and says so before a service or a runner starts.

In this cafe the root reads two variables and says neither is required; the `payments` group says both are.

```ts title="cafe/autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["src/suite.ts", "groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: { payments: { root: "groups/payments", modules: [] } },
    },
  },
});
```

```ts title="cafe/src/suite.ts"
import { defineEnv, defineSuite, e } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({
    CAFE_TOKEN: e.string().secret().optional(),
    CAFE_URL: e.url().optional(),
  }),
});
export const { Given } = root;

Given("the cafe is open", () => {});
```

```ts title="cafe/groups/payments/node.ts"
import { root } from "../../src/suite";

export const payments = root.group("payments", {
  env: (parent) => ({
    CAFE_TOKEN: parent.CAFE_TOKEN.required(),
    CAFE_URL: parent.CAFE_URL.required(),
  }),
});
export const { Given } = payments;
```

```gherkin title="cafe/features/opening.feature"
Feature: Opening

  Scenario: The cafe opens
    Given the cafe is open
```

```gherkin title="cafe/groups/payments/payments.feature"
Feature: Payments

  Scenario: A card is charged
    Given the cafe is open

  Scenario: A card is refunded
    Given the cafe is open
```

On a machine that sets neither variable:

```bash
pnpm exec autometa run
```

```text
Preflight: 1 node whose env would fail.

Env (1)
  payments  2 scenarios will fail
    AM2524: The env of "payments" could not be resolved for the profile "default":
      missing: CAFE_TOKEN, CAFE_URL (no value in the process environment, and no default)
  Run `autometa env check` to see every node.

The run continues, and the scenarios of these nodes fail when they start, as they do without a preflight. `--strict` stops the run instead.
```

The `opening` scenario runs: the root needs nothing. The two `payments` scenarios fail when they start, as they would without the preflight, and the exit code is `1`. With `--strict` the run stops before it starts, with exit code `4`, which is what a job that must not start with a missing secret wants. A node outside the selection is not read: with `-t @smoke`, only the nodes that a `@smoke` scenario runs on are, so a job is not told about a secret it was never given for scenarios it does not run.

A secret's value is never printed, and it is masked even where another variable's message quotes it (a `CAFE_URL` set to the token by mistake says what is wrong with the URL, not what the token is); the same goes for `autometa env check`, in the text and in `--json`. The section is for nodes that **would fail**. A node whose `requires` is not met has its scenarios left **pending** under the default `env.onMissing: "skip"`: that is the author's choice, nothing is wrong, and the run reports each one with its reason, so the preflight prints nothing for it. Under `env.onMissing: "fail"` (a profile such as CI that must run everything) the same node would fail with [AM2525](../../reference/technical/error-codes.md#am2525), and has a place in this section.

To see every node, skipped ones included, and to get the answer without starting a run, use [`autometa env check`](../../reference/technical/cli.md#autometa-env-check). Run directly on Vitest, Jest or Playwright there is no preflight, and nothing changes: the scenarios fail as before. If a `.env` file does not parse, the preflight prints [AM1014](../../reference/technical/error-codes.md#am1014) as a warning and the run goes on to fail where it fails; `autometa env check` stops on it with exit code `2`.

## What is checked, and what is not

The preflight enforces the [loading contract](../../concepts/for-tool-authors/project-api.md#introspection-mode) in this order of certainty:

- **Calls that go through Autometa** ([AM1108](../../reference/technical/error-codes.md#am1108)) are errors from the start, because there is no doubt about them.
- **Everything else it can see** ([AM1101](../../reference/technical/error-codes.md#am1101) to [AM1105](../../reference/technical/error-codes.md#am1105)) is a warning in `autometa run` until 1.0, and an error from 1.0. Warnings stop a run only under `--strict`.

It catches what people do by accident, not evasion: it does not see a function captured before the check began, a native addon or a worker thread. The checks are lifted when the import ends: a function a dependency captured while they were on (`const { execFileSync } = require("node:child_process")`) works normally afterwards (and is checked again if a later load in the same process reaches the same dependency through the module cache), a timer a step file started at the top level is reported for that file and cleared once every file has loaded (a later file may be awaiting it), except one a dependency under `node_modules` started, which is reported but left running because the dependency stays cached, (the process's own stdin, stdout and stderr are never reported or closed, even when a step file's `console.log` is what opened a piped stdout), and a listener an events file registered at the top level is dropped, so neither runs twice when the runner imports the file. A dependency that reads env when it is imported is not blamed. The config file is not checked; choosing a profile reads env on purpose.

A step file that no feature in the run can see is imported too, so that an out-of-scope step is reported as that and not as undefined. If it throws, that is a warning, because the run never imports it.

## The manifest it leaves behind

The preflight has already imported every step file, so `autometa run` does not do it again to write the [project manifest](../../reference/technical/cli.md#the-project-manifest) that Vitest, Jest and Playwright workers read: the model the preflight resolved is written as it is, listing every step and hook definition (`definitions: true`). A worker checks it against what it registers, and against the step roots' globs, so a step file added after the run started is [AM1010](../../reference/technical/error-codes.md#am1010) and not an undefined step.

```bash
pnpm exec autometa run --verbose
# [autometa] Wrote project manifest with definitions: /repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json
pnpm exec autometa run --verbose --no-preflight
# [autometa] Wrote project manifest: /repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/9b02e61c5a7d.json
```

The second manifest is static: it lists the config, the profile, the selection and the file lists, and no steps, so it is not checked. Under `--dry-run` the manifest is static too. A project where the preflight left a file half-loaded (a detector stopped it) also gets a static one, because the definitions that file would have registered are unknown.

## Turning it off

The preflight can be skipped for one minor release while you fix what it finds:

```bash
pnpm exec autometa run --no-preflight
AUTOMETA_PREFLIGHT=0 pnpm exec autometa run
```

The project is then first loaded by the runner, as before. The preflight also does not run under `--dry-run`, which is itself a check. `--verbose` prints one line for a project with nothing to report (how many steps and scenarios it checked, and how long it took), and how long it took when it prints findings.

## What it costs

The step files are imported in the CLI process, which is new for Vitest, Jest and Playwright runs (the standalone runtime already imported them). On the repository's own examples it added 150 to 230 milliseconds to runs of one to two seconds, and about a second to a project with 60 step files and 4,500 step definitions. The first run after a step file changes is slower, while the transpile cache fills.

## Related

- [Which check to run](./which-check-to-run.md)
- [Command line: the preflight](../../reference/technical/cli.md#the-preflight)
