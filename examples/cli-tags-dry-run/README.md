# CLI tag filtering and dry run

A small coffee-bar project that shows how to choose scenarios per run with
`autometa run --tags` (or the `AUTOMETA_TAGS` / `CUCUMBER_FILTER_TAGS` environment variables)
and how to check that every step resolves with `autometa run --dry-run`.

The integration tests in [`integration/`](./integration) run the real, built `autometa` CLI
against this project for each command below and fail if the behaviour changes. Read them as the
executable version of this page.

## Layout

```
autometa.config.ts       runner: "vitest", test.tagFilter: "not @wip"
vitest.config.ts         Vitest + @autometa/vitest-plugins (used when the CLI delegates to Vitest)
configs/
  autometa.smoke.config.ts  a second config in its own folder (paths relative to configs/)
  http-ledger/             a project of its own (config, feature, steps): HTTP calls to a local service,
                           recorded by the ledger (integration/http-ledger.test.ts)
  http-ledger-retries/     a project of its own with `test.retries: 1`: a scenario that fails once, to show each attempt
                           starts with an empty ledger (integration/http-ledger.test.ts)
  recorded-bindings/       a project of its own with one group: a sentence defined at the root and in the
                           group, to show workers run the plan's recorded binding (integration/recorded-bindings.test.ts)
  group-without-node/      a scoped project of its own: a billing group with a node, and a shipping group with none, so its
                           feature runs on the root's steps and `verify` warns with AM2532 (integration/feature-failures.test.ts)
  scope-undeclared-group/  a project of its own whose feature carries @scope(returns), a group the config does not declare:
                           it fails with AM2108 and the run goes on, while the other feature runs
                           (integration/feature-failures.test.ts)
  step-data-mismatch/      a project of its own whose feature gives a step a table its definition does not declare: `verify`
                           reports AM2302 at the feature's line before anything runs, and a run fails the scenario with the same
                           code when the step starts (integration/step-data.test.ts)
  runner-optional/         a project of its own whose config names no runner, with a vitest.config.ts that must never load:
                           `autometa run` uses the built-in runtime (integration/runner-optional.test.ts)
  outline-blocks/          a project of its own: an outline with an @smoke and a @wip Examples block, to show
                           only the rows that run are resolved (integration/outline-blocks.test.ts)
  process-hooks/           a project of its own whose BeforeAll, BeforeFeature, AfterAll and a worker fixture's teardown
                           throw when PLAYBOOK_FAIL names them (integration/process-hook-failures.test.ts)
  quarantine/              a project of its own with an autometa.quarantine.json: one scenario and one row of an outline
                           quarantined, read by the Vitest host and the standalone runtime (integration/quarantine.test.ts)
  quarantine-invalid/      the same project with an entry that has no owner: AM7001 stops it, from `autometa run` and from
                           `vitest run` (integration/quarantine.test.ts)
  autometa.typo.config.ts   carries a misspelt key (loging) for the AM1004 error
  autometa.unknown.config.ts carries a key with no close match (experimental)
sub/features/            a folder that makes `autometa run` from sub/ print the AM1006 warning
features/
  orders.feature         @orders feature: Background, @smoke/@slow scenarios, an outline with
                         @smoke and @seasonal Examples, a @loyalty Rule
  payments.feature       @payments feature: @smoke and "@slow @cash" scenarios
  menu-wip.feature       @wip feature with deliberately broken steps (@typo, @unknown-drink,
                         @ambiguous), excluded by the config filter
src/
  step-definitions.ts    the root of the suite tree (defineSuite): the `cafe` fixture, the {drink} type and the hooks
  steps/*.steps.ts       step definitions (tips.steps.ts and legacy-tips.steps.ts overlap on purpose)
  support/parameter-types.ts   custom {drink} parameter type (defineParameterType)
  support/journal.ts     records every handler and hook call when PLAYBOOK_JOURNAL is set
integration/             the playbook tests (vitest.integration.config.ts)
```

## Steps as a suite tree

The main project and each sub-project under `configs/` is written as a suite tree: one root per project, made with `defineSuite`, and step files that import `Given`, `When` and `Then` from it. The config's `roots.steps` lists the root file and the step folder, as before. This replaces the builder (`CucumberRunner.builder()...steps()`), which the tree does not have.

