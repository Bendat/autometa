# @autometa/jest-transformer

## 1.0.2

### Patch Changes

- 0fa1bc2d5: Paths and feature text written into generated code now have `<`, U+2028 and U+2029 escaped. The values they hold are
  unchanged.
- Updated dependencies [a927bf181]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [e84a8f2b9]
  - @autometa/project@1.1.0
  - @autometa/jest-executor@1.0.2
  - @autometa/runner@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [6b275fbba]
  - @autometa/project@1.0.1
  - @autometa/jest-executor@1.0.1
  - @autometa/runner@1.0.1

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the legacy transformer and the builder from the Jest transformer (D-67). The `legacy` transformer option, `JestTransformerOptions.legacy` and `AUTOMETA_JEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- 39896e93e: Autometa v1 rewrite: start the `-rc` prerelease line for the new major version series (HTTP is a breaking change from v1 and becomes v2).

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

### Minor Changes

- d3fedf5f0: A host package owns what the module it generates for a feature file imports. That module now imports the host (`vitest`, `@jest/globals`, `@playwright/test`) and the package's own `runtime` module by absolute path, and nothing else. The `runtime` module re-exports `execute` from the host's executor and `coordinateRunnerFeature` from `@autometa/runner`, so `@autometa/vitest-executor`, `@autometa/jest-executor` and `@autometa/runner` move from `peerDependencies` to `dependencies` of the Vitest plugin and the Jest transformer (the Playwright loader already had them), and the Playwright loader no longer looks the executor and the runner up from the project. A project lists `@autometa/autometa`, one host package and the host, and no longer needs to list `@autometa/runner` or an executor: pnpm's strict layout and Yarn Plug'n'Play hide a package the project does not list, so a project that did not list them failed with `Cannot find package '@autometa/runner'`. A project that still lists them keeps working. The installation page says what to list.
- 3748eaa44: The Jest transformer now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the test's own process. A feature loads only the step files its node can see, through Jest's own `require`, and nothing about the project is written into the generated module, so a cached transform never goes stale. Behaviour changes: `roots.steps` entries are expanded as the CLI and Vitest expand them (the earlier transformer required each entry as written, skipping globs and failing on folders without an index file); `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; a feature's uri is relative to the project root rather than Jest's `rootDir`; the config is read when the feature loads rather than when it is transformed.
- 9ac281989: The Jest transformer now requires the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does.
- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

### Patch Changes

