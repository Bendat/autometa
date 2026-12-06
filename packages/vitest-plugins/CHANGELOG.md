# @autometa/vitest-plugins

## 1.0.0-rc.7

### Major Changes

- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- da5065e5: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

- f32957a8: The Vitest plugin now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, through Vite's own loaders. Behaviour is unchanged for existing projects (checked against the previous transform over the conformance kit, with and without a manifest). The previous transform is kept for one minor release: pass `autometa({ legacy: true })` or set `AUTOMETA_VITEST_LEGACY=1`. A feature's uri is now relative to the project root rather than the Vite root. Adds the `@autometa/vitest-plugins` runtime module the generated code imports.
- 9ac28198: The Vitest plugin now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) before a feature's step files, as the standalone runtime does. Set `legacy: true` for one release to keep the old transform.

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0066796c: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 14ec331b: Fix a config that sits above the Vite root, which discovery has found since PR 554. Module group roots now resolve against the config's folder instead of the Vite root, so group and module scoping and the choice of steps environment match the CLI. Step and event globs outside the Vite root are emitted relative to the feature file (`../steps/**`) instead of as `/repo/steps/**`, which Vite would have resolved against its own root and found nothing.
- b21db10d: The earlier transform's error for a feature whose group has no steps environment now starts with its code, `AM2112`, as the project model's error does. Every adapter fails that feature alone.
- Updated dependencies [8c26bb0f]
- Updated dependencies [ba4f51f1]
- Updated dependencies [35770547]
- Updated dependencies [7fbd4188]
- Updated dependencies [72786509]
- Updated dependencies [f89d6e70]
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
- Updated dependencies [98dde261]
- Updated dependencies [18421bca]
- Updated dependencies [b2c6c082]
- Updated dependencies [ac376fad]
- Updated dependencies [7a3849cc]
- Updated dependencies [09aae0fa]
  - @autometa/config@1.0.0-rc.5
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/project@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.7
  - @autometa/vitest-executor@1.0.0-rc.6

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
