# @autometa/jest-transformer

## 1.0.0-rc.9

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the legacy transformer and the builder from the Jest transformer (D-67). The `legacy` transformer option, `JestTransformerOptions.legacy` and `AUTOMETA_JEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").

### Minor Changes

- 3748eaa44: The Jest transformer now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the test's own process. A feature loads only the step files its node can see, through Jest's own `require`, and nothing about the project is written into the generated module, so a cached transform never goes stale. Behaviour changes: `roots.steps` entries are expanded as the CLI and Vitest expand them (the earlier transformer required each entry as written, skipping globs and failing on folders without an index file); `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; a feature's uri is relative to the project root rather than Jest's `rootDir`; the config is read when the feature loads rather than when it is transformed.
- 9ac281989: The Jest transformer now requires the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does.
- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

### Patch Changes

- 969e1b997: The Vitest plugin and the Jest transformer no longer declare `@autometa/gherkin` as a peer dependency: the code they load never imports it, so a project that only needs the runner no longer has to install it, or the `@cucumber/*` packages it brings in, just to load features. The Vitest and Jest install steps now list `@autometa/runner`, which the generated feature modules import from the project.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- Updated dependencies [8c26bb0f5]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [ad763bd5f]
- Updated dependencies [51411ed5f]
- Updated dependencies [f5f9ee923]
- Updated dependencies [1b8169786]
- Updated dependencies [cb678d447]
- Updated dependencies [974cb1bfa]
- Updated dependencies [606deadc7]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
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
  - @autometa/jest-executor@1.0.0-rc.8
  - @autometa/project@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.7

## 1.0.0-rc.8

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
- Updated dependencies [1548c0c6]
- Updated dependencies [1548c0c6]
  - @autometa/config@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.6
  - @autometa/jest-executor@1.0.0-rc.7

## 1.0.0-rc.7

### Patch Changes

- @autometa/runner@1.0.0-rc.5

## 1.0.0-rc.6

### Patch Changes

- Updated dependencies [e5c286b0]
  - @autometa/config@1.0.0-rc.3
  - @autometa/jest-executor@1.0.0-rc.6
  - @autometa/runner@1.0.0-rc.4

## 1.0.0-rc.5

### Patch Changes

- @autometa/jest-executor@1.0.0-rc.5
- @autometa/runner@1.0.0-rc.3

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [680641ec]
- Updated dependencies [14eebacf]
- Updated dependencies [1bd3dbe5]
  - @autometa/runner@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/jest-executor@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/jest-executor@1.0.0-rc.3
  - @autometa/runner@1.0.0-rc.1

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [d00f39be]
  - @autometa/jest-executor@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Updated dependencies [a63c4734]
  - @autometa/jest-executor@1.0.0-rc.1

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
  - @autometa/jest-executor@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.0

## 0.1.111

### Patch Changes

- @autometa/runner@0.6.4

## 0.1.110

### Patch Changes

- @autometa/runner@0.6.3

## 0.1.109

### Patch Changes

- Updated dependencies [8df323c]
  - @autometa/runner@0.6.2

## 0.1.108

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/runner@0.6.1

## 0.1.107

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/runner@0.6.0

## 0.1.106

### Patch Changes

- @autometa/runner@0.5.11

## 0.1.105

### Patch Changes

- @autometa/runner@0.5.10

## 0.1.104

### Patch Changes

- @autometa/runner@0.5.9

## 0.1.103

### Patch Changes

- @autometa/runner@0.5.8

## 0.1.102

### Patch Changes

- @autometa/runner@0.5.7

## 0.1.101

### Patch Changes

- @autometa/runner@0.5.6

## 0.1.100

### Patch Changes

- @autometa/runner@0.5.5

## 0.1.99

### Patch Changes

- @autometa/runner@0.5.4

## 0.1.98

### Patch Changes

- @autometa/runner@0.5.3

## 0.1.97

### Patch Changes

- @autometa/runner@0.5.2

## 0.1.96

### Patch Changes

- @autometa/runner@0.5.1

## 0.1.95

### Patch Changes

- Updated dependencies [884c9dd]
  - @autometa/runner@0.5.0

## 0.1.94

### Patch Changes

- @autometa/runner@0.4.22

## 0.1.93

### Patch Changes

- @autometa/runner@0.4.21