- 969e1b997: The Vitest plugin and the Jest transformer no longer declare `@autometa/gherkin` as a peer dependency: the code they load never imports it, so a project that only needs the runner no longer has to install it, or the `@cucumber/*` packages it brings in, just to load features. The Vitest and Jest install steps now list `@autometa/runner`, which the generated feature modules import from the project.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 3e86a3ca6: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 3e86a3ca6: feat(cli): add runtime tag filtering with `--tags` and environment overrides

  - New `autometa run -t, --tags <expression>` option.
  - `AUTOMETA_TAGS` (and `CUCUMBER_FILTER_TAGS` for parity with v0) override `test.tagFilter`.
  - Precedence: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`.
  - `@autometa/config` applies the override in `Config.resolve()` (new `tags` resolve option and `resolveTagFilterOverride` helper), so the standalone runtime and the Vitest, Jest and Playwright integrations all honour it. The CLI forwards `--tags` to spawned native runners via `AUTOMETA_TAGS`.
  - The Jest transformer now has a cache key that includes the tag override environment variables, so changing them no longer reuses stale compiled features.
  - The Playwright bridge applies the same tag override to its runtime config.

- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- 1051ae55f: The `jest` peer range is `^29.0.0 || ^30.0.0`, the majors CI installs and runs. `@autometa/jest-transformer` declared
  `>=29.0.0`, and `@autometa/jest-executor` declared no `jest` peer.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 202ccae63: Test helpers are no longer published.
- f6871287f: `test.exclude` keeps scenarios out of a run whatever selects the rest, and `test.tagFilter` is checked by the real tag-expression parser (D-181).

  Until now the first of `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `test.tagFilter` that was set won outright, so `autometa run --tags @smoke` ran a scenario tagged `@smoke @wip` even when the config said `tagFilter: "not @wip"`. `test.exclude` is a tag expression (and an `environments.<name>.test.exclude` replaces it for a profile) that is ANDed as `not (<exclude>)` with whichever selection wins, so the same scenario is skipped on Vitest, Jest, Playwright and the built-in runtime alike. With no selection it is `not (<exclude>)` alone.

  ```ts
  export default defineConfig({
    default: {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
      test: { exclude: "@wip" },
    },
    environments: { nightly: { test: { exclude: "@wip or @flaky" } } },
  });
  ```

  `autometa run` and `autometa run --dry-run` print `[autometa] Excluding @wip (test.exclude)` before anything runs, and `autometa list` names it (a line in the text, an `exclude` key in the JSON, and `tags` is the joined expression). `autometa run --no-exclude` and `autometa list --no-exclude` drop it for one run, and say so (`[autometa] Not excluding @wip: --no-exclude`). `--no-exclude` reaches every host as `AUTOMETA_NO_EXCLUDE=1`, which `Config.resolve` and `loadProject` read from their environment and which `autometa steps`, `verify` and `env check` honour too. `autometa run` also records the exclusion in the manifest it hands a host.

  `test.tagFilter` no longer has to start with `@` or `not @`: both keys are validated by `@cucumber/tag-expressions`, so `(@api or @ui) and not @wip` is accepted and `(@api or @ui` is refused when `defineConfig` runs, with the parser's message and the config path (`environments.ci.test.exclude`). A selection or an exclusion that does not parse at run time is still AM1206 (exit code 2) and names where it came from; the new source is `test.exclude in the config`.

  `@autometa/config` adds `composeTagExpression`, `tagExpressionProblem`, `resolveNoExclude`, `NO_EXCLUDE_ENV_VAR` and the `noExclude` option of `Config.resolve`; it now depends on `@cucumber/tag-expressions`. `@autometa/project`'s `loadProject` takes a `noExclude` option and, as it already did for the profile, reads `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `AUTOMETA_NO_EXCLUDE` from its `env` option instead of the process's. The conformance kit gains four projects (`behaviour/tag-exclude`, `tag-exclude-dropped`, `tag-exclude-profile`, `tag-filter-brackets`) that every host must agree on. The Jest transformer's cache key includes `AUTOMETA_NO_EXCLUDE`.

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [680641ec0]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [3e1d421eb]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [d00f39bee]
- Updated dependencies [fad9ab442]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [51411ed5f]
- Updated dependencies [3cfb52105]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [f5f9ee923]
- Updated dependencies [1051ae55f]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [974cb1bfa]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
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
- Updated dependencies [18b4eec93]
- Updated dependencies [95641e907]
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
- Updated dependencies [b728d0f03]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [99bced0c2]
- Updated dependencies [383ee2ebb]
- Updated dependencies [3748eaa44]
- Updated dependencies [3a2d744f7]
- Updated dependencies [31af565a4]
- Updated dependencies [a63c47343]
- Updated dependencies [4e4a48eac]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [523a84ffd]
- Updated dependencies [14eebacf5]
- Updated dependencies [1548c0c66]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [1548c0c66]
- Updated dependencies [b2c6c0824]
- Updated dependencies [ac376fade]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/project@1.0.0
  - @autometa/runner@1.0.0
  - @autometa/jest-executor@1.0.0

## 1.0.0-rc.9

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the legacy transformer and the builder from the Jest transformer (D-67). The `legacy` transformer option, `JestTransformerOptions.legacy` and `AUTOMETA_JEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

### Minor Changes

- d3fedf5f0: A host package owns what the module it generates for a feature file imports. That module now imports the host (`vitest`, `@jest/globals`, `@playwright/test`) and the package's own `runtime` module by absolute path, and nothing else. The `runtime` module re-exports `execute` from the host's executor and `coordinateRunnerFeature` from `@autometa/runner`, so `@autometa/vitest-executor`, `@autometa/jest-executor` and `@autometa/runner` move from `peerDependencies` to `dependencies` of the Vitest plugin and the Jest transformer (the Playwright loader already had them), and the Playwright loader no longer looks the executor and the runner up from the project. A project lists `@autometa/autometa`, one host package and the host, and no longer needs to list `@autometa/runner` or an executor: pnpm's strict layout and Yarn Plug'n'Play hide a package the project does not list, so a project that did not list them failed with `Cannot find package '@autometa/runner'`. A project that still lists them keeps working. The installation page says what to list.
- 3748eaa44: The Jest transformer now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the test's own process. A feature loads only the step files its node can see, through Jest's own `require`, and nothing about the project is written into the generated module, so a cached transform never goes stale. Behaviour changes: `roots.steps` entries are expanded as the CLI and Vitest expand them (the earlier transformer required each entry as written, skipping globs and failing on folders without an index file); `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; a feature's uri is relative to the project root rather than Jest's `rootDir`; the config is read when the feature loads rather than when it is transformed.
- 9ac281989: The Jest transformer now requires the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does.
- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

