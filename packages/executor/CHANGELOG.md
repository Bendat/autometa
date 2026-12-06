# @autometa/executor

## 1.0.0-rc.6

### Major Changes

- 0e8b4e84: Add the `@autometa/executor/internal` subpath, which is not public API and carries no semver promise. `createStepArgumentMatcher` and the `StepArgumentMatcher` type moved there from the package root, so the public API does not grow just for the CLI's `verify`. Import them from `@autometa/executor/internal` if you must; they may change in any release.
- 3a2d744f: **Breaking** (D-63): hooks of equal `order` and equal scope depth break the tie by registration order for `Before*` hooks and by the reverse of it for `After*` hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`), so teardown unwinds setup under the standalone runtime, Vitest, Jest and Playwright. An explicit `order` is unchanged: lower first for `Before*`, higher first for `After*`. To keep the old sequence, give the hooks explicit `order` values.
- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 35770547: Diagnostics and exit codes. These are behaviour changes on the RC line, which is why the bump is minor and not patch.

  - **Invalid `--tags` expression (AM1206).** An expression that does not parse used to let the raw `@cucumber/tag-expressions` error escape (for `"@a and"` or `"not"`, only `empty stack`) and the CLI exited 1. It is now a coded `AM1206` error that quotes the expression, names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or a hook's `tags`), and hints at a dangling operator. The CLI checks the expression before starting any runner and exits 2. `@autometa/project` and `@autometa/executor` throw the new `TagExpressionError`, so the Vitest plugin, Jest transformer and Playwright loader print the same message. `@autometa/executor` now depends on `@autometa/project`.
  - **Exit codes.** A usage error from the argument parser (an unknown option, a missing argument) now exits 2 (was 1). A step or support file that throws or fails to compile while loading in the standalone runtime now exits 3 (was 1), reported as `AM1109` with the files being loaded. Failed scenarios still exit 1. When a native runner (Vitest, Jest, Playwright) exits non-zero, `autometa run` now exits with the runner's own code, and a runner killed by a signal gives 128 plus the signal number (130 for Ctrl+C); before, the signal case reported success. Scripts that test for exactly `1` should test for non-zero. The error-code registry's exit-code table says which codes are returned now.
  - **After-step hook errors.** When a step handler and an `AfterStep` hook both fail, the handler's error stays the primary failure and the hook's error is attached, with both messages in the message text. The hook's error used to replace the handler's.

- 7fbd4188: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- af891810: Deprecate the `@failing` and `@fails` mode tags, which report a failing scenario as passed. Behaviour is unchanged. The first use of each tag in a run now emits one Node `DeprecationWarning` (code `AUTOMETA_DEPRECATED_TAG_FAILING` or `AUTOMETA_DEPRECATED_TAG_FAILS`) naming the feature file, feature and scenario, and saying the tag will be removed in a future major release. Replace known failures with an ordinary tag excluded through `test.tagFilter` (for example `not @known-failure`), or a `Pending(...)` step. `resolveModeFromTags` takes an optional third `origin` argument used only to name the first use in the warning; the new `ModeTagOrigin` type is exported.
- 6c0c368a: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 5b1e84a0: Add `world.runtime.getDataTable(options?)` and `world.runtime.requireDataTable(options?)`, which return the current step's table as a `DataTable` from `@autometa/gherkin` (strings, no coercion). `requireDataTable` throws a clear error when the step has no table; neither one clears the table. Pass `{ transpose: true }` to read a vertical key/value table. A standalone `getDataTable(world, options?)` is exported too. The `"matrix"` overloads of `getTable`, `consumeTable` and `requireTable` are marked `@deprecated` in favour of `DataTable#hashesBy()`; they keep working.
- db39610b: A step whose options declare `table` and/or `docString` now receives them typed, on the world as `world.table` and `world.docString`. The executor reads the feature step's table through its `tableOf(...)`, `tableOf.schema(...)` or `defineTableType(...)` declaration (transposed first when the step sets `transpose: true`), reads the doc string through `docStringOf(...)`, `docStringOf.json(...)` or `defineDocStringType(...)`, and fails the step before its handler runs when either does not fit, with a `StepDataError` (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that names the cell. Cells are parsed by the runner's parameter types, matched as a whole; `string`, `word` and the anonymous type take the text as it is. The table and doc string are removed from the world when the step ends, and a world property of the same name is restored.

  A step that declares nothing is unchanged: `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers work as before. Exports `createCellTypeResolver`, `resolveDeclaredStepData`, `attachDeclaredStepData` and `detachDeclaredStepData`.

- b21db10d: `ExecutorRuntime` gains an optional `loadFailure(title, error)`, which reports a feature that could not be loaded as a failure that focus, skip and mode do not apply to. The standalone runtime offers it.
- 9cecf3a6: Scenarios that will not run now emit events. A scenario excluded by the tag filter, excluded while tagged `@skip`, or in skip mode (its own, or its Feature, Rule or Scenario Outline's) emits `scenario.started`, `status.changed` and `scenario.completed` (plus `example.started` and `example.completed` for an outline row) with `metadata.status: "skipped"`, `durationMs: 0` and a `metadata.reason`: `"tag-filter"`, `"skip-tag"` (excluded by the filter and tagged `@skip`) or `"skip-mode"`. No step or hook events are emitted. The host runner still reports these tests as skipped. `feature.started` and `feature.completed` now fire even when every scenario of the feature is skipped. Skipped scenarios are reported by the scenario that runs nearest to them, inside its test, in the order the host runs the tests, once each even when Playwright spreads a feature over workers. A feature where nothing runs is reported while the feature file is collected, because no host runner runs the hooks of a fully skipped suite. `ExecutorRuntime` gains three optional members: `focusRequiresRunnableTest`, which is `true` for a host (Jest) where a `.only` suite of skipped tests focuses nothing, and otherwise lets the executor treat a focused suite whose scenarios are all excluded as focus that makes the host skip the rest, `reportsSkippedFeatures()`, so a host that collects files in several processes reports such a feature once, and `onCollected(callback)`, so a runtime that registers every feature before running any (the standalone runtime) can wait for the events of features where nothing runs, which it reports one feature at a time in registration order, and can report a feature that another feature's `.only` skips entirely. `onCollected` takes an optional second argument naming the feature (`CollectionSource`), so a runtime can say which feature a failed callback belonged to. A skipped scenario counts as reported only once every listener has handled it, so a strict listener that throws while it is reported fails the reporting test again on every retry. Focus (`.only`) is taken into account when choosing which scenario reports a skipped one. A strict listener that throws while a feature where nothing runs is reported produces a warning with the code `AUTOMETA_SKIPPED_EVENTS_FAILED`, since no test can fail.
- 18421bca: Run each step handler in a step scope. `runInStepScope`, `tryGetStepScope` and the `StepScope` type are exported: code running inside a step can register an end-of-step finalizer that decides the step's outcome, which is how `ensure.soft` failures fail the step with one aggregated error listing all of them. Steps that register nothing behave exactly as before.
- dfe3519a: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 92575f13: Publish `attach` and `tryGetAttachmentContext` on `globalThis` (`__AUTOMETA_EXECUTOR_ATTACH_API__`), next to the attachment context storage that was already there. A package that must not depend on the executor, such as the HTTP ledger in `@autometa/http`, uses it to attach a record to the running step. No change to the executor's exports.
- 53fa9cae: `attach()` records nothing once its step or hook has ended, even from a handler that kept running after a timeout. A failing hook's `durationMs` is measured when the handler settles, before `onError` listeners run. New export: `createAttachmentScope`.

  A failing step's `durationMs` is likewise measured before `onError` listeners run.

- 98d48189: A step whose parameter transforms include an async one that rejects, followed by one that throws, now fails with the thrown error and nothing else. Before, the async transform's rejection went unhandled and Node 22 ended the whole run.
- 018f686e: `feature.started` and `feature.completed` events (and everything else carrying the feature ref) now include the feature file `uri`.
- b745c6a6: A step that times out now runs its step-end finalizers before it fails. Previously the handler was simply abandoned, so an awaited `ensure.eventually` kept polling to its own budget after the step had already failed, and soft failures and un-awaited assertion checks from that step were never reported. The step still fails with the timeout error as the primary error; an error from the finalizers is attached as its `cause`.
- f545199e: Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.
- Updated dependencies [8c26bb0f]
- Updated dependencies [ba4f51f1]
- Updated dependencies [35770547]
- Updated dependencies [7fbd4188]
- Updated dependencies [72786509]
- Updated dependencies [f89d6e70]
- Updated dependencies [6c0c368a]
- Updated dependencies [018f686e]
- Updated dependencies [448016fa]
- Updated dependencies [dfe3519a]
- Updated dependencies [b2f8347f]
- Updated dependencies [77b6b516]
- Updated dependencies [5b1e84a0]
- Updated dependencies [018f686e]
- Updated dependencies [2c356adf]
- Updated dependencies [5462ca51]
- Updated dependencies [39a36a48]
- Updated dependencies [88baf72c]
- Updated dependencies [1b816978]
- Updated dependencies [cb678d44]
- Updated dependencies [606deadc]
- Updated dependencies [4402c7a3]
- Updated dependencies [4c2efd59]
- Updated dependencies [0d23fe30]
- Updated dependencies [465813ec]
- Updated dependencies [89b30e4d]
- Updated dependencies [330a1c92]
- Updated dependencies [4bfdbb6b]
- Updated dependencies [fef7596a]
- Updated dependencies [c6c4ec13]
- Updated dependencies [da5065e5]
- Updated dependencies [d4e9ca1b]
- Updated dependencies [a04ea04e]
- Updated dependencies [5fac7685]
- Updated dependencies [43a46b6b]
- Updated dependencies [2d2a5b90]
- Updated dependencies [fbba4338]
- Updated dependencies [4335b204]
- Updated dependencies [70a150f8]
- Updated dependencies [a00c10cb]
- Updated dependencies [7d5f126a]
- Updated dependencies [01885b12]
- Updated dependencies [99bced0c]
- Updated dependencies [383ee2eb]
- Updated dependencies [3748eaa4]
- Updated dependencies [3a2d744f]
- Updated dependencies [7b7a1986]
- Updated dependencies [7b7a1986]
- Updated dependencies [ae247cbe]
- Updated dependencies [ac376fad]
- Updated dependencies [1a59ea2e]
- Updated dependencies [f545199e]
- Updated dependencies [0066796c]
- Updated dependencies [7a3849cc]
- Updated dependencies [09aae0fa]
  - @autometa/config@1.0.0-rc.5
  - @autometa/errors@1.0.0-rc.3
  - @autometa/events@1.0.0-rc.5
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/project@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.5

## 1.0.0-rc.5

### Minor Changes

- 3e86a3ca: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 9bdf2b6b: ### @autometa/events

  - Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
  - Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

  ### @autometa/executor

  - `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
  - Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
  - `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
  - Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`

