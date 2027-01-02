# @autometa/playwright-loader

## 1.0.2

### Patch Changes

- 0fa1bc2d5: Paths and feature text written into generated code now have `<`, U+2028 and U+2029 escaped. The values they hold are
  unchanged.
- Updated dependencies [4c055bf79]
- Updated dependencies [457697bf1]
- Updated dependencies [a927bf181]
- Updated dependencies [2e01bb326]
- Updated dependencies [ef52d3a64]
- Updated dependencies [4c89a1a36]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [7a6bde9db]
- Updated dependencies [32123723c]
- Updated dependencies [e84a8f2b9]
- Updated dependencies [053d97bdb]
  - @autometa/suite-tree@1.1.0
  - @autometa/project@1.1.0
  - @autometa/messages@1.2.0
  - @autometa/playwright-executor@1.0.2
  - @autometa/runner@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [fcb7a4a7b]
- Updated dependencies [6b275fbba]
  - @autometa/messages@1.1.0
  - @autometa/suite-tree@1.0.1
  - @autometa/project@1.0.1
  - @autometa/playwright-executor@1.0.1
  - @autometa/runner@1.0.1

## 1.0.0

### Major Changes

- 3e1d421eb: feat(errors)!: one printer, and the errors the CLI stops on are `DiagnosticError`s (D-115)

  Breaking, per package:

  - `@autometa/project`: `ProjectError`, `TagExpressionError`, `IntrospectionGuardError` and the loader's detector errors extend `DiagnosticError`. A message that had no code gains it (`IntrospectionGuardError`: `AM1108: ...`, the detectors' errors: `AM1101: ...`), and `TagExpressionError`'s is `AM1206: ...` where it was `AM1206 error: ...`. `ProjectError.isProjectError` answers by shape (a coded error with `diagnostics`), so it also holds for an error from another copy of the package and for the CLI's `PreflightError`. `ProjectDiagnostic` extends the shared `Diagnostic`, and `formatDiagnostic` and `DiagnosticSeverity` are re-exported from `@autometa/errors`.
  - `@autometa/config`: an environment the config does not define (AM1005) is a `DiagnosticError` with exit code 2: its message is `AM1005: Unknown environment ...` where it was `AM1005 Unknown environment ...`, and the CLI prints `AM1005 error: ...`. `unknownEnvironmentError` returns a `DiagnosticError`.
  - `@autometa/cli`: every command prints an error that stops it through one function, so the same error reads the same under `run`, `steps`, `list`, `verify`, `coverage openapi` and `generate openapi`: the line a listed finding has (`AM1206 error: text`), the cause's stack for a load error (exit code 3), and a new line, `See <the code's section in the error-code reference>`. `ChangedError` (AM1017), `FormatOptionError` (AM1012), `StepLoadError` (AM1109), `PreflightError`, and the errors for AM1016, AM1019 and AM4412 are `DiagnosticError`s whose message is `AM1017: text` where it was `AM1017 error: text` (AM4412's had no `error`, and the CLI now prints `AM4412 error: ...`). A stopped command's `--json` document carries the error's `detail` and `diagnostics`, as before.
  - `@autometa/playwright-loader`: AM1020 (a selection file that cannot be used) is a `DiagnosticError` with exit code 2, and its message is `AM1020: ...` where it was `AM1020 error: ...`. The package depends on `@autometa/errors`.

  See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries) and [Errors with a code](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#errors-with-a-code).

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- d5f63bf24: A scenario the tag filter leaves out is **not selected**, not skipped. The standalone terminal report no longer lists one: the summary line counts them (`Not selected: 312`), apart from `Total` and `Skipped`, and `--verbose` lists each one. `AutometaReporter` for Playwright does the same, and lists them with its `notSelected` option. The Messages file and listener events are unchanged.

  `autometa env check` calls a node whose `requires` is not met `pending`, the word the run uses for its scenarios, in place of `skipped`: the node status and `counts.pending` of `autometa.env-check/v1` change with it. It no longer counts the scenarios `test.skipTag` skips.

  AM1201, an unknown group in `-g`, suggests `-m` when the value names a module.

- 83dceff75: Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

  Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.

- 0454d5ee0: Remove the legacy bridge and the builder from the Playwright loader (D-67). `AUTOMETA_PLAYWRIGHT_LEGACY` and the legacy bridge generator (`generateLegacyBridgeCode`, `PLAYWRIGHT_LEGACY_ENV_VAR`, the `BridgeCodeOptions` type, with its `jiti` and `fast-glob` discovery of step files) are gone: every feature goes through the project model and the suite tree's environment, and the generated code no longer calls `CucumberRunner.setSteps`. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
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

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

### Minor Changes

- d3fedf5f0: A host package owns what the module it generates for a feature file imports. That module now imports the host (`vitest`, `@jest/globals`, `@playwright/test`) and the package's own `runtime` module by absolute path, and nothing else. The `runtime` module re-exports `execute` from the host's executor and `coordinateRunnerFeature` from `@autometa/runner`, so `@autometa/vitest-executor`, `@autometa/jest-executor` and `@autometa/runner` move from `peerDependencies` to `dependencies` of the Vitest plugin and the Jest transformer (the Playwright loader already had them), and the Playwright loader no longer looks the executor and the runner up from the project. A project lists `@autometa/autometa`, one host package and the host, and no longer needs to list `@autometa/runner` or an executor: pnpm's strict layout and Yarn Plug'n'Play hide a package the project does not list, so a project that did not list them failed with `Cannot find package '@autometa/runner'`. A project that still lists them keeps working. The installation page says what to list.
- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

- 9ac281989: The Playwright loader now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does. Files a code root names one by one stay exempt from the `node_modules` and `*.spec.*` exclusions.
- 7d5f126a9: The Playwright loader now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, and nothing about the project is written into the generated module. Behaviour changes: `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; the resolved Autometa config (`test.tagFilter`, `test.timeout`) now reaches the executor, where the previous bridge ran with an empty config; a project with no config fails with `AM1001` instead of falling back to guessed step folders; a feature's uri is relative to the project root; step files load in the order the roots list them; `AUTOMETA_BRIDGE_DEBUG` output is removed.
- ed478bfe5: Add Autometa's reporter for Playwright, `@autometa/playwright-loader/reporter`. List it in `playwright.config.ts` (`reporter: [["@autometa/playwright-loader/reporter"], ["html"]]`) and a run prints what `autometa run --standalone` prints, through the same renderer: a scenario that passed is one line, and one that did not pass lists its steps with the error under the step that failed, its code frame, and the console lines the step wrote. A scenario's block is written when its test ends, so with several workers blocks never interleave line by line. The reporter reads the scenario view the Playwright runtime attaches to each test (`_autometa-scenario`), puts Playwright's captured stdout and stderr under the step that was open, and draws a test with no view (a plain `*.spec.ts` test, a scenario that timed out) from Playwright's step tree in the same layout. Playwright's own facts win where it knows more: `timedOut`, `interrupted` and flaky outcomes, a `test.fail()` that passed (a failure that says it was expected to fail), while a no-verdict status (`inconclusive`, `judge-error`, `budget-exceeded`) is kept, each retry (the earlier ones as one dim line), and the project name when a run has more than one. Autometa's own unnamed hooks are not listed; a hook the user wrote is, and a hook that failed always is. It prints to the terminal, so it replaces `list`, `line` and `dot`, and it runs beside `html`, `junit`, `json`, `blob` and trace recording. Options: `logs`, `stack`, `color`, `root`.

  `@autometa/messages` is now a dependency of the package (it was a dev dependency).

- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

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
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 2c0b5cc79: The features a Playwright spec file imports are now declared, listed and run in the order the file imports them. Each feature's load used to start on its own, so a feature whose step files loaded quickly could be declared before an earlier import. The loader now loads them one after another.
- 669adeacb: `autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
- 2d2a5b90a: Review fixes for the project manifest and the runner adapters. Manifests are written under `manifests/<project key>/<rev>.json`, where the key is a hash of the project root (`projectCacheKey`), so two checkouts that share a cache folder (an absolute `AUTOMETA_CACHE_DIR` or `AUTOMETA_HOME`) and have identical files no longer overwrite one manifest. A step file that a support, events or app root also matches stays in the steps list, so the Vitest, Jest and Playwright adapters import it. The Playwright loader keeps a dependency or test file that a root names explicitly (`roots.steps: ["node_modules/@org/steps/index.js"]`) and still skips ones a folder root finds. `clearProjectCache()` is no longer undone by a load that was still running, and a different `loaded.config` instance for the same file is a different project. `featureEntrySync` throws `AM1015` when the loader returns a promise. A validation error that an ES module config raises is recognised across the ES and CommonJS copies of `@autometa/errors`, so it keeps exit code 1 instead of becoming `AM1002`.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 68db3062d: Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
- 202ccae63: Test helpers are no longer published.
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [d0dda18f2]
- Updated dependencies [9f818f0b9]
- Updated dependencies [201ccf8f0]
- Updated dependencies [0d5190b80]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [680641ec0]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [3f1edff89]
- Updated dependencies [8782b3eba]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [635f00897]
- Updated dependencies [feb820939]
- Updated dependencies [65d17ec4a]
- Updated dependencies [dfe3519a1]
- Updated dependencies [d118451fe]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [834e85810]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [fad9ab442]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [a8c9ffff6]
- Updated dependencies [51411ed5f]
- Updated dependencies [79111df2d]
- Updated dependencies [fc546dd78]
- Updated dependencies [3cfb52105]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [05e97b012]
- Updated dependencies [194871e06]
- Updated dependencies [c474033c3]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [974cb1bfa]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [e4553c6e4]
- Updated dependencies [317559142]
- Updated dependencies [e33352c35]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [d5f63bf24]
- Updated dependencies [a717edd15]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
- Updated dependencies [e7f1bd9ec]
- Updated dependencies [9a603f77c]
- Updated dependencies [9cecf3a62]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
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
- Updated dependencies [a17067b94]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [ee88fce32]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [14eebacf5]
- Updated dependencies [1548c0c66]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [1548c0c66]
- Updated dependencies [b2c6c0824]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ac376fade]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [72c70b867]
- Updated dependencies [f6a6af76b]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [b4c11870f]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [8344526ba]
- Updated dependencies [933181947]
- Updated dependencies [46ffc2386]
- Updated dependencies [78db7cef9]
- Updated dependencies [8b7d92250]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [2e3f517a5]
- Updated dependencies [f4d60ecee]
- Updated dependencies [d7cdcd93c]
- Updated dependencies [bf773cb59]
- Updated dependencies [aac3390bd]
- Updated dependencies [a8db0974c]
- Updated dependencies [96ff6832a]
- Updated dependencies [84d25521a]
- Updated dependencies [3e5950326]
- Updated dependencies [31af565a4]
- Updated dependencies [a0a842a63]
- Updated dependencies [62eb419f0]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [9e97ffafa]
- Updated dependencies [8044e6ac5]
- Updated dependencies [7fbf2772e]
- Updated dependencies [424bd108a]
- Updated dependencies [b124a885e]
- Updated dependencies [2397a8d26]
- Updated dependencies [8c3da4753]
- Updated dependencies [0c6549453]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [de7f60efe]
- Updated dependencies [373439e50]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/messages@1.0.0
  - @autometa/project@1.0.0
  - @autometa/suite-tree@1.0.0
  - @autometa/runner@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/playwright-executor@1.0.0

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [201ccf8f0]
- Updated dependencies [373439e50]
  - @autometa/messages@1.0.0-rc.1
  - @autometa/suite-tree@1.0.0-rc.2
  - @autometa/playwright-executor@1.0.0-rc.7

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [de7f60efe]
  - @autometa/suite-tree@1.0.0-rc.1

## 1.0.0-rc.7

### Major Changes

- 3e1d421eb: feat(errors)!: one printer, and the errors the CLI stops on are `DiagnosticError`s (D-115)

  Breaking, per package:

  - `@autometa/project`: `ProjectError`, `TagExpressionError`, `IntrospectionGuardError` and the loader's detector errors extend `DiagnosticError`. A message that had no code gains it (`IntrospectionGuardError`: `AM1108: ...`, the detectors' errors: `AM1101: ...`), and `TagExpressionError`'s is `AM1206: ...` where it was `AM1206 error: ...`. `ProjectError.isProjectError` answers by shape (a coded error with `diagnostics`), so it also holds for an error from another copy of the package and for the CLI's `PreflightError`. `ProjectDiagnostic` extends the shared `Diagnostic`, and `formatDiagnostic` and `DiagnosticSeverity` are re-exported from `@autometa/errors`.
  - `@autometa/config`: an environment the config does not define (AM1005) is a `DiagnosticError` with exit code 2: its message is `AM1005: Unknown environment ...` where it was `AM1005 Unknown environment ...`, and the CLI prints `AM1005 error: ...`. `unknownEnvironmentError` returns a `DiagnosticError`.
  - `@autometa/cli`: every command prints an error that stops it through one function, so the same error reads the same under `run`, `steps`, `list`, `verify`, `coverage openapi` and `generate openapi`: the line a listed finding has (`AM1206 error: text`), the cause's stack for a load error (exit code 3), and a new line, `See <the code's section in the error-code reference>`. `ChangedError` (AM1017), `FormatOptionError` (AM1012), `StepLoadError` (AM1109), `PreflightError`, and the errors for AM1016, AM1019 and AM4412 are `DiagnosticError`s whose message is `AM1017: text` where it was `AM1017 error: text` (AM4412's had no `error`, and the CLI now prints `AM4412 error: ...`). A stopped command's `--json` document carries the error's `detail` and `diagnostics`, as before.
  - `@autometa/playwright-loader`: AM1020 (a selection file that cannot be used) is a `DiagnosticError` with exit code 2, and its message is `AM1020: ...` where it was `AM1020 error: ...`. The package depends on `@autometa/errors`.

  See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries) and [Errors with a code](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#errors-with-a-code).

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- d5f63bf24: A scenario the tag filter leaves out is **not selected**, not skipped. The standalone terminal report no longer lists one: the summary line counts them (`Not selected: 312`), apart from `Total` and `Skipped`, and `--verbose` lists each one. `AutometaReporter` for Playwright does the same, and lists them with its `notSelected` option. The Messages file and listener events are unchanged.

  `autometa env check` calls a node whose `requires` is not met `pending`, the word the run uses for its scenarios, in place of `skipped`: the node status and `counts.pending` of `autometa.env-check/v1` change with it. It no longer counts the scenarios `test.skipTag` skips.

  AM1201, an unknown group in `-g`, suggests `-m` when the value names a module.

- 83dceff75: Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

  Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.

- 0454d5ee0: Remove the legacy bridge and the builder from the Playwright loader (D-67). `AUTOMETA_PLAYWRIGHT_LEGACY` and the legacy bridge generator (`generateLegacyBridgeCode`, `PLAYWRIGHT_LEGACY_ENV_VAR`, the `BridgeCodeOptions` type, with its `jiti` and `fast-glob` discovery of step files) are gone: every feature goes through the project model and the suite tree's environment, and the generated code no longer calls `CucumberRunner.setSteps`. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

### Minor Changes

- d3fedf5f0: A host package owns what the module it generates for a feature file imports. That module now imports the host (`vitest`, `@jest/globals`, `@playwright/test`) and the package's own `runtime` module by absolute path, and nothing else. The `runtime` module re-exports `execute` from the host's executor and `coordinateRunnerFeature` from `@autometa/runner`, so `@autometa/vitest-executor`, `@autometa/jest-executor` and `@autometa/runner` move from `peerDependencies` to `dependencies` of the Vitest plugin and the Jest transformer (the Playwright loader already had them), and the Playwright loader no longer looks the executor and the runner up from the project. A project lists `@autometa/autometa`, one host package and the host, and no longer needs to list `@autometa/runner` or an executor: pnpm's strict layout and Yarn Plug'n'Play hide a package the project does not list, so a project that did not list them failed with `Cannot find package '@autometa/runner'`. A project that still lists them keeps working. The installation page says what to list.
- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

- 9ac281989: The Playwright loader now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does. Files a code root names one by one stay exempt from the `node_modules` and `*.spec.*` exclusions.
- 7d5f126a9: The Playwright loader now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, and nothing about the project is written into the generated module. Behaviour changes: `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; the resolved Autometa config (`test.tagFilter`, `test.timeout`) now reaches the executor, where the previous bridge ran with an empty config; a project with no config fails with `AM1001` instead of falling back to guessed step folders; a feature's uri is relative to the project root; step files load in the order the roots list them; `AUTOMETA_BRIDGE_DEBUG` output is removed.
- ed478bfe5: Add Autometa's reporter for Playwright, `@autometa/playwright-loader/reporter`. List it in `playwright.config.ts` (`reporter: [["@autometa/playwright-loader/reporter"], ["html"]]`) and a run prints what `autometa run --standalone` prints, through the same renderer: a scenario that passed is one line, and one that did not pass lists its steps with the error under the step that failed, its code frame, and the console lines the step wrote. A scenario's block is written when its test ends, so with several workers blocks never interleave line by line. The reporter reads the scenario view the Playwright runtime attaches to each test (`_autometa-scenario`), puts Playwright's captured stdout and stderr under the step that was open, and draws a test with no view (a plain `*.spec.ts` test, a scenario that timed out) from Playwright's step tree in the same layout. Playwright's own facts win where it knows more: `timedOut`, `interrupted` and flaky outcomes, a `test.fail()` that passed (a failure that says it was expected to fail), while a no-verdict status (`inconclusive`, `judge-error`, `budget-exceeded`) is kept, each retry (the earlier ones as one dim line), and the project name when a run has more than one. Autometa's own unnamed hooks are not listed; a hook the user wrote is, and a hook that failed always is. It prints to the terminal, so it replaces `list`, `line` and `dot`, and it runs beside `html`, `junit`, `json`, `blob` and trace recording. Options: `logs`, `stack`, `color`, `root`.

  `@autometa/messages` is now a dependency of the package (it was a dev dependency).

- da5065e59: feat: share config discovery with the CLI through `@autometa/project`

  - The Vitest plugin, Jest transformer and Playwright loader find the config like the CLI does: `AUTOMETA_CONFIG`, then an upward search from the runner's root for `autometa.config.<ext>` or `autometa.<name>.config.<ext>`. Before, each looked only in its own root folder and tried a different extension order.
  - `autometa run -c <file>` now applies to these runners, because the CLI passes the file as `AUTOMETA_CONFIG`. You can also set `AUTOMETA_CONFIG` yourself.
  - A file named by `AUTOMETA_CONFIG` that does not exist fails with `AM1001`. The Playwright loader still falls back to default step roots when it finds no config at all.
  - The Jest transformer's cache key includes `AUTOMETA_CONFIG`, and its in-process config cache is keyed by root folder, `configPath` option and `AUTOMETA_CONFIG`.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 2c0b5cc79: The features a Playwright spec file imports are now declared, listed and run in the order the file imports them. Each feature's load used to start on its own, so a feature whose step files loaded quickly could be declared before an earlier import. The loader now loads them one after another.
- 669adeacb: `autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
- 2d2a5b90a: Review fixes for the project manifest and the runner adapters. Manifests are written under `manifests/<project key>/<rev>.json`, where the key is a hash of the project root (`projectCacheKey`), so two checkouts that share a cache folder (an absolute `AUTOMETA_CACHE_DIR` or `AUTOMETA_HOME`) and have identical files no longer overwrite one manifest. A step file that a support, events or app root also matches stays in the steps list, so the Vitest, Jest and Playwright adapters import it. The Playwright loader keeps a dependency or test file that a root names explicitly (`roots.steps: ["node_modules/@org/steps/index.js"]`) and still skips ones a folder root finds. `clearProjectCache()` is no longer undone by a load that was still running, and a different `loaded.config` instance for the same file is a different project. `featureEntrySync` throws `AM1015` when the loader returns a promise. A validation error that an ES module config raises is recognised across the ES and CommonJS copies of `@autometa/errors`, so it keeps exit code 1 instead of becoming `AM1002`.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 68db3062d: Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
- 202ccae63: Test helpers are no longer published.
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [d0dda18f2]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [8782b3eba]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [635f00897]
- Updated dependencies [feb820939]
- Updated dependencies [65d17ec4a]
- Updated dependencies [dfe3519a1]
- Updated dependencies [d118451fe]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [834e85810]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [fad9ab442]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [a8c9ffff6]
- Updated dependencies [51411ed5f]
- Updated dependencies [fc546dd78]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [05e97b012]
- Updated dependencies [c474033c3]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [974cb1bfa]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [e4553c6e4]
- Updated dependencies [317559142]
- Updated dependencies [e33352c35]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [d5f63bf24]
- Updated dependencies [a717edd15]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
- Updated dependencies [e7f1bd9ec]
- Updated dependencies [9cecf3a62]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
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
- Updated dependencies [a17067b94]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [b2c6c0824]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ac376fade]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [72c70b867]
- Updated dependencies [f6a6af76b]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [b4c11870f]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [8344526ba]
- Updated dependencies [933181947]
- Updated dependencies [46ffc2386]
- Updated dependencies [78db7cef9]
- Updated dependencies [8b7d92250]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [2e3f517a5]
- Updated dependencies [f4d60ecee]
- Updated dependencies [d7cdcd93c]
- Updated dependencies [bf773cb59]
- Updated dependencies [aac3390bd]
- Updated dependencies [a8db0974c]
- Updated dependencies [96ff6832a]
- Updated dependencies [84d25521a]
- Updated dependencies [3e5950326]
- Updated dependencies [31af565a4]
- Updated dependencies [a0a842a63]
- Updated dependencies [62eb419f0]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [9e97ffafa]
- Updated dependencies [8044e6ac5]
- Updated dependencies [7fbf2772e]
- Updated dependencies [424bd108a]
- Updated dependencies [b124a885e]
- Updated dependencies [2397a8d26]
- Updated dependencies [8c3da4753]
- Updated dependencies [f6871287f]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/messages@1.0.0-rc.0
  - @autometa/project@1.0.0-rc.0
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/errors@1.0.0-rc.3
  - @autometa/playwright-executor@1.0.0-rc.6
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