## 0.1.92

### Patch Changes

- @autometa/runner@0.4.20

## 0.1.91

### Patch Changes

- @autometa/runner@0.4.19

## 0.1.90

### Patch Changes

- @autometa/runner@0.4.18

## 0.1.89

### Patch Changes

- @autometa/runner@0.4.17

## 0.1.88

### Patch Changes

- @autometa/runner@0.4.16

## 0.1.87

### Patch Changes

- @autometa/runner@0.4.15

## 0.1.86

### Patch Changes

- @autometa/runner@0.4.14

## 0.1.85

### Patch Changes

- @autometa/runner@0.4.13

## 0.1.84

### Patch Changes

- @autometa/runner@0.4.12

## 0.1.83

### Patch Changes

- @autometa/runner@0.4.11

## 0.1.82

### Patch Changes

- @autometa/runner@0.4.10

## 0.1.81

### Patch Changes

- @autometa/runner@0.4.9

## 0.1.80

### Patch Changes

- @autometa/runner@0.4.8

## 0.1.79

### Patch Changes

- @autometa/runner@0.4.7

## 0.1.78

### Patch Changes

- @autometa/runner@0.4.6

## 0.1.77

### Patch Changes

- @autometa/runner@0.4.5

## 0.1.76

### Patch Changes

- @autometa/runner@0.4.4

## 0.1.75

### Patch Changes

- @autometa/runner@0.4.3

## 0.1.74

### Patch Changes

- @autometa/runner@0.4.2

## 0.1.73

### Patch Changes

- Updated dependencies [04c3aaf]
  - @autometa/runner@0.4.1

## 0.1.72

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/runner@0.4.0

## 0.1.71

### Patch Changes

- @autometa/runner@0.3.3

## 0.1.70

### Patch Changes

- Updated dependencies [a833a27]
  - @autometa/runner@0.3.2

## 0.1.69

### Patch Changes

- Updated dependencies [6c4bb8d]
  - @autometa/runner@0.3.1

## 0.1.68

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/runner@0.3.0

## 0.1.67

### Patch Changes

- @autometa/runner@0.2.59

## 0.1.66

### Patch Changes

- @autometa/runner@0.2.58

## 0.1.65

### Patch Changes

- @autometa/runner@0.2.57

## 0.1.64

### Patch Changes

- Updated dependencies [e58c175]
  - @autometa/runner@0.2.56

## 0.1.63

### Patch Changes

- @autometa/runner@0.2.55

## 0.1.62

### Patch Changes

- @autometa/runner@0.2.54

## 0.1.61

### Patch Changes

- @autometa/runner@0.2.53

## 0.1.60

### Patch Changes

- @autometa/runner@0.2.52

## 0.1.59

### Patch Changes

- Updated dependencies [8ec0cdc]
  - @autometa/runner@0.2.51

## 0.1.58

### Patch Changes

- @autometa/runner@0.2.50

## 0.1.57

### Patch Changes

- Updated dependencies [6fe8f64]
  - @autometa/runner@0.2.49

## 0.1.56

### Patch Changes

- @autometa/runner@0.2.48

## 0.1.55

### Patch Changes

- @autometa/runner@0.2.47

## 0.1.54

### Patch Changes

- @autometa/runner@0.2.46

## 0.1.53

### Patch Changes

- @autometa/runner@0.2.45

## 0.1.52

### Patch Changes

- @autometa/runner@0.2.44

## 0.1.51

### Patch Changes

- @autometa/runner@0.2.43

## 0.1.50

### Patch Changes

- @autometa/runner@0.2.42

## 0.1.49

### Patch Changes

- @autometa/runner@0.2.41

## 0.1.48

### Patch Changes

- @autometa/runner@0.2.40

## 0.1.47

### Patch Changes

- @autometa/runner@0.2.39

## 0.1.46

### Patch Changes

- @autometa/runner@0.2.38

## 0.1.45

### Patch Changes

- Updated dependencies [8912822]
  - @autometa/runner@0.2.37

## 0.1.44

### Patch Changes

- @autometa/runner@0.2.36

## 0.1.43

### Patch Changes

- @autometa/runner@0.2.35

## 0.1.42

### Patch Changes

- @autometa/runner@0.2.34

## 0.1.41

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/runner@0.2.33

## 0.1.40

