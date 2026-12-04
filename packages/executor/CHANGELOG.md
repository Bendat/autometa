# @autometa/executor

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
