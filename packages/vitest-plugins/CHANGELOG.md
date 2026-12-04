# @autometa/vitest-plugins

## 1.0.0-rc.6

### Patch Changes

- 3e86a3ca: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 094fddca: Widen the supported Vitest range to `^1.0.0 || ^2.0.0 || ^3.0.0` (and Vite to `^5.0.0 || ^6.0.0` for the plugin), and declare the `vitest` peer on `@autometa/vitest-executor`. Verified against Vitest 1.4, 2.1 and 3.2 (Vite 5 and 6).
- Updated dependencies [3e86a3ca]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [1548c0c6]
- Updated dependencies [1548c0c6]
- Updated dependencies [094fddca]
  - @autometa/config@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.6
  - @autometa/vitest-executor@1.0.0-rc.5

## 1.0.0-rc.5

### Patch Changes

- fa33083c: Fix `@scope(<group>)` so it does not downgrade module-inferred feature scope when the feature file lives under a configured module directory.
  - @autometa/runner@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- e5c286b0: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- Updated dependencies [e5c286b0]
  - @autometa/config@1.0.0-rc.3
  - @autometa/vitest-executor@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/runner@1.0.0-rc.3
- @autometa/vitest-executor@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [680641ec]
- Updated dependencies [14eebacf]
- Updated dependencies [1bd3dbe5]
  - @autometa/runner@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/vitest-executor@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/runner@1.0.0-rc.1
  - @autometa/vitest-executor@1.0.0-rc.1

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
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.0
  - @autometa/vitest-executor@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. The plugin suite launches for the first time in v1.0.0-rc.0.
