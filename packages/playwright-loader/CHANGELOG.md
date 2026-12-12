# @autometa/playwright-loader

## 1.0.0-rc.7

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the legacy bridge and the builder from the Playwright loader (D-67). `AUTOMETA_PLAYWRIGHT_LEGACY` and the legacy bridge generator (`generateLegacyBridgeCode`, `PLAYWRIGHT_LEGACY_ENV_VAR`, the `BridgeCodeOptions` type, with its `jiti` and `fast-glob` discovery of step files) are gone: every feature goes through the project model and the suite tree's environment, and the generated code no longer calls `CucumberRunner.setSteps`. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").

### Minor Changes

- 9ac281989: The Playwright loader now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does. Files a code root names one by one stay exempt from the `node_modules` and `*.spec.*` exclusions.
- 7d5f126a9: The Playwright loader now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, and nothing about the project is written into the generated module. Behaviour changes: `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; the resolved Autometa config (`test.tagFilter`, `test.timeout`) now reaches the executor, where the previous bridge ran with an empty config; a project with no config fails with `AM1001` instead of falling back to guessed step folders; a feature's uri is relative to the project root; step files load in the order the roots list them; `AUTOMETA_BRIDGE_DEBUG` output is removed.
- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 669adeacb: `autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
- 2d2a5b90a: Review fixes for the project manifest and the runner adapters. Manifests are written under `manifests/<project key>/<rev>.json`, where the key is a hash of the project root (`projectCacheKey`), so two checkouts that share a cache folder (an absolute `AUTOMETA_CACHE_DIR` or `AUTOMETA_HOME`) and have identical files no longer overwrite one manifest. A step file that a support, events or app root also matches stays in the steps list, so the Vitest, Jest and Playwright adapters import it. The Playwright loader keeps a dependency or test file that a root names explicitly (`roots.steps: ["node_modules/@org/steps/index.js"]`) and still skips ones a folder root finds. `clearProjectCache()` is no longer undone by a load that was still running, and a different `loaded.config` instance for the same file is a different project. `featureEntrySync` throws `AM1015` when the loader returns a promise. A validation error that an ES module config raises is recognised across the ES and CommonJS copies of `@autometa/errors`, so it keeps exit code 1 instead of becoming `AM1002`.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [65d17ec4a]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [ad763bd5f]
- Updated dependencies [51411ed5f]
- Updated dependencies [1b8169786]
- Updated dependencies [cb678d447]
- Updated dependencies [974cb1bfa]
- Updated dependencies [606deadc7]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
- Updated dependencies [9cecf3a62]
- Updated dependencies [89b30e4d5]
- Updated dependencies [330a1c929]
- Updated dependencies [4d08e7ad0]
- Updated dependencies [4bfdbb6b4]
- Updated dependencies [fef7596ac]
- Updated dependencies [c6c4ec13c]
- Updated dependencies [da5065e59]
- Updated dependencies [8b7d92250]
- Updated dependencies [94cdc144e]
- Updated dependencies [d4e9ca1b2]
- Updated dependencies [a04ea04ed]
- Updated dependencies [5fac76852]
- Updated dependencies [43a46b6b1]
- Updated dependencies [2d2a5b90a]
- Updated dependencies [fbba43388]
- Updated dependencies [4335b204b]
- Updated dependencies [70a150f8d]
- Updated dependencies [348cccd34]
- Updated dependencies [a00c10cb1]
- Updated dependencies [7d5f126a9]
- Updated dependencies [01885b12a]
- Updated dependencies [99bced0c2]
- Updated dependencies [383ee2ebb]
- Updated dependencies [3748eaa44]
- Updated dependencies [3a2d744f7]
- Updated dependencies [31af565a4]
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [52ebafc0b]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [b2c6c0824]
- Updated dependencies [ac376fade]
- Updated dependencies [7a3849cc2]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [09aae0fa0]
- Updated dependencies [e7ac67526]
  - @autometa/playwright-executor@1.0.0-rc.6
  - @autometa/project@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- 3e86a3ca: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 3e86a3ca: feat(cli): add runtime tag filtering with `--tags` and environment overrides

  - New `autometa run -t, --tags <expression>` option.
  - `AUTOMETA_TAGS` (and `CUCUMBER_FILTER_TAGS` for parity with v0) override `test.tagFilter`.
  - Precedence: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`.
  - `@autometa/config` applies the override in `Config.resolve()` (new `tags` resolve option and `resolveTagFilterOverride` helper), so the standalone runtime and the Vitest, Jest and Playwright integrations all honour it. The CLI forwards `--tags` to spawned native runners via `AUTOMETA_TAGS`.
  - The Jest transformer now has a cache key that includes the tag override environment variables, so changing them no longer reuses stale compiled features.
  - The Playwright bridge applies the same tag override to its runtime config.

- Updated dependencies [3e86a3ca]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [9a603f77]
- Updated dependencies [1548c0c6]
- Updated dependencies [1548c0c6]
  - @autometa/config@1.0.0-rc.4
  - @autometa/playwright-executor@1.0.0-rc.5
  - @autometa/runner@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- @autometa/runner@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [e5c286b0]
  - @autometa/config@1.0.0-rc.3
  - @autometa/playwright-executor@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/playwright-executor@1.0.0-rc.3
- @autometa/runner@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [680641ec]
- Updated dependencies [14eebacf]
- Updated dependencies [1bd3dbe5]
  - @autometa/runner@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/playwright-executor@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/playwright-executor@1.0.0-rc.1
  - @autometa/runner@1.0.0-rc.1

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
  - @autometa/playwright-executor@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. This loader is brand new for the Playwright integration.
