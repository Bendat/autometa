# @autometa/vitest-plugins

## 1.0.2

### Patch Changes

- b4167bb62: Paths and feature text written into generated modules now have `<`, U+2028 and U+2029 escaped. The values they hold
  are unchanged.
- Updated dependencies [a927bf181]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [e84a8f2b9]
  - @autometa/project@1.1.0
  - @autometa/vitest-executor@1.0.2
  - @autometa/runner@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [6b275fbba]
  - @autometa/project@1.0.1
  - @autometa/vitest-executor@1.0.1
  - @autometa/runner@1.0.1

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the legacy transform and the builder from the Vitest plugin (D-67). `autometa({ legacy })` and `AUTOMETA_VITEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `autometa()` takes no options, and `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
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
- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

- 8584f0baf: Standard (TC39) decorators and `accessor` fields in step files now compile under Vitest. Vite compiles a project's TypeScript with `target: "esnext"` unless told otherwise, and esbuild leaves decorators as they are for that target, so a decorated step file failed to parse. The `autometa()` plugin now sets `esbuild.target` to `es2022` when the project's Vite config sets none, which makes esbuild lower them (Vite 5.3 or later, which brings esbuild 0.21). A target the project sets, or `esbuild: false`, is left alone.

  The supported range widens to Vitest `^4.0.0` and Vite `^7.0.0` (`@autometa/vitest-plugins`: `vite@^5.0.0 || ^6.0.0 || ^7.0.0`, `vitest@^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0`; `@autometa/vitest-executor`: the same `vitest` range). Verified with Vitest 3.2 (Vite 6) and Vitest 4.1 (Vite 7). Vitest 5 (Vite 8) is not admitted: Vite 8 compiles TypeScript with Oxc, which does not lower standard decorators.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

- f32957a8e: The Vitest plugin now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, through Vite's own loaders. Behaviour is unchanged for existing projects (checked against the previous transform over the conformance kit, with and without a manifest). A feature's uri is now relative to the project root rather than the Vite root. Adds the `@autometa/vitest-plugins` runtime module the generated code imports.
- 9ac281989: The Vitest plugin now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) before a feature's step files, as the standalone runtime does.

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

- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- e5c286b09: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- fa33083cc: Fix `@scope(<group>)` so it does not downgrade module-inferred feature scope when the feature file lives under a configured module directory.
- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 202ccae63: Test helpers are no longer published.
- 094fddcae: Widen the supported Vitest range to `^1.0.0 || ^2.0.0 || ^3.0.0` (and Vite to `^5.0.0 || ^6.0.0` for the plugin), and declare the `vitest` peer on `@autometa/vitest-executor`. Verified against Vitest 1.4, 2.1 and 3.2 (Vite 5 and 6).
- 14ec331b9: Fix a config that sits above the Vite root, which discovery has found since PR 554. Module group roots now resolve against the config's folder instead of the Vite root, so group and module scoping and the choice of steps environment match the CLI. Step and event globs outside the Vite root are emitted relative to the feature file (`../steps/**`) instead of as `/repo/steps/**`, which Vite would have resolved against its own root and found nothing.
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
- Updated dependencies [65d17ec4a]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [fad9ab442]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [51411ed5f]
- Updated dependencies [3cfb52105]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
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
- Updated dependencies [094fddcae]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/project@1.0.0
  - @autometa/runner@1.0.0
  - @autometa/vitest-executor@1.0.0

## 1.0.0-rc.7

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 0454d5ee0: Remove the legacy transform and the builder from the Vitest plugin (D-67). `autometa({ legacy })` and `AUTOMETA_VITEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `autometa()` takes no options, and `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

### Minor Changes

- d3fedf5f0: A host package owns what the module it generates for a feature file imports. That module now imports the host (`vitest`, `@jest/globals`, `@playwright/test`) and the package's own `runtime` module by absolute path, and nothing else. The `runtime` module re-exports `execute` from the host's executor and `coordinateRunnerFeature` from `@autometa/runner`, so `@autometa/vitest-executor`, `@autometa/jest-executor` and `@autometa/runner` move from `peerDependencies` to `dependencies` of the Vitest plugin and the Jest transformer (the Playwright loader already had them), and the Playwright loader no longer looks the executor and the runner up from the project. A project lists `@autometa/autometa`, one host package and the host, and no longer needs to list `@autometa/runner` or an executor: pnpm's strict layout and Yarn Plug'n'Play hide a package the project does not list, so a project that did not list them failed with `Cannot find package '@autometa/runner'`. A project that still lists them keeps working. The installation page says what to list.
- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

- 8584f0baf: Standard (TC39) decorators and `accessor` fields in step files now compile under Vitest. Vite compiles a project's TypeScript with `target: "esnext"` unless told otherwise, and esbuild leaves decorators as they are for that target, so a decorated step file failed to parse. The `autometa()` plugin now sets `esbuild.target` to `es2022` when the project's Vite config sets none, which makes esbuild lower them (Vite 5.3 or later, which brings esbuild 0.21). A target the project sets, or `esbuild: false`, is left alone.

  The supported range widens to Vitest `^4.0.0` and Vite `^7.0.0` (`@autometa/vitest-plugins`: `vite@^5.0.0 || ^6.0.0 || ^7.0.0`, `vitest@^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0`; `@autometa/vitest-executor`: the same `vitest` range). Verified with Vitest 3.2 (Vite 6) and Vitest 4.1 (Vite 7). Vitest 5 (Vite 8) is not admitted: Vite 8 compiles TypeScript with Oxc, which does not lower standard decorators.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

- f32957a8e: The Vitest plugin now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, through Vite's own loaders. Behaviour is unchanged for existing projects (checked against the previous transform over the conformance kit, with and without a manifest). A feature's uri is now relative to the project root rather than the Vite root. Adds the `@autometa/vitest-plugins` runtime module the generated code imports.
- 9ac281989: The Vitest plugin now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) before a feature's step files, as the standalone runtime does.

### Patch Changes

- 969e1b997: The Vitest plugin and the Jest transformer no longer declare `@autometa/gherkin` as a peer dependency: the code they load never imports it, so a project that only needs the runner no longer has to install it, or the `@cucumber/*` packages it brings in, just to load features. The Vitest and Jest install steps now list `@autometa/runner`, which the generated feature modules import from the project.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 202ccae63: Test helpers are no longer published.
- 14ec331b9: Fix a config that sits above the Vite root, which discovery has found since PR 554. Module group roots now resolve against the config's folder instead of the Vite root, so group and module scoping and the choice of steps environment match the CLI. Step and event globs outside the Vite root are emitted relative to the feature file (`../steps/**`) instead of as `/repo/steps/**`, which Vite would have resolved against its own root and found nothing.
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
- Updated dependencies [65d17ec4a]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [fad9ab442]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [51411ed5f]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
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