```ts title="src/step-definitions.ts"
import { defineSuite } from "@autometa/autometa";
import { drink } from "./support/parameter-types";
import { newCafeWorld } from "./world";

export const root = defineSuite({
  parameterTypes: [drink],
  // What steps share: one record per scenario, with the defaults the old builder's world had.
  fixtures() {
    return { cafe: newCafeWorld };
  },
});

export const { Given, When, Then, BeforeFeature, Before, After } = root;

Before(({ scenario }) => journal(`scenario:${scenario.name}`));
```

```ts title="src/steps/payments.steps.ts"
When("I pay by {word}", (method: string, { app, ensure }) => {
  ensure(["card", "cash"].includes(method)).toStrictEqual(true);
  app.cafe.paid = true;
});
```

What changed from the builder:

- The world is a scenario fixture holding a mutable record (`app.cafe`), not state slots: an unset slot throws when read, and the old world had defaults.
- `ensure` comes from the step's world, not from the builder.
- `BeforeScenario` and `AfterScenario` are `Before` and `After`; the scenario's name is `scenario.name`. A service a step opens is closed with `cleanup.add(...)` in that step (see `configs/api-coverage` and `configs/http-ledger`).
- `And` is gone: a step is a `Given`, `When` or `Then`.
- `{drink}` is a `defineParameterType`, and its type is inferred.
- Each sub-project is a project of its own with its own root. `configs/recorded-bindings` shows a group: `root.group("returns")` in `groups/returns/autometa.steps.ts`, with `modules.groups` still in the config. Its `late-returns` module declares its own node there (`returns.module("late-returns")`), so the run has no AM2532 warning.

`configs/group-without-node` is the case of a group with no node. Its node file is missing, so the group is empty: its feature runs on the root's steps, and `verify` warns with [AM2532](../../documentation/website/docs/reference/technical/error-codes.md#am2532).

Every step handler and hook appends a line to the file named by `PLAYBOOK_JOURNAL`. The tests
read it to see exactly which scenarios ran, and to prove that a dry run ran nothing.

## What this demonstrates

Run the commands from this directory once the workspace is built (`pnpm build` at the root).

### Tag filtering (standalone runtime, `integration/tag-filtering.test.ts`)

