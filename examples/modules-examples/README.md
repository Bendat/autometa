# Modules discovery example (multi-group)

This example exists to exercise Autometa's **modules** feature, on the v1 suite tree:

- multiple module **groups** (friendly ids, each with a filesystem root)
- module-relative discovery for `features` and `steps`
- a **nested module**: a submodule of a module, `backoffice/orders/cancellations`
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

The suite tree: one root, a node for each group and module, and the step files that use them.

```text
src/
  suite.ts                              the root: defineSuite(), with the root steps and hooks
  audit-log.ts, lifecycle.ts            a service the root's fixture builds, and the hook trace
  groups/brew-buddy/
    node.ts                             the group and its modules (menu, orders)
    autometa.steps.ts                   the group's steps and hooks
    app.ts, services/                   the group's fixture and its service
    menu/steps/menu.steps.ts            steps of the menu module
    orders/steps/orders.steps.ts        steps of the orders module
  groups/backoffice/
    node.ts                             the group, its modules, and the nested cancellations submodule
    autometa.steps.ts                   the group's steps and hooks
    reports/steps/*.steps.ts            steps of the reports module
    orders/steps/orders.steps.ts        steps of the orders module
    orders/cancellations/steps/*.ts     steps of the cancellations submodule
  hoisted/steps.ts                      the root of the `hoisted` environment
```

Each module directory holds its features in `.features/**/*.feature` and its steps in `steps/**/*.steps.ts`.

Every group and module is declared in a `node.ts`, and each step file imports its node and defines its steps on it. The
config lists the root, the group nodes and the group step files in `roots.steps`. Each module's own step files are
found through `modules.relativeRoots.steps`.

## From the builder to the suite tree

This example was a builder project: a base runner that the groups derived from, an `app` composition root, and an
assertion plugin. The tree replaces each part:

| Builder                                   | Suite tree                                                     |
| ----------------------------------------- | -------------------------------------------------------------- |
| `CucumberRunner.builder<BaseWorld>()`     | `defineSuite({ ... })` in `src/suite.ts`                       |
| `.withWorld(defaults)`, `world.state`     | `state: { name: slot<T>() }` on the node, read as `state.name` |
| `.app(platformCompositionRoot)`           | `fixtures()`: `audit` on the root, read as `app.audit`         |
| `baseRunner.group("brew-buddy")`          | `root.group("brew-buddy", { ... })` in `groups/brew-buddy/node.ts` |
| `.extendApp(App.compositionRoot(...))`    | the group's own `fixtures()`: `brewBuddyApp`                   |
| `.assertionPlugins({ lifecycle })`        | `assertions: { facets: { lifecycle } }`, made with `defineFacet` |
| `.parameterTypes([...])`                  | `parameterTypes: [defineParameterType(...)]`                   |
| `common.steps.ts` on `baseRunner.steps()` | steps and hooks on the root, inherited by every node           |
| `BeforeScenario`, `AfterScenario`         | `Before`, `After`, with `{ name, order }` as the first argument |
| a module, found by its folder             | `group.module("name")` in the group's `node.ts`                |
| a submodule, listed under `submodules`    | `module.module("name")`, the submodule of a module             |

## What this demonstrates (group environments playbook)

`pnpm --filter @autometa/module-examples test:integration` runs
`integration/modules-playbook.test.mjs`, which drives the real CLI
(`autometa run --standalone ...`) and checks exit codes, the run summary, which
scenarios ran, and the `[lifecycle] <scenario> :: <entry>` lines the hooks print with
`console.log`. The standalone runtime captures the console, so the report shows each line
indented under the hook that made it, in the order the hooks ran, and the playbook reads
them there. CI runs it in the "Integration tests" job. The scenarios also assert the
same behaviour from the inside.