### Patch Changes

- @autometa/runner@0.2.32

## 0.1.39

### Patch Changes

- @autometa/runner@0.2.31

## 0.1.38

### Patch Changes

- @autometa/runner@0.2.30

## 0.1.37

### Patch Changes

- @autometa/runner@0.2.29

## 0.1.36

### Patch Changes

- @autometa/runner@0.2.28

## 0.1.35

### Patch Changes

- Updated dependencies [96d25f7]
  - @autometa/runner@0.2.27

## 0.1.34

### Patch Changes

- Updated dependencies [05597f0]
  - @autometa/runner@0.2.26

## 0.1.33

### Patch Changes

- Updated dependencies [4c0999a]
  - @autometa/runner@0.2.25

## 0.1.32

### Patch Changes

- @autometa/runner@0.2.24

## 0.1.31

### Patch Changes

- @autometa/runner@0.2.23

## 0.1.30

### Patch Changes

- @autometa/runner@0.2.22

## 0.1.29

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/runner@0.2.21

## 0.1.28

### Patch Changes

- Updated dependencies [a289cabb]
  - @autometa/runner@0.2.20

## 0.1.27

### Patch Changes

- fix: exporting event types
- Updated dependencies
  - @autometa/runner@0.2.19

## 0.1.26

### Patch Changes

- Updated dependencies [3672161c]
  - @autometa/runner@0.2.18

## 0.1.25

### Patch Changes

- @autometa/runner@0.2.17

## 0.1.24

### Patch Changes

- Updated dependencies [5b44aa88]
  - @autometa/runner@0.2.16

## 0.1.23

### Patch Changes

- Updated dependencies [4af1139a]
  - @autometa/runner@0.2.15

## 0.1.22

### Patch Changes

- Updated dependencies [4bbb87e4]
  - @autometa/runner@0.2.14

## 0.1.21

### Patch Changes

- Updated dependencies [ddbdb401]
  - @autometa/runner@0.2.13

## 0.1.20

### Patch Changes

- Updated dependencies [2cbc095e]
  - @autometa/runner@0.2.12

## 0.1.19

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/runner@0.2.11

## 0.1.18

### Patch Changes

- Fix: bad dist published
- Updated dependencies
  - @autometa/runner@0.2.10

## 0.1.17

### Patch Changes

- f167963f: Fix: typo in AutometaWorld 'dfromPhrase' -> 'fromPhrase'
- Updated dependencies [f167963f]
  - @autometa/runner@0.2.9

## 0.1.16

### Patch Changes

- Updated dependencies [12bd4b1e]
- Updated dependencies [12bd4b1e]
  - @autometa/runner@0.2.8

## 0.1.15

### Patch Changes

- Updated dependencies [ff45dc43]
  - @autometa/runner@0.2.7

## 0.1.14

### Patch Changes

- Updated dependencies [29ed7239]
  - @autometa/runner@0.2.6

## 0.1.13

### Patch Changes

- Updated dependencies [4a16497d]
  - @autometa/runner@0.2.5

## 0.1.12

### Patch Changes

- Updated dependencies [90ac3d9c]
  - @autometa/runner@0.2.4

## 0.1.11

### Patch Changes

- Updated dependencies [e243e8b4]
  - @autometa/runner@0.2.3

## 0.1.10

### Patch Changes

- @autometa/runner@0.2.2

## 0.1.9

### Patch Changes

- 44307a8f: Fixed incorrect build published
- Updated dependencies [44307a8f]
  - @autometa/runner@0.2.1

## 0.1.8

### Patch Changes

- Updated dependencies [1d5f5ae3]
  - @autometa/runner@0.2.0

## 0.1.7

### Patch Changes

- Updated dependencies [020527bd]
  - @autometa/runner@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [c7e2e26d]
  - @autometa/runner@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [e8f02f3a]
- Updated dependencies [e8f02f3a]
  - @autometa/runner@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [fa4401e]
  - @autometa/runner@0.1.4

## 0.1.3

### Patch Changes

- @autometa/runner@0.1.3

## 0.1.2

### Patch Changes

- @autometa/runner@0.1.2

## 0.1.1

### Patch Changes

- 531b421: Fix for runner not publishing to NPM
- Updated dependencies [531b421]
  - @autometa/runner@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/runner@0.1.0