Precedence, highest first: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter`.
Blank values are ignored.

| Command | Expected result |
| --- | --- |
| `pnpm autometa run --standalone` | Config filter `not @wip` applies: the 8 non-WIP scenarios run, 3 are not selected. |
| `pnpm autometa run --standalone --tags @smoke` | 4 scenarios: tags on a scenario, on an `Examples` block and on a scenario inside a `Rule` all count. |
| `pnpm autometa run --standalone -t "@orders and not @slow"` | `-t` is the short form; the feature tag is inherited by its scenarios. |
| `pnpm autometa run --standalone --tags @loyalty` | Both scenarios in the `@loyalty` Rule run. |
| `pnpm autometa run --standalone --tags "@seasonal or @cash"` | The Holiday sizes example and the cash payment. |
| `pnpm autometa run --standalone --tags "(@smoke or @loyalty) and not @payments"` | Expressions starting with `(` are accepted (the config schema only allows `@...` / `not @...`). |
| `pnpm autometa run --standalone --tags @smoke features/payments.feature` | Tags combine with file patterns: only "Pay by card". |
| `pnpm autometa run --standalone --tags @typo` | The flag replaces `not @wip`, so the WIP scenario runs and fails with "No step definition matched" plus a suggestion. |
| `pnpm autometa run --standalone --tags "not @wip and not @slow"` | The 6 scenarios that are neither: to keep the config exclusion, repeat it in the expression. |
| `pnpm autometa run --standalone --tags @smoke --tags @slow` | The last `--tags` wins: the two `@slow` scenarios. |
| `pnpm autometa run --standalone --tags "@smoke and"` | Invalid expression: exit 1 before any scenario or hook runs. |
| `CUCUMBER_FILTER_TAGS=@slow pnpm autometa run --standalone` | The two `@slow` scenarios. |
| `AUTOMETA_TAGS=@payments pnpm autometa run --standalone` | The two `@payments` scenarios. |
| `AUTOMETA_TAGS=@payments CUCUMBER_FILTER_TAGS=@slow pnpm autometa run --standalone` | `AUTOMETA_TAGS` wins: `@payments`. |
| `AUTOMETA_TAGS=@payments CUCUMBER_FILTER_TAGS=@slow pnpm autometa run --standalone --tags @loyalty` | `--tags` wins: `@loyalty`. |
| `AUTOMETA_TAGS="   " CUCUMBER_FILTER_TAGS=@slow pnpm autometa run --standalone` | Blank `AUTOMETA_TAGS` is ignored: `@slow`. |
| `AUTOMETA_TAGS=@payments pnpm autometa run --standalone --tags "  "` | Blank `--tags` is ignored: `@payments`. |

### Dry run (standalone runtime, `integration/dry-run.test.ts`)

| Command | Expected result |
| --- | --- |
| `pnpm autometa run --standalone --dry-run` | Exit 0. Every scenario is reported as pending, `(pending: dry run)`. No step handler or hook runs. |
| `pnpm autometa run --standalone --dry-run --tags @slow` | Exit 0. "I order 12 flat whites" resolves through the custom `{drink}` parameter type and the optional `(s)`. |
| `pnpm autometa run --standalone --dry-run --tags @wip` | Exit 1. Three issues, each with `features/menu-wip.feature:<line>:<column>`: the typo (with "Did you mean: Given the coffee bar is open"), "I order 1 mocha" (not accepted by `{drink}`, but `When I order {int} {drink}(s)` is still suggested because parameters do not count against the match), and "I leave a 2 EUR tip" (ambiguous between `{int}` and `{float}`, both listed). Still no handler or hook runs. |
| `pnpm autometa run --standalone --dry-run --tags "@wip and @typo"` | Exit 1, only the typo is reported. |
| `AUTOMETA_TAGS=@ambiguous pnpm autometa run --standalone --dry-run` | Exit 1, only the ambiguous step is reported. |
| `pnpm autometa run --standalone --tags @ambiguous` | Not a dry run: exit 0, the first matching tip definition runs once. Ambiguity is only reported by dry runs. |

### Messages output (standalone runtime, `integration/messages.test.ts`)

`--format messages[:path]` writes the run as [Cucumber Messages](../../documentation/website/docs/reference/technical/messages.md), one JSON object per line. Without a path the file is `reports/run.ndjson`.

| Command | Expected result |
| --- | --- |
| `pnpm autometa run --standalone --tags @smoke --format messages:reports/smoke.ndjson` | The file starts with `meta`, then a `source`, `gherkinDocument` and `pickle`s per feature, the `stepDefinition`s and `hook`s, `testRunStarted`, one `testCase` per scenario (ones the filter left out carry a scenario-outcome attachment with the reason `tag-filter`) and ends with `testRunFinished` (`success: true`). |
| `pnpm autometa run --standalone --tags @typo --format messages:reports/typo.ndjson` | Exit code 1; the file has a `FAILED` `testStepFinished` whose message says "No step definition matched", and `testRunFinished` has `success: false`. |
| `pnpm autometa run --standalone --format junit` | Exit code 2 with `AM1012` before any scenario runs. |
| `pnpm autometa run --standalone --dry-run --format messages` | Nothing is written; `AM3104` warns. |

List the failed steps of a run with `jq`:

```bash
jq -r 'select(.testStepFinished.testStepResult.status == "FAILED") | .testStepFinished.testStepResult.exception.message' reports/typo.ndjson
```

### A group with no node (`integration/feature-failures.test.ts`)

`configs/group-without-node` is a scoped project with two groups. `billing` has a node (`groups/billing/autometa.steps.ts`). `shipping` has none, so its feature runs on the root's steps, which is the inheritance rule. The run passes; `verify` shows the [AM2532](../../documentation/website/docs/reference/technical/error-codes.md#am2532) warning and exits 0; `verify --strict` exits 4.

| Command | Expected result |
| --- | --- |
| `cd configs/group-without-node && pnpm autometa run --standalone --format messages:reports/run.ndjson` | Exit code 0. The preflight prints AM2532 and says the run continues. The console lists three passed scenarios (`Total: 3 | Passed: 3 | Failed: 0`). No feature-failure record; `testRunFinished` has `success: true`. |
| `cd configs/group-without-node && pnpm autometa verify` | Exit code 0. The resolve output lists AM2532 for `shipping/tracking`. |
| `cd configs/group-without-node && pnpm autometa verify --strict` | Exit code 4: the warning counts under `--strict`. |

`configs/scope-undeclared-group` is the other case in the same test: a feature carries `@scope(returns)`, and the config declares no `returns` group. That feature fails with [AM2108](../../documentation/website/docs/reference/technical/error-codes.md#am2108), the run goes on, and `--strict` stops it with exit code 4 before anything runs.

### An outline with an excluded Examples block (`integration/outline-blocks.test.ts`)

`configs/outline-blocks` has one outline: an `@smoke` Examples block whose rows have steps, and a `@wip` block whose row ("a kettle") has none. The project's tag filter is `not @wip`. The plan resolves a scenario from the rows that run, so it has nothing to say about the other block.

| Command | Expected result |
| --- | --- |
| `cd configs/outline-blocks && pnpm autometa run` | The two `@smoke` rows pass. Nothing is reported undefined. |
| `pnpm autometa run --standalone` | The same two rows pass, and the `@wip` row is counted as not selected. |
| `pnpm autometa verify` | Every stage passes. |
| `pnpm autometa steps -t @smoke` | No undefined step. |
| `pnpm autometa steps -t @wip` | Reports `the customer returns a kettle` as undefined. |

### The quarantine file (`integration/quarantine.test.ts`)

`configs/quarantine` has one feature with a scenario (`Pay with a voucher`) and an outline (`Pay with <method>`, rows `cash` and `cheque`), and an `autometa.quarantine.json` that quarantines the voucher scenario by name and the `cheque` row by its cell. The file is read, checked and matched when the project loads, so the Vitest plugin and the standalone runtime both have it before a feature runs. A run does not hold a quarantined scenario yet, so the project's steps all pass; the manifest records what each entry holds. `configs/quarantine-invalid` is the same project with an entry that has no `owner`. See [the quarantine file](../../documentation/website/docs/reference/technical/quarantine.md).

| Command | Expected result |
| --- | --- |
| `cd configs/quarantine && pnpm autometa run --verbose` | Exit code 0. The four scenarios run, and the manifest it names lists both entries as `active`: the voucher scenario at line 6, and the outline at line 9 with `rows: [1]`. |
| `pnpm autometa run --standalone` | Exit code 0. The same four scenarios run. |
| `pnpm autometa verify` | Exit code 0. No `AM700x` finding. |
| `cd configs/quarantine-invalid && pnpm autometa run` | Exit code 2: `AM7001 error: autometa.quarantine.json, entries[0]: "owner" is required.` No scenario runs. |
| `pnpm exec vitest run` in the same folder | Fails while the plugin loads the project, with the same `AM7001`. No scenario runs. |
| `pnpm autometa verify` in the same folder | Exit code 2 with the same `AM7001`. |

### A failing feature or process hook (standalone runtime, `integration/process-hook-failures.test.ts`)

`configs/process-hooks` is a suite with three scenarios in two features, and a `BeforeAll`, a `BeforeFeature`, an `AfterAll` and a worker fixture whose teardown each throw when `PLAYBOOK_FAIL` names them (`BeforeAll`, `BeforeFeature`, `AfterAll` or `teardown`). Left unset, the project is green, so it never turns the example's own runs red.

| Command | Expected result |
| --- | --- |
| `cd configs/process-hooks && pnpm autometa run --standalone` | Exit code 0. `Total: 3 | Passed: 3`. |
| the same, with `PLAYBOOK_FAIL=BeforeAll` (or `BeforeFeature`) | Exit code 1. All three scenarios fail with the hook's error and none of their steps run (`Total: 3 | Failed: 3`). |
| the same, with `PLAYBOOK_FAIL=AfterAll` | Exit code 1. The scenarios stay passed (`Total: 3 | Passed: 3`) and a line follows the summary: `✗ AfterAll (steps/suite.ts:30) failed: AfterAll failed: the till would not start`. |
| the same, with `PLAYBOOK_FAIL=teardown` | Exit code 1. The scenarios stay passed and the summary adds `✗ A teardown failed: ...`, naming the fixture's cleanup. |

### Recorded bindings (Vitest and the standalone runtime, `integration/recorded-bindings.test.ts`)

`autometa run` plans the project once and writes the definition each step line is bound to into the
manifest its workers read. `configs/recorded-bindings` defines "the customer asks for a refund" twice, at the
root and in the group `returns`; its feature runs the group's own. To show a worker runs the manifest's binding
and does not match the step again, the playbook hands the workers a copy of the manifest with one binding changed.

| Command | Expected result |
| --- | --- |
| `cd configs/recorded-bindings && pnpm autometa run --verbose` | One scenario passes and runs the group's definition (`express refund policy`). The verbose output names the manifest it wrote. |
| the same, with `AUTOMETA_MANIFEST` naming a copy whose `When` line is bound to the root's definition | Passes, and runs the root's (`standard refund policy`): the worker ran what the manifest records. |
| `pnpm autometa run --standalone --no-preflight` with the same `AUTOMETA_MANIFEST` | The same result in the standalone runtime. |
| `AUTOMETA_MANIFEST` naming a copy whose `Then` line is bound to a `Given` of the same sentence | Fails with `AM1018` ("is a Given step, but the step is now written with Then"); neither definition runs. |

### HTTP exchange ledger (standalone runtime, `integration/http-ledger.test.ts`)

`configs/http-ledger` is a project of its own: its steps start a small menu service on a free local
port and call it through an `HTTP` client with `ledgerPlugin()`. Each call is written to the Messages
stream as an `application/vnd.autometa.http-exchange+json` attachment on the step that made it
([what a record holds](../../documentation/website/docs/reference/api/http-client.md#the-exchange-ledger)).

| Command | Expected result |
| --- | --- |
| `pnpm autometa run --standalone -c configs/http-ledger/autometa.config.ts --format messages:reports/ledger.ndjson` | Two scenarios pass. The stream holds two exchange records: a plain `GET` (`attempts: 1`, `params.query: ["size"]`, `params.header: ["authorization"]`) and one that needed a retry (`attempts: 2`). Each sits on its `When` step and validates against the strict schema. Each also lists the shape of the service's answer (`fields: ["item:string", "price:number"]`). |
| the same, searching the stream for the header and query values the steps sent | Not found: a record lists names, never values. |
| `pnpm autometa run --standalone -c configs/http-ledger-retries/autometa.config.ts --format messages:reports/attempts.ndjson` | The scenario passes on its second attempt. Each attempt's steps check that the ledger holds exactly one exchange, the attempt's own, so the first attempt's call is not in the second attempt's ledger. The stream still holds both calls, one on each attempt. |
| `pnpm autometa run --standalone --tags @smoke --format messages:reports/smoke.ndjson` | No exchange records: a project whose clients have no ledger is unchanged. |

List the records of a run with `jq`:

```bash
jq -r 'select(.attachment.mediaType == "application/vnd.autometa.http-exchange+json") | .attachment.body' reports/ledger.ndjson
```

### A Rule's Background (standalone runtime, `integration/rule-background.test.ts`)

`configs/rule-background` has a feature with a `Background`, and a `Rule` with one of its own whose step attaches a
record.

| Command (in this folder) | Expected |
| --- | --- |
| `pnpm autometa run --standalone -c configs/rule-background/autometa.config.ts --format messages:reports/rule-background.ndjson` | One scenario passes. The stream has its four steps in order (Feature Background, Rule Background, the scenario's own), and the attachment sits on the Rule Background step. |

### Vitest runner (`integration/vitest-runner.test.ts`)

Without `--standalone` the CLI spawns Vitest. It passes `--tags` as `AUTOMETA_TAGS` and
`--dry-run` as `AUTOMETA_DRY_RUN=1`.

| Command | Expected result |
| --- | --- |
| `pnpm autometa run` | The config filter applies inside Vitest: the same 8 scenarios. |
| `pnpm autometa run --tags @smoke` | The same 4 `@smoke` scenarios as standalone. |
| `AUTOMETA_TAGS=@payments pnpm autometa run --tags @loyalty` | `--tags` replaces the shell's `AUTOMETA_TAGS`: `@loyalty`. |
| `CUCUMBER_FILTER_TAGS=@payments pnpm autometa run` | `@payments`. |
| `pnpm autometa run --dry-run` | Exit 0, no handler or hook runs. |
| `pnpm autometa run --dry-run --tags @wip` | Exit 1 with the same three diagnostics; ambiguous candidates point at `src/steps/tips.steps.ts` and `src/steps/legacy-tips.steps.ts`. |
| `AUTOMETA_TAGS=@smoke pnpm vitest run` | Running Vitest yourself: the same 4 `@smoke` scenarios. |
| `AUTOMETA_DRY_RUN=1 AUTOMETA_TAGS=@wip pnpm vitest run` | A dry run without the CLI: exit 1 with the same diagnostics. |

### Environments (profiles) (`integration/vitest-runner.test.ts`)

`autometa.config.ts` defines `smoke` (`test.tagFilter: "@smoke"`) and `payments` profiles. `-e` is
forwarded to Vitest as `AUTOMETA_ENVIRONMENT`, so the profile applies inside the Vitest process.
Precedence, highest first: `-e` (and the explicit option), `AUTOMETA_ENVIRONMENT`, the config's own
selector, `default`.

| Command | Expected result |
| --- | --- |
| `pnpm autometa run -e smoke` | The 4 `@smoke` scenarios, selected inside Vitest. |
| `pnpm autometa run --environment smoke --tags @loyalty` | `--tags` still replaces the profile's filter: `@loyalty`. |
| `AUTOMETA_ENVIRONMENT=smoke pnpm autometa run -e payments` | `-e` replaces the shell variable: `@payments`. |
| `AUTOMETA_ENVIRONMENT=smoke pnpm vitest run` | Running Vitest yourself: the 4 `@smoke` scenarios. |

### Config discovery and the project root (`integration/project-discovery.test.ts`)

The config is found with `-c`, then `AUTOMETA_CONFIG`, then an upward search from the folder you run
in. Its folder is the project root, and the config's relative paths resolve against it. Unknown
config keys are reported as AM1004; config errors exit with code 2.

| Command | Expected result |
| --- | --- |
| `cd sub && pnpm autometa run --standalone` | The config is found in the parent folder and `features` resolves to `../features`: the 8 default scenarios run. Because `sub/features` also exists, one `AM1006` warning names `roots.features`, `sub/features` and `features`. |
| `pnpm autometa run --standalone` | No `AM1006`: the working folder is the project root. |
| `pnpm autometa run --standalone -c configs/autometa.smoke.config.ts` | That config's folder is the project root (`../features` resolves back to `features`): the 4 `@smoke` scenarios. |
| `AUTOMETA_CONFIG=configs/autometa.smoke.config.ts pnpm autometa run --standalone` | The same 4 scenarios, with the file chosen by the environment. |
| `pnpm autometa run -c configs/autometa.smoke.config.ts` | Through Vitest: the CLI starts Vitest with `AUTOMETA_CONFIG` set, so the plugin loads the same config: the 4 `@smoke` scenarios. |
| `pnpm autometa run --standalone -c configs/missing.config.ts` | Exit 2, `AM1001 error: Config file not found at ...`. Nothing runs. |
| `pnpm autometa run --standalone -c configs/autometa.typo.config.ts` | Exit 2, `AM1004 error: Unknown config key "default.loging". Did you mean "default.logging"?` Nothing runs. |
| `pnpm autometa run --standalone -c configs/autometa.unknown.config.ts` | Exit 0, `AM1004 warning: Unknown config key "default.experimental" is ignored.` and the 8 default scenarios run. |
| `pnpm autometa run --standalone --strict -c configs/autometa.unknown.config.ts` | Exit 2, the same key is now an `AM1004` error. |

## Running the playbook

```bash
pnpm turbo run build --filter=@autometa/examples-cli-tags-dry-run^...
pnpm --filter @autometa/examples-cli-tags-dry-run test:integration
```

CI runs it in the "Integration tests" job (`pnpm run integrate`).

## Known limitation

In the standalone runtime the ambiguous-step candidates list the right expressions, but their
`(file:line)` points at the framework's registration code instead of the step file, because
standalone runs load a compiled bundle of the steps. Under Vitest the step file is shown.
