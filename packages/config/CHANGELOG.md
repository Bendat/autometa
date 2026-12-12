# @autometa/config

## 1.0.0-rc.5

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 8b7d92250: An `env` block in a profile: `env.requirements` names sets of keys (`"KEY"`, `{ allOf }` or `{ anyOf }`) that a suite tree's `requires` can refer to, and `env.onMissing` (`"skip"` or `"fail"`) says what a scenario does when they are not met. Requirements merge by name across profiles. The unknown-key check reads either object form (`{ allOf }` or `{ anyOf }`), nested, instead of reporting `anyOf` as an unknown key.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 4402c7a3b: feat(cli): add `autometa generate openapi`

  - `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
  - `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
  - `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
  - `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
  - New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.

- da5065e59: feat(project): shared config discovery, the project root rule, and unknown-key checks

  - New package `@autometa/project` with `findConfig`, `requireConfig` and `resolveProjectRoot`. Config is found with `-c/--config`, then `AUTOMETA_CONFIG`, then an upward search of at most 50 folders (`autometa.config.<ext>`, then the shortest `autometa.<name>.config.<ext>`). A missing explicit file is `AM1001` and exits with code 2.
  - The folder holding the config is the project root. The CLI now resolves `roots`, group roots, `events` and globs from the config against it, not against the folder you run from. Patterns typed on the command line stay relative to the folder you run from. Native runners still start where you ran the command and receive absolute feature patterns when the two differ.
  - `AM1006` is a temporary warning, printed once per run, when a config path exists under the working folder but now resolves elsewhere. It names the entry and both locations, and is removed in a later minor release.
  - `autometa run -c <file>` now reaches Vitest, Jest and Playwright: the CLI sets the absolute path of the loaded config as `AUTOMETA_CONFIG` for the runner it starts.
  - Unknown config keys are reported as `AM1004`: a key close to a known one is an error with a "did you mean" hint, any other is a warning, and the new `--strict` flag makes every unknown key an error (exit code 2). `@autometa/config` adds `Config.source` (the raw `defineConfig` input) and `findUnknownConfigKeys`.
  - The CLI cache is now `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root, so bundled modules resolve the project's dependencies from a subfolder or a monorepo package.

- 52ebafc0b: `reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/core` and `@autometa/suite-tree`.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 72786509d: Trim trailing slashes from group roots and module paths without a regular expression that backtracks quadratically on a long run of slashes. No change in the result.
- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 96e00ad0a: An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
- Updated dependencies [8c26bb0f5]
- Updated dependencies [606deadc7]
- Updated dependencies [09aae0fa0]
  - @autometa/errors@1.0.0-rc.3

## 1.0.0-rc.4

### Minor Changes

- 3e86a3ca: feat(cli): add runtime tag filtering with `--tags` and environment overrides

  - New `autometa run -t, --tags <expression>` option.
  - `AUTOMETA_TAGS` (and `CUCUMBER_FILTER_TAGS` for parity with v0) override `test.tagFilter`.
  - Precedence: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`.
  - `@autometa/config` applies the override in `Config.resolve()` (new `tags` resolve option and `resolveTagFilterOverride` helper), so the standalone runtime and the Vitest, Jest and Playwright integrations all honour it. The CLI forwards `--tags` to spawned native runners via `AUTOMETA_TAGS`.
  - The Jest transformer now has a cache key that includes the tag override environment variables, so changing them no longer reuses stale compiled features.
  - The Playwright bridge applies the same tag override to its runtime config.

- 9bdf2b6b: Add the `logging.groupSteps` option (boolean) to the executor config schema and environment merging. When enabled, the executor wraps each step's console output in `console.group`.

## 1.0.0-rc.3

### Patch Changes

- e5c286b0: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
  - @autometa/errors@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/errors@1.0.0-rc.1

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
  - @autometa/errors@1.0.0-rc.0

## 0.1.27

### Patch Changes

- @autometa/app@0.4.2

## 0.1.26

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/app@0.4.1

## 0.1.25

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/app@0.4.0

## 0.1.24

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5

## 0.1.23

### Patch Changes

- @autometa/app@0.3.4

## 0.1.22

### Patch Changes

- Updated dependencies [536004e]
- Updated dependencies [bac2661]
  - @autometa/app@0.3.3

## 0.1.21

### Patch Changes

- @autometa/app@0.3.2

## 0.1.20

### Patch Changes

- Updated dependencies [6c4bb8d]
  - @autometa/app@0.3.1

## 0.1.19

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/app@0.3.0

## 0.1.18

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/app@0.2.4
  - @autometa/asserters@0.1.8

## 0.1.17

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/app@0.2.3
  - @autometa/asserters@0.1.7

## 0.1.16

### Patch Changes

- Updated dependencies [8ec0cdc]
  - @autometa/app@0.2.2

## 0.1.15

### Patch Changes

- Updated dependencies [0c070cb]
  - @autometa/asserters@0.1.6
  - @autometa/app@0.2.1

## 0.1.14

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/errors@0.2.0
  - @autometa/app@0.2.0
  - @autometa/asserters@0.1.5

## 0.1.13

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/asserters@0.1.4
  - @autometa/errors@0.1.4
  - @autometa/app@0.1.13

## 0.1.12

### Patch Changes

- Updated dependencies [4ee4e99]
  - @autometa/app@0.1.12

## 0.1.11

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/app@0.1.11

## 0.1.10

### Patch Changes

- @autometa/app@0.1.10

## 0.1.9

### Patch Changes

- Updated dependencies [ddbdb401]
  - @autometa/app@0.1.9

## 0.1.8

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/app@0.1.8
  - @autometa/asserters@0.1.3
  - @autometa/errors@0.1.3
  - @autometa/types@0.4.1

## 0.1.7

### Patch Changes

- Fix: bad dist published
- Updated dependencies
  - @autometa/app@0.1.7

## 0.1.6

### Patch Changes

- Updated dependencies [f167963f]
  - @autometa/app@0.1.6

## 0.1.5

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/app@0.1.5
  - @autometa/asserters@0.1.2

## 0.1.4

### Patch Changes

- Updated dependencies [4a16497d]
  - @autometa/app@0.1.4

## 0.1.3

### Patch Changes

- @autometa/app@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/errors@0.1.1
  - @autometa/app@0.1.2
  - @autometa/asserters@0.1.1

## 0.1.1

### Patch Changes

- @autometa/app@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/app@0.1.0
  - @autometa/asserters@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/types@0.4.0