### Patch Changes

- 969e1b997: The Vitest plugin and the Jest transformer no longer declare `@autometa/gherkin` as a peer dependency: the code they load never imports it, so a project that only needs the runner no longer has to install it, or the `@cucumber/*` packages it brings in, just to load features. The Vitest and Jest install steps now list `@autometa/runner`, which the generated feature modules import from the project.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- 1051ae55f: The `jest` peer range is `^29.0.0 || ^30.0.0`, the majors CI installs and runs. `@autometa/jest-transformer` declared
  `>=29.0.0`, and `@autometa/jest-executor` declared no `jest` peer.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 202ccae63: Test helpers are no longer published.
- f6871287f: `test.exclude` keeps scenarios out of a run whatever selects the rest, and `test.tagFilter` is checked by the real tag-expression parser (D-181).

  Until now the first of `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `test.tagFilter` that was set won outright, so `autometa run --tags @smoke` ran a scenario tagged `@smoke @wip` even when the config said `tagFilter: "not @wip"`. `test.exclude` is a tag expression (and an `environments.<name>.test.exclude` replaces it for a profile) that is ANDed as `not (<exclude>)` with whichever selection wins, so the same scenario is skipped on Vitest, Jest, Playwright and the built-in runtime alike. With no selection it is `not (<exclude>)` alone.

  ```ts
  export default defineConfig({
    default: {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
      test: { exclude: "@wip" },
    },
    environments: { nightly: { test: { exclude: "@wip or @flaky" } } },
  });
  ```

  `autometa run` and `autometa run --dry-run` print `[autometa] Excluding @wip (test.exclude)` before anything runs, and `autometa list` names it (a line in the text, an `exclude` key in the JSON, and `tags` is the joined expression). `autometa run --no-exclude` and `autometa list --no-exclude` drop it for one run, and say so (`[autometa] Not excluding @wip: --no-exclude`). `--no-exclude` reaches every host as `AUTOMETA_NO_EXCLUDE=1`, which `Config.resolve` and `loadProject` read from their environment and which `autometa steps`, `verify` and `env check` honour too. `autometa run` also records the exclusion in the manifest it hands a host.

  `test.tagFilter` no longer has to start with `@` or `not @`: both keys are validated by `@cucumber/tag-expressions`, so `(@api or @ui) and not @wip` is accepted and `(@api or @ui` is refused when `defineConfig` runs, with the parser's message and the config path (`environments.ci.test.exclude`). A selection or an exclusion that does not parse at run time is still AM1206 (exit code 2) and names where it came from; the new source is `test.exclude in the config`.

  `@autometa/config` adds `composeTagExpression`, `tagExpressionProblem`, `resolveNoExclude`, `NO_EXCLUDE_ENV_VAR` and the `noExclude` option of `Config.resolve`; it now depends on `@cucumber/tag-expressions`. `@autometa/project`'s `loadProject` takes a `noExclude` option and, as it already did for the profile, reads `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS` and `AUTOMETA_NO_EXCLUDE` from its `env` option instead of the process's. The conformance kit gains four projects (`behaviour/tag-exclude`, `tag-exclude-dropped`, `tag-exclude-profile`, `tag-filter-brackets`) that every host must agree on. The Jest transformer's cache key includes `AUTOMETA_NO_EXCLUDE`.

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [3e1d421eb]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [fad9ab442]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [51411ed5f]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [f5f9ee923]
- Updated dependencies [1051ae55f]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [974cb1bfa]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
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
- Updated dependencies [18b4eec93]
- Updated dependencies [95641e907]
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
- Updated dependencies [b728d0f03]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [99bced0c2]
- Updated dependencies [383ee2ebb]
- Updated dependencies [3748eaa44]
- Updated dependencies [3a2d744f7]
- Updated dependencies [31af565a4]
- Updated dependencies [4e4a48eac]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [523a84ffd]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [b2c6c0824]
- Updated dependencies [ac376fade]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/project@1.0.0-rc.0
  - @autometa/jest-executor@1.0.0-rc.8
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
