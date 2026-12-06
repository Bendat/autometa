# Modules discovery example (multi-group)

This example exists to exercise Autometa's **modules** feature:

- multiple module **groups** (friendly ids, each with a filesystem root)
- module-relative discovery for `features` and `steps`
- CLI filtering via:
  - `-g/--group <group>` (repeatable)
  - `-m/--module <module>` (repeatable; optionally scoped as `group/module` or `group:module`)

It also demonstrates how you can run **hoisted** features with either:

- only hoisted steps (via `--environment hoisted`)
- only grouped steps (via `-g/-m` filters)

## Step scoping (important)

This example enables **scoped step visibility** via:

- `modules.stepScoping: "scoped"`

With step scoping enabled:

- hoisted features can only use **root** steps by default
- module-relative features can use **root + group + ancestral module** steps
- sibling module steps are **not** visible (e.g. `menu` cannot see `reports`)

### Escape hatch for hoisted features

If you intentionally want a hoisted feature file to behave as-if it belongs to a module, add a tag:

- `@scope(backoffice:reports)`

## Layout

- Root step environment: `src/autometa/root.steps.ts`
- Group step environments:
  - `src/groups/brew-buddy/autometa.steps.ts`
  - `src/groups/backoffice/autometa.steps.ts`

Common steps and hooks are registered once on the base runner's own environment and
inherited natively by every `baseRunner.group(...)` environment:

- `src/autometa/base-runner.ts` (world, app, assertion plugins, parameter types; configured before any `group(...)`)
- `src/autometa/common.steps.ts` (shared steps plus a `BeforeScenario`/`AfterScenario` pair; no installer needed)
- `src/autometa/lifecycle.ts` (the `{trail}` parameter type, the `ensure.lifecycle` plugin, the hook trace)
- `src/autometa/platform.ts` (the base composition root: `PlatformApp` and its `AuditLog` service)
- Group roots:
  - `src/groups/brew-buddy/*`
  - `src/groups/backoffice/*`

Each module directory contains:

- `.features/**/*.feature`
- `steps/**/*.steps.ts`

This example also includes a nested "submodule" under Backoffice:

- `backoffice/orders/cancellations`

## What this demonstrates (group environments playbook)

`pnpm --filter @autometa/module-examples test:integration` runs
`integration/modules-playbook.test.mjs`, which drives the real CLI
(`autometa run --standalone ...`) and checks exit codes, the run summary, which
scenarios ran, and the `[lifecycle] <scenario> :: <entry>` lines printed by the
hooks. CI runs it in the "Integration tests" job. The scenarios also assert the
same behaviour from the inside.

| Behaviour | Where it is shown | Checked by |
| --- | --- | --- |
| Root steps registered on `baseRunner.steps()` work in every group without re-registration | `common.steps.ts` (`the common steps are loaded`, `the lifecycle so far is {trail}`), used by brew-buddy and backoffice features | every group scenario passes; `-g brew-buddy` / `-g backoffice` tests |
| Root hooks run in every group, once per scenario | `common.steps.ts` `BeforeScenario` / `AfterScenario` | exact lifecycle per scenario, e.g. `root:before > brew-buddy:before > brew-buddy:after > root:after` |
| Hook order: with equal `order`, inherited hooks run before group hooks for Before, and after them for After (teardown unwinds setup) | brew-buddy hooks have the default order | brew-buddy lifecycle; `the brew-buddy setup ran after the root setup` |
| An explicit `order` still wins over inheritance | backoffice `BeforeScenario(..., { order: 1 })` | backoffice lifecycle `backoffice:before > root:before > backoffice:after > root:after` |
| Parameter types from `.parameterTypes(...)` on the base runner work in root and group steps | `{trail}` in `lifecycle.ts`, used by `common.steps.ts` and brew-buddy steps | `the brew-buddy app audits {trail}` / `the brew-buddy audit log is {trail}` |
| Assertion plugins survive `.extendWorld(...)` / `.extendApp(...)` (typed and at runtime) | `ensure.lifecycle` in brew-buddy and backoffice steps | `pnpm type-check`; `the brew-buddy setup ran after the root setup`, `the backoffice setup ran before the root setup` |
| A group's `extendApp(App.compositionRoot(...))` yields the group's app, built on the base app's services | `src/groups/brew-buddy/autometa.steps.ts` (`BrewBuddyApp` depends on the base `AuditLog`) | `the brew-buddy app is available` |
| Groups that do not extend the app get the base app | backoffice | `the platform app is available` |
| Each scenario gets a fresh world and app | brew-buddy menu feature: two scenarios each audit and check an exact log | `Each scenario gets its own world and app`; exact lifecycle in every scenario |
| `-g` and `-m` select only that group/module, and the inherited behaviour still applies | CLI flags | `-g backoffice -m reports`, `-m brew-buddy/menu`, hoisted `@scope(backoffice:reports)` feature tests |
| Group-local steps stay in their group | `src/groups/backoffice/reports/.negative/brew-buddy-step-in-backoffice.feature` (expected to fail) | exit code 1, `No step definition matched` for the brew-buddy step, the root step before it passes |

Minimal adoption code:

```ts
// base-runner.ts: configure shared things before any group(...) call
export const baseRunner = CucumberRunner.builder<BaseWorld>()
  .expressionMap<SharedExpressionTypes>()
  .withWorld<BaseWorld>(defaults)
  .app(platformCompositionRoot)
  .assertionPlugins(sharedAssertionPlugins)
  .parameterTypes(sharedParameterTypes)
  .derivable();

// common.steps.ts: register shared steps and hooks once, on the base runner
const { Given, BeforeScenario } = baseRunner.steps();

// groups/<name>/autometa.steps.ts: one environment per group
export const stepsEnvironment = baseRunner
  .group("brew-buddy")
  .extendWorld<BrewBuddyWorld>({ brewBuddy: { seen: [] } })
  .extendApp(App.compositionRoot(BrewBuddyApp, { deps: [BrewBuddyService, AuditLog], setup }))
  .steps();
```

## Try it

From the repo root:

- Run Brew Buddy group:
  - `pnpm --filter @autometa/module-examples test` (runs both groups)
  - or `pnpm --filter @autometa/module-examples --silent exec autometa run --standalone -g brew-buddy`

- Run Backoffice group:
  - `pnpm --filter @autometa/module-examples --silent exec autometa run --standalone -g backoffice`

### Hoisted vs grouped demo

Hoisted feature with **hoisted-only** steps (uses `autometa.config.ts` environment `hoisted`):

- `pnpm --filter @autometa/module-examples --silent exec autometa run --standalone --environment hoisted src/features/hoisted-only.feature`

Hoisted feature with **grouped-only** steps (default environment + module filters):

- `pnpm --filter @autometa/module-examples --silent exec autometa run --standalone -g backoffice -m reports src/features/hoisted-with-grouped-steps.feature`

### Ambiguity demo

Because both groups have an `orders` module, `-m orders` is ambiguous unless you scope it:

- `autometa run --standalone -g brew-buddy -m orders`
- `autometa run --standalone -m brew-buddy/orders`
- `autometa run --standalone -m backoffice:orders`

### Submodule demo

Because "modules" can be nested by declaring a module path, you can select a submodule using `:` as a path separator:

- `autometa run --standalone -g backoffice -m orders:cancellations`
- `autometa run --standalone -m backoffice:orders:cancellations`