### Patch Changes

- c49c8c8c: After hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`) now all run even when an earlier After hook throws. Errors are aggregated and rethrown after every hook has run; Before hooks remain fail-fast. Scope worlds are also disposed when a feature, rule or outline teardown hook fails.
- 2b75f8c5: Hooks with the same `order` at the same scope depth now run in the order they appear in the plan (registration order, with a group environment's inherited parent hooks first) instead of being sorted by their id strings. Ids are `hook-<n>` strings, so string comparison ran `hook-10` before `hook-9`, and an inherited root hook could run after a group hook depending on registration timing.
- 602da8b4: Enforce `timeout` on individual hooks and steps. A hook or step that does not settle in time now fails with an `ExecutionTimeoutError` that names it (previously these options were stored but ignored and only feature, rule and scenario timeouts applied).
- f46b07b9: Hook `tags` now filter: a hook registered with `options.tags` only runs when the effective tags of the scenario (or of the feature, rule or outline scope for scope-level hooks) match. Each entry is a Cucumber tag expression and entries are combined with OR. Hooks without tags are unaffected. Hook registrations also gain a `.tags(...)` modifier.
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [f46b07b9]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [9bdf2b6b]
  - @autometa/test-builder@1.0.0-rc.4
  - @autometa/config@1.0.0-rc.4
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/events@1.0.0-rc.4

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [e5c286b0]
- Updated dependencies [7358725f]
  - @autometa/config@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.3

## 1.0.0-rc.3

### Patch Changes

- Updated dependencies [76a45c2b]
- Updated dependencies [543dfc69]
  - @autometa/events@1.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- 1bd3dbe5: feat: add explicit table keys mapping and class/instance table option providers

### Patch Changes

- 194871e0: Introduce the unified umbrella package `@autometa/core` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/core` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/core` for a simpler DX.

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/errors@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/events@1.0.0-rc.2
  - @autometa/test-builder@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/errors@1.0.0-rc.1
  - @autometa/events@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/scopes@1.0.0-rc.1
  - @autometa/test-builder@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- 39896e93: Autometa v1 rewrite: start the `-rc` prerelease line for the new major version series (HTTP is a breaking change from v1 and becomes v2).

  This release candidate includes:

  **Breaking Changes:**

  - Complete v1 rewrite with new architecture and API
  - HTTP package breaking changes (now v2)

  **Fixes:**

  - `dto-builder`: Omit undefined validator in extend config
  - `dto-builder`: Factory extend with defaults and methods support
  - `test-builder`: Avoid non-null assertions in edit distance calculation
  - `assertions`: Move HTTP matcher placeholder out of test files
  - `runner`: Make JSON.stringify(world) safe
  - `http`: Avoid double query serialization in axios transport

  **Improvements:**

  - `testrail-cucumber`: Harden Gherkin parsing and attach rule metadata
  - `cli`: Improve test stability (ANSI color handling, control regex)
  - `bind-decorator`: Add error case test coverage to meet 90% threshold
  - Build stability: Isolated tsbuildinfo for type builds
  - CI workflows: Fixed shell quoting in version detection across all workflows
  - Examples: Align tsconfigs and use this-bound step functions

  **Documentation:**

  - Expanded lifecycle and runtime architecture docs
  - New discovery and from-scratch getting started guides
  - Updated configuration and HTTP client reference

### Patch Changes

- Updated dependencies [39896e93]
  - @autometa/config@1.0.0-rc.0
  - @autometa/errors@1.0.0-rc.0
  - @autometa/events@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0
  - @autometa/test-builder@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. This package replaces the legacy executor internals and starts fresh at v1.0.0-rc.0.
