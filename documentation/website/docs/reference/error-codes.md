---
sidebar_position: 4
---

# Error codes

Autometa diagnostics carry a stable code, so you can search for it, match it in tooling and look it up here. Two families exist today:

- **`AM####`** codes, from one registry with fixed ranges (below). New diagnostics get an `AM` code.
- **Descriptive `AUTOMETA_*` codes**, from earlier RC releases. They stay as they are: renaming them would break code that matches them, and a breaking change belongs to the v1 line. The [planned AM code](#descriptive-codes) column shows the number each would get then.

Every section on this page has a stable anchor, the code in lower case: `#am1001`, `#autometa_invalid_duration`. Each section says what the code means, which package emits it, what the message looks like, a short way to trigger it, and how to fix it.

Each section carries a **Status**:

- `emitted`: the source emits it today.
- `planned`: reserved by the registry, not emitted yet. The section describes the intent and may change.
- `pending`: implemented in an open pull request, not on `main` yet.

A test (`scripts/error-codes.spec.ts`) keeps this page and the source in step: a code in package source needs a section here, and a section marked `emitted` needs a code in the source.

## Ranges

| Range | Covers |
| --- | --- |
| `AM1xxx` | Config and project |
| `AM10xx` | Config and manifest |
| `AM11xx` | Introspection and load limits |
| `AM12xx` | Selection (`-g`, `-m`, paths, tags) |
| `AM13xx` | Environment requirements |
| `AM2xxx` | Discovery, steps and plan-time checks |
| `AM21xx` | Step resolution and feature placement |
| `AM22xx` | Scaffolding |
| `AM3xxx` | Execution |
| `AM4xxx` | HTTP |
| `AM5xxx` | Assertions and test quality |
| `AM6xxx` | Lint |
| `AM7xxx` | Test integrity under agents |
| `AM8xxx` | AI runtime |
| `AM9xxx` | Migration and codemod |

The `AM1xxx` sub-ranges and the four named `AM2xxx` codes (`AM2101`, `AM2102`, `AM2103`, `AM2201`) are decided. Other numbers inside a range are assigned when a diagnostic is added.

## Exit codes

One table for every command. It documents the intent. The last column says what the CLI returns today, checked against the source (`packages/cli/src/commands/run.ts`, `packages/project/src/diagnostics.ts`).

| Exit code | Meaning | Returned today? |
| --- | --- | --- |
| `0` | Success | Yes |
| `1` | Test failures | Yes. Also returned for any other unexpected error (an uncaught exception, a runner that could not start) and for a usage error that the argument parser reports (an unknown option). A native runner's own exit code is collapsed to `1`. |
| `2` | Plan, usage or config error | Yes, for a config or project diagnostic (`ProjectError`: [AM1001](#am1001), [AM1004](#am1004), [AM2108](#am2108)). Not yet for a usage error, which exits `1`. |
| `3` | Load error | No |
| `4` | Diagnostics under `--strict` | No. `--strict` today only turns unknown config keys into errors, which exit `2`. |
| `5` | Infra or service setup failure | No |
| `6` | AI decision under `--require-ai-free` | No |
| `7` | Env check partial | No |
| `8` | Report gate failed | No |
| `78` | Env unavailable | No |
| `130` | Interrupted | No. The CLI installs no signal handler of its own. |

Warnings never change the exit code.

## Code index

| Code | Severity | Package | Status |
| --- | --- | --- | --- |
| [`AM1001`](#am1001) | error | `@autometa/project` | emitted |
| [`AM1004`](#am1004) | error, warning | `@autometa/project` | emitted |
| [`AM1006`](#am1006) | warning | `@autometa/cli` | emitted |
| [`AM1201`](#am1201) | error | `@autometa/project` | emitted |
| [`AM1202`](#am1202) | error | `@autometa/project` | emitted |
| [`AM1203`](#am1203) | error | `@autometa/project` | emitted |
| [`AM1204`](#am1204) | warning | `@autometa/project` | emitted |
| [`AM1205`](#am1205) | warning | `@autometa/project` | emitted |
| [`AM2101`](#am2101) | error | not assigned | planned |
| [`AM2102`](#am2102) | error | not assigned | planned |
| [`AM2103`](#am2103) | error | not assigned | planned |
| [`AM2108`](#am2108) | error, warning | `@autometa/project` | emitted |
| [`AM2201`](#am2201) | warning | not assigned | planned |
| [`AM5001`](#am5001) | error | `@autometa/assertions` | emitted |

## Descriptive codes

These codes predate the registry. They are kept as they are in the RC line. The last column is a proposal for the v1 line, inside the registry's ranges, not a commitment.

| Code | Package | Status | Planned AM code |
| --- | --- | --- | --- |
| [`AUTOMETA_DEPRECATED_TAG_*`](#autometa_deprecated_tag) | `@autometa/executor` | emitted | `AM2301` (plan-time check) |
| [`AUTOMETA_INVALID_DURATION`](#autometa_invalid_duration) | `@autometa/executor` | emitted | `AM1007` (config and manifest) |
| [`AUTOMETA_LISTENER_FAILED`](#autometa_listener_failed) | `@autometa/events` | pending PR 567 | `AM3101` (execution) |
| [`AUTOMETA_SKIPPED_EVENTS_FAILED`](#autometa_skipped_events_failed) | `@autometa/executor` | pending PR 567 | `AM3102` (execution) |
| [`AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`](#autometa_dto_unsupported_decorator_target) | `@autometa/dto-builder` | emitted | `AM3201` (execution) |
| [`AUTOMETA_DTO_DECORATOR_METADATA_MISSING`](#autometa_dto_decorator_metadata_missing) | `@autometa/dto-builder` | emitted | `AM3202` (execution) |
| [An invalid tag expression](#invalid-tag-expression) | `@autometa/executor`, `@autometa/project` | emitted, no code | `AM1206` (selection) |

Environment variables such as `AUTOMETA_CONFIG`, `AUTOMETA_TAGS` and `AUTOMETA_DRY_RUN` are not codes. They are described in the [CLI reference](./cli.md).

## AM1xxx: config and project

### `AM1001` {#am1001}

**Status:** emitted. **Severity:** error. **Exit code:** 2.

**Meaning.** No Autometa config was found, or the file named with `-c`/`--config` or `AUTOMETA_CONFIG` does not exist. An explicit path that is missing is an error; the search does not carry on.

**Emitted by.** `@autometa/project` (`packages/project/src/find-config.ts:124` for the search, `:154` for an explicit path). The CLI, the Vitest plugin and the Jest transformer stop with it. The Playwright loader falls back to default step roots when it finds no config.

**Message.**

```text
AM1001 error: Config file not found at "/repo/configs/missing.config.ts" (from the config option).
AM1001 error: No Autometa config file found, starting from "/tmp/empty" and searching up 3 folders (to "/"). Expected autometa.config.{ts,mts,cts,js,mjs,cjs} or autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}. Pass a file with -c/--config or AUTOMETA_CONFIG.
```

**Triggered by.**

```bash
pnpm exec autometa run -c configs/missing.config.ts
echo $?   # 2
```

**Fix.** Create `autometa.config.ts` at the project root, or pass the right file with `-c`. A `-c` path is relative to the folder you run from. See [Config discovery and the project root](./cli.md#config-discovery-and-the-project-root).

### `AM1004` {#am1004}

**Status:** emitted. **Severity:** error, or warning. **Exit code:** 2 for an error, 0 for a warning.

**Meaning.** The config object passed to `defineConfig` has a key Autometa does not know. The schema drops such keys silently, so a misspelling does nothing. A key that looks like a misspelling of a known key is an error with a "did you mean" hint. Any other unknown key is a warning, or an error under `--strict`.

**Emitted by.** `@autometa/project` (`packages/project/src/unknown-keys.ts:93`), printed by `@autometa/cli`. The Vitest plugin, Jest transformer and Playwright loader do not report it.

**Message.**

```text
AM1004 error: Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?
AM1004 warning: Unknown config key "default.experimental" is ignored.
AM1004 error: Unknown config key "default.experimental" (--strict makes unknown keys errors).
```

**Triggered by.**

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    modules: { stepScopping: "scoped" }, // misspelling of stepScoping
  },
});
```

**Fix.** Correct the key named in the message. If the key is deliberate (for a newer version, say), leave the warning in place and do not use `--strict`. Custom entries under `roots` are valid and never reported.

### `AM1006` {#am1006}

**Status:** emitted. **Severity:** warning (temporary). **Exit code:** 0.

**Meaning.** A relative path in the config now resolves against the config file's folder (the project root), not the folder you ran from, and a different file or folder exists at the old place. One warning per run names the first path and says how many others moved.

**Emitted by.** `@autometa/cli` (`packages/cli/src/utils/root-transition.ts:112`); the code constant lives in `@autometa/project`. It is removed in a later minor release.

**Message.**

```text
AM1006 warning: roots.features entry "features" now resolves against the config file's folder ("/repo"), not the working folder ("/repo/app"): it was "/repo/app/features" and is now "/repo/features". 1 other path changed the same way. Run from the config's folder or move the path. This warning is temporary.
```

**Triggered by.**

```bash
cd /repo/app          # has its own features/ folder
pnpm exec autometa run   # config is in /repo, roots.features is "features"
```

**Fix.** Run from the config's folder, change the path in the config (`"app/features"`), or move the folder.

### `AM1201` {#am1201}

**Status:** emitted. **Severity:** error. **Exit code:** none from `autometa run` yet (see the note below).

**Meaning.** A group named with `-g` is not declared in `modules.groups`.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/select.ts:104`), through `resolveProject` and `selectNodes`. `autometa run` does not print `AM1201` to `AM1205` yet; they are visible to code that calls the [project API](./project-api.md).

**Message.**

```text
Unknown group "billing" in -g. Available groups: admin-api, public-api.
```

**Triggered by.**

```ts
// `input` is the ProjectInput built from your config, features and step files.
const model = resolveProject(input, { groups: ["billing"] });
model.diagnostics; // [{ code: "AM1201", severity: "error", ... }]
```

**Fix.** Use a group declared in `modules.groups`, or declare the group.

### `AM1202` {#am1202}

**Status:** emitted. **Severity:** error. **Exit code:** none from `autometa run` yet.

**Meaning.** A module named with `-m` matches no declared module (inside the selected groups).

**Emitted by.** `@autometa/project` (`packages/project/src/pure/select.ts:171`).

**Message.**

```text
Unknown module "orders" in -m. Available modules: admin-api/users, admin-api/roles.
```

**Triggered by.**

```ts
resolveProject(input, { modules: ["orders"] });
```

**Fix.** Use `<group>/<module>` or `<group>:<module>`, or an unambiguous suffix of a declared module.

### `AM1203` {#am1203}

**Status:** emitted. **Severity:** error. **Exit code:** none from `autometa run` yet.

**Meaning.** A module suffix given with `-m` matches more than one declared module.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/select.ts:142`).

**Message.**

```text
Module filter "users" is ambiguous. Candidates: admin-api/users, public-api/users. Use "<group>/<module>" or "<group>:<module>" to disambiguate.
```

**Triggered by.**

```ts
resolveProject(input, { modules: ["users"] }); // two groups declare "users"
```

**Fix.** Qualify the module: `-m admin-api/users` or `-m admin-api:users`.

### `AM1204` {#am1204}

**Status:** emitted. **Severity:** warning. **Exit code:** 0.

**Meaning.** A path given explicitly lies entirely outside the selected groups and modules, so it selects no features.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/resolve.ts:302`).

**Message.**

```text
The path "features/public" is entirely outside the selected groups and modules, so it selects no features.
```

**Triggered by.**

```ts
resolveProject(input, { groups: ["admin-api"], paths: ["features/public"] });
```

**Fix.** Drop the path, or widen the group or module selection to include it.

### `AM1205` {#am1205}

**Status:** emitted. **Severity:** warning. **Exit code:** 0.

**Meaning.** A selection (groups, modules, paths or tags) was given and matches no scenarios.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/resolve.ts:316`).

**Message.**

```text
The selection matches no scenarios.
```

**Triggered by.**

```ts
resolveProject(input, { tags: "@does-not-exist" });
```

**Fix.** Check the tag expression, group, module and path spelling against what the project declares.

## AM2xxx: discovery, steps and plan-time checks

### `AM2101` {#am2101}

**Status:** planned. **Severity:** error.

**Meaning.** A step in a scenario has no matching step definition (an undefined step).

**Emitted by.** Not emitted yet. Today an undefined step fails the scenario, or the `--dry-run`, with a message that names `file:line` and suggestions but no code.

**Message.** Not assigned.

**Triggered by.** A `Given` line with no step definition, under `--dry-run`.

**Fix.** Add the step definition, or fix the wording of the step.

### `AM2102` {#am2102}

**Status:** planned. **Severity:** error.

**Meaning.** A step matches more than one step definition (an ambiguous step).

**Emitted by.** Not emitted yet. Today the failure has no code.

**Message.** Not assigned.

**Triggered by.** Two step definitions whose patterns both match one step.

**Fix.** Make the patterns distinct, or scope one of the definitions.

### `AM2103` {#am2103}

**Status:** planned. **Severity:** error.

**Meaning.** A step matches a definition that is not in scope for the module the scenario runs on.

**Emitted by.** Not emitted yet.

**Message.** Not assigned.

**Triggered by.** A scenario in one module using a step defined only in a sibling module.

**Fix.** Move the definition up to a shared scope, or import it where it is needed.

### `AM2108` {#am2108}

**Status:** emitted. **Severity:** error, or warning. **Exit code:** 2 for an error, 0 for a warning.

**Meaning.** A feature cannot be placed on the node (group or module) its directory or `@scope` tag names. An error when a directory-scoped feature implies a group or module that `modules.groups` does not declare, while `hoistedFeatures.strict` is on (the default), or when a `@scope` tag names an undeclared group. A warning when a `@scope` tag names an undeclared module whose group or an ancestor module is declared; the feature runs on that ancestor.

**Emitted by.** `@autometa/project` (`packages/project/src/pure/nodes.ts:342` for directories, `packages/project/src/pure/resolve.ts:109`, `:123` and `:137` for `@scope` tags). The CLI stops on an error before running anything.

**Message.**

```text
AM2108 error: Feature "src/features/ghost/get-ghost.feature" is under "src/features" and implies group "ghost", but "ghost" is not declared in config.modules.groups.
```

**Triggered by.**

```text
src/features/ghost/get-ghost.feature     # config declares no group named "ghost"
```

**Fix.** Declare the group or module in `modules.groups`, or move the feature. See [How Autometa decides what runs](../architecture/how-autometa-decides-what-runs.md#a-feature-that-cannot-be-placed).

### `AM2201` {#am2201}

**Status:** planned. **Severity:** warning.

**Meaning.** Scaffolding left behind: a generated step or placeholder that was never filled in.

**Emitted by.** Not emitted yet.

**Message.** Not assigned.

**Triggered by.** A generated step definition body that still throws "not implemented".

**Fix.** Implement the step, or delete the scaffold.

## AM5xxx: assertions and test quality

### `AM5001` {#am5001}

**Status:** emitted. **Severity:** error. **Exit code:** 1 (the step fails).

**Meaning.** An async assertion (`resolves`, `rejects` or `eventually`) was created but not awaited. It could not fail the step, so the step fails for it instead of passing silently.

**Emitted by.** `@autometa/assertions` (the code is `UNAWAITED_ASSERTION_CODE`, `packages/assertions/src/async/tracking.ts:8`, carried by `UnawaitedAssertionError` at `:26`).

**Message.**

```text
UnawaitedAssertionError: AM5001: un-awaited assertion 'eventually.toMatchObject' at src/steps/repair.steps.ts:42
```

**Triggered by.**

```ts
Then("the repair is recorded", async () => {
  ensure(repairs.latest()).eventually.toMatchObject({ status: "done" }); // not awaited
});
```

**Fix.** Await it: `await ensure(...).eventually.toMatchObject(...)`. See [Async assertions](./assertions.md).

## Descriptive codes, in detail

### `AUTOMETA_DEPRECATED_TAG_*` {#autometa_deprecated_tag}

**Status:** emitted. **Severity:** warning (a Node `DeprecationWarning`). **Planned AM code:** `AM2301`.

**Meaning.** A scenario, rule or feature uses the deprecated `@failing` or `@fails` tag. Those tags report a failing scenario as passed. The code is `AUTOMETA_DEPRECATED_TAG_FAILING` or `AUTOMETA_DEPRECATED_TAG_FAILS`, once per tag per process.

**Emitted by.** `@autometa/executor` (`packages/executor/src/modes.ts:57`).

**Message.**

```text
(node:1234) [AUTOMETA_DEPRECATED_TAG_FAILING] DeprecationWarning: The @failing tag is deprecated and will be removed in a future major release. It reports a failing scenario as passed. First used by scenario "Checkout" in feature "Cart" (features/cart.feature). Exclude known failures with a tag filter such as "not @known-failure" (--tags or test.tagFilter), or mark the scenario unfinished with a Pending(...) step.
```

**Triggered by.**

```gherkin
@failing
Scenario: Checkout
  Given a full cart
```

**Fix.** Remove the tag. Exclude known failures with `--tags "not @known-failure"` or `test.tagFilter`, or mark the scenario with a `Pending(...)` step.

### `AUTOMETA_INVALID_DURATION` {#autometa_invalid_duration}

**Status:** emitted. **Severity:** error. **Planned AM code:** `AM1007`.

**Meaning.** A timeout given as a string is not a duration. Accepted forms are a number of milliseconds, or a string such as `'500ms'`, `'30s'`, `'2m'`, `'1.5h'`.

**Emitted by.** `@autometa/executor` (`packages/executor/src/timeouts.ts:18`, class `InvalidDurationError`, a `TypeError` with a `code` property).

**Message.**

```text
Timeout "30sec" of the scenario is not a duration: use a number of milliseconds or a string such as '500ms', '30s', '2m' or '1h'
```

**Triggered by.**

```ts
import { parseDurationString } from "@autometa/executor";

parseDurationString("30sec"); // throws InvalidDurationError
```

The same error comes from a scenario or hook timeout, or from `test.timeout` when it reaches the executor (`Timeout "30sec" of config \`test.timeout\` ...`). Config validation may reject a malformed `test.timeout` earlier.

**Fix.** Use a unit the grammar accepts: `ms`, `s`, `m` or `h`, for example `"30s"`.

### `AUTOMETA_LISTENER_FAILED` {#autometa_listener_failed}

**Status:** pending PR 567. **Severity:** warning (a Node warning, once per listener). **Planned AM code:** `AM3101`.

**Meaning.** A test listener threw or rejected while handling an event. The error is isolated: the hook or test that emitted the event does not fail, the other listeners still run, and the failure is also published as an `error` event.

**Emitted by.** `@autometa/events` (in PR 567: `packages/events/src/dispatcher.ts`, `LISTENER_FAILED_WARNING_CODE`). Not on `main` yet.

**Message.**

```text
(node:1234) [AUTOMETA_LISTENER_FAILED] Warning: Listener testrail threw while handling "scenario.completed" in scenario "Checkout" of feature "Cart" (features/cart.feature): connect ECONNREFUSED. The error was isolated and the run continues; further errors from this listener are not warned about again. Register it with { strict: true } to fail the run instead.
```

**Triggered by.**

```ts
registerTestListener({
  onScenarioCompleted() {
    throw new Error("boom");
  },
});
```

**Fix.** Fix the listener. To make its errors fail the run, register it with `{ strict: true }`. Give it a `name` to identify it in the warning.

### `AUTOMETA_SKIPPED_EVENTS_FAILED` {#autometa_skipped_events_failed}

**Status:** pending PR 567. **Severity:** warning. **Planned AM code:** `AM3102`.

**Meaning.** The events of a feature in which no scenario runs could not be delivered (for example a listener's `strict` error). The feature is skipped as before; only the events are lost.

**Emitted by.** `@autometa/executor` (in PR 567: `packages/executor/src/skipped-events.ts`, `SKIPPED_EVENTS_FAILED_CODE`). Not on `main` yet.

**Message.**

```text
(node:1234) [AUTOMETA_SKIPPED_EVENTS_FAILED] Warning: Could not deliver the events of feature "Cart" (features/cart.feature), which has no scenario that runs: boom
```

**Triggered by.** Skip every scenario of a feature (for example `--tags "@nothing"`) while a `{ strict: true }` listener throws on the feature events.

**Fix.** Fix the listener that threw; the message ends with its error.

### `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET` {#autometa_dto_unsupported_decorator_target}

**Status:** emitted. **Severity:** error (a `DtoDecoratorError`, a `TypeError`). **Planned AM code:** `AM3201`.

**Meaning.** A DTO default decorator was put on something other than a public instance field: a static field, a `#private` field, a method or an accessor.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/decorators/defaults.ts:66` and `:74`).

**Message.**

```text
DTO default decorators cannot decorate static field "count". Builders only set public instance properties.
```

**Triggered by.**

```ts
class Customer {
  @DefaultValueDecorators.value(0) static count: number; // static
}
```

**Fix.** Decorate public instance fields only.

### `AUTOMETA_DTO_DECORATOR_METADATA_MISSING` {#autometa_dto_decorator_metadata_missing}

**Status:** emitted. **Severity:** error (a `DtoDecoratorError`). **Planned AM code:** `AM3202`.

**Meaning.** A standard decorator ran without `context.metadata`, so the default cannot be recorded. The toolchain does not support decorator metadata.

**Emitted by.** `@autometa/dto-builder` (`packages/dto-builder/src/decorators/defaults.ts:82`).

**Message.**

```text
DTO default decorators need decorator metadata (context.metadata) to record "name". Use TypeScript 5.2+ or an esbuild/SWC version that supports standard decorator metadata.
```

**Triggered by.** A standard (non-`experimentalDecorators`) decorator compiled by esbuild older than 0.21.

**Fix.** Use TypeScript 5.2+, esbuild 0.21+ (Vitest 2+), or turn on `experimentalDecorators`.

### An invalid tag expression {#invalid-tag-expression}

**Status:** emitted, with no code of its own. **Planned AM code:** `AM1206`.

**Meaning.** The expression given to `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` or `test.tagFilter` does not parse. Both the executor and the project model hand it to `@cucumber/tag-expressions` and let the parser's error escape unchanged, so the error has no Autometa code and the CLI exits `1`, not `2`.

**Emitted by.** `@autometa/executor` (`packages/executor/src/tag-filter.ts:37`) and `@autometa/project` (`packages/project/src/pure/tags.ts:24`); the message is the parser's.

**Message.**

```text
Tag expression "@a @b" could not be parsed because of syntax error: Expected operator.
Tag expression "(@a or @b" could not be parsed because of syntax error: Unmatched (.
```

Some malformed expressions (`"@a and"`, `"not"`) give only `empty stack`.

**Triggered by.**

```bash
pnpm exec autometa run --tags "@smoke @slow"
```

**Fix.** Join tags with `and`, `or` and `not`, and balance the brackets: `"@smoke and not @slow"`.
