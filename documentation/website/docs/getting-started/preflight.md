---
sidebar_position: 11
---

# The preflight: what `autometa run` checks first

Before `autometa run` starts a service or a runner, it loads your project in its own process, with the step files, and checks it. This is the **preflight**. It takes a fraction of a second on a small project, and about one second on one with 4,500 step definitions and 600 scenarios.

When nothing is wrong it prints nothing. When something is, it prints what and where, so you see an undefined step or a broken step file before the first test starts, not in the middle of the run.

| What it finds | What happens |
| --- | --- |
| a config problem, or a selection that names something that does not exist | the run **stops**, exit code `2` |
| a step file that throws, or calls an Autometa API that needs a running scenario | the run **stops**, exit code `3` |
| an undefined, ambiguous or out-of-scope step | printed; the run **continues**, and those scenarios fail as they always did |
| a step file that connects, spawns, writes, reads env or leaves a timer running while it loads | printed as a **warning**; the run continues |

With `--strict`, a warning or a step finding stops the run too, with exit code `4`. Exit code `3` outranks `2` when a run has both, because a file that did not load is usually why the rest looks wrong. The command reference is [`autometa run`](../reference/cli.md#the-preflight).

The examples below are three small projects. Each lives in its own folder, and each command runs from that folder.

## A step with no definition

```ts title="orders/autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
});
```

```ts title="orders/steps/orders.steps.ts"
import { CucumberRunner } from "@autometa/runner";

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
export const { Given, When, Then } = stepsEnvironment;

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
      - Then "a receipt is issued"  [root]  steps/orders.steps.ts:8
      - Then "a {word} is issued"  [root]  steps/orders.steps.ts:9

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
      - Then "a receipt is issued"  [root]  steps/orders.steps.ts:8
      - Then "a {word} is issued"  [root]  steps/orders.steps.ts:9

--strict: the run did not start (exit code 4).
```

## A step file that cannot load

A step file that throws when it is imported has no steps to read. The preflight reports it, with the file and the lines of your own code in the stack, and stops before anything starts.

```ts title="ledger/autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
});
```

```ts title="ledger/steps/ledger.steps.ts"
import { CucumberRunner } from "@autometa/runner";

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
export const { Given } = stepsEnvironment;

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
      steps/ledger.steps.ts  Error: LEDGER_URL is not set
        at steps/ledger.steps.ts:7:9

Warnings (1)
  AM1102  A project file read an environment variable while Autometa was loading it (1)
    Read the variable in a hook or a step, where the profile is chosen.
      steps/ledger.steps.ts:6  LEDGER_URL

The run did not start (exit code 3).
```

The same file is also reported for reading `LEDGER_URL` while it loads, as a warning. That one is explained next. The step in the feature is not reported as undefined: the preflight cannot know what a file that did not finish loading would have defined.

## A step file that does more than register steps

Importing a step file is meant to register steps and nothing else. Autometa imports every step file to learn which steps exist: before any service is up, and in an editor on every save. A file that opens a connection at the top level would connect each time. The preflight stops these calls from reaching anything and reports them.

```ts title="payments/autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
});
```

```ts title="payments/steps/payments.steps.ts"
import net from "node:net";

import { CucumberRunner } from "@autometa/runner";

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
export const { Given } = stepsEnvironment;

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
      steps/payments.steps.ts:9  127.0.0.1:4000
  AM1102  A project file read an environment variable while Autometa was loading it (1)
    Read the variable in a hook or a step, where the profile is chosen.
      steps/payments.steps.ts:8  PAYMENTS_URL

Not checked
  steps/payments.steps.ts did not finish loading, so steps that it may define are not reported.

The run continues.
```

Both are warnings until 1.0: the run continues, and imports the file as it always has. The connection was blocked in the preflight only, so nothing was reached; because the file stopped there, its `Given` was never registered, so the step is listed under **Not checked** and not reported as undefined. The environment read was let through, since it has nothing to protect, so it does not hide steps.

The fix for both is the same, and it is better for the suite anyway: do the work where it belongs. Read env and build clients in a hook or a step, which run for a scenario or a feature, with a profile chosen and a service to talk to.

```ts title="payments/steps/payments.fixed.steps.ts"
import net from "node:net";

import { CucumberRunner } from "@autometa/runner";

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
export const { Given, BeforeFeature, AfterFeature } = stepsEnvironment;

let gateway: net.Socket | undefined;

BeforeFeature(() => {
  gateway = net.connect(4000, "127.0.0.1");   // runs for the run, not for a load
});

AfterFeature(() => {
  gateway?.destroy();
});

Given("the payment gateway accepts cards", () => {
  const baseUrl = process.env.PAYMENTS_URL ?? "http://localhost:4000";   // read when a scenario needs it
  void baseUrl;
});
```

## What is checked, and what is not

The preflight enforces the [loading contract](../reference/project-api.md#introspection-mode) in this order of certainty:

- **Calls that go through Autometa** ([AM1108](../reference/error-codes.md#am1108)) are errors from the start, because there is no doubt about them.
- **Everything else it can see** ([AM1101](../reference/error-codes.md#am1101) to [AM1105](../reference/error-codes.md#am1105)) is a warning in `autometa run` until 1.0, and an error from 1.0. Warnings stop a run only under `--strict`.

It catches what people do by accident, not evasion: it does not see a function captured before the check began, a native addon or a worker thread. A dependency that reads env when it is imported is not blamed. The config file is not checked; choosing a profile reads env on purpose.

A step file that no feature in the run can see is imported too, so that an out-of-scope step is reported as that and not as undefined. If it throws, that is a warning, because the run never imports it.

## The manifest it leaves behind

The preflight has already imported every step file, so `autometa run` does not do it again to write the [project manifest](../reference/cli.md#the-project-manifest) that Vitest, Jest and Playwright workers read: the model the preflight resolved is written as it is, listing every step and hook definition (`definitions: true`). A worker checks it against what it registers, and against the step roots' globs, so a step file added after the run started is [AM1010](../reference/error-codes.md#am1010) and not an undefined step.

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