| Behaviour | Where it is shown | Checked by |
| --- | --- | --- |
| Root steps on the root node work in every group and module without re-registration | `src/suite.ts` (`the common steps are loaded`, `the lifecycle so far is {trail}`), used by brew-buddy and backoffice features | every group scenario passes; `-g brew-buddy` / `-g backoffice` runs |
| Root hooks run once per scenario, around each node's hooks | `src/suite.ts` `Before` / `After` (`record root setup`, `record root teardown`) | exact lifecycle per scenario, e.g. `root:before > brew-buddy:before > brew-buddy:after > root:after` |
| Hook order: with equal `order`, the root's `Before` runs before a group's, and the group's `After` before the root's | brew-buddy hooks have the default order | brew-buddy lifecycle; `the brew-buddy setup ran after the root setup` |
| An explicit `order` still wins over inheritance | backoffice `Before({ name, order: 1 }, ...)` | backoffice lifecycle `backoffice:before > root:before > backoffice:after > root:after` |
| Parameter types on the root work in root and group steps | `{trail}` in `src/suite.ts`, used by root and brew-buddy steps | `the brew-buddy app audits {trail}` / `the brew-buddy audit log is {trail}` |
| Facets on the root reach every node, as `ensure.<facet>` | `ensure.lifecycle.is` in `src/suite.ts`, used by brew-buddy and backoffice steps | `pnpm type-check`; `the brew-buddy setup ran after the root setup`, `the backoffice setup ran before the root setup` |
| A group's fixture is built on a root fixture | `brewBuddyApp` in `src/groups/brew-buddy/node.ts`, reads `app.audit` | `the brew-buddy app is available` |
| A group with no fixture of its own reads the root's | backoffice reads the root's `audit` | `the platform app is available` |
| Each scenario gets fresh state and fixtures | brew-buddy menu feature: two scenarios each audit and check an exact log | `Each scenario gets its own world and app`; exact lifecycle in every scenario |
| A nested module is a `module.module(...)` node | `backoffice/node.ts` (`cancellations`), listed under `orders` in the config | `Discover backoffice/orders/cancellations steps and features` |
| `-g` and `-m` select only that group/module, and the inherited behaviour still applies | CLI flags | `-g backoffice -m reports`, `-m brew-buddy/menu`, hoisted `@scope(backoffice:reports)` feature tests |
| Group-local steps stay in their group | `src/groups/backoffice/reports/.negative/brew-buddy-step-in-backoffice.feature` (expected to fail) | exit code 1, `AM2101: No step definition matched` for the brew-buddy step (the feature sits outside the project's feature roots, so the preflight has no plan for it and cannot tell it is defined in another group), the root step before it passes |

Minimal adoption code:

```ts
// src/suite.ts: the root. Root steps, hooks, parameter types, facets, state and fixtures are inherited by every node.
import { defineFacet, defineParameterType, defineSuite, slot, type FacetContext } from "@autometa/autometa";

export const root = defineSuite({
  parameterTypes: [trail],
  assertions: { facets: { lifecycle } },
  state: { rootLoaded: slot<boolean>() },
  fixtures() {
    return {
      lifecycle: (): string[] => [],
      audit: () => new AuditLog(),
    };
  },
});
export const { Given, Then, Before, After } = root;

Before({ name: "record root setup" }, ({ app, scenario }) => {
  recordLifecycle(app.lifecycle, scenario.name, "root:before");
});

// src/groups/brew-buddy/node.ts: a group, with its own state and fixture, and its module.
export const brewBuddy = root.group("brew-buddy", {
  state: { brewBuddyLoaded: slot<boolean>() },
  fixtures() {
    return { brewBuddyApp: ({ app }) => new BrewBuddyApp(new BrewBuddyService(), app.audit) };
  },
});
export const menu = brewBuddy.module("menu", { state: { brewBuddyMenuSeen: slot<boolean>() } });
export const { Given, When, Then, Before, After } = brewBuddy;

// src/groups/brew-buddy/menu/steps/menu.steps.ts: a module's step file imports its node.
import { menu } from "../../node";

const { Given, Then } = menu;
Given("the brew-buddy menu module is discoverable", ({ state }) => {
  state.brewBuddyMenuSeen = true;
});
```

## The report

`autometa-report` turns a run into one HTML file, and the groups and modules here give it something to show: a page for each
group and module. The config adds a panel of its own, `report/owners.panel.ts`, which reads the `@owner:` tags of the
features and adds an **Owners** tab to the report and to every group and module page.

```bash
pnpm exec autometa run --standalone --format messages -g brew-buddy -g backoffice
pnpm exec autometa list --json --groups --modules --features > reports/project.json
pnpm exec autometa-report reports/run.ndjson --project reports/project.json
```

`reporting.report.panels` in `autometa.config.ts` names the panel; it is bundled into the report, which stays one file.
`integration/report-panels.test.mjs` runs these three commands (`pnpm test:integration`), and `packages/report` tests
the panel drawn in the report. See [Autometa Report](../../documentation/website/docs/reference/technical/report.md#panels).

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
