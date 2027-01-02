# @autometa/playwright-executor

## 1.0.2

### Patch Changes

- Updated dependencies [d6abd7fce]
- Updated dependencies [a927bf181]
- Updated dependencies [2e01bb326]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [ef52d3a64]
- Updated dependencies [4c89a1a36]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [32123723c]
- Updated dependencies [e84a8f2b9]
- Updated dependencies [053d97bdb]
  - @autometa/config@1.2.0
  - @autometa/executor@1.0.2
  - @autometa/messages@1.2.0
  - @autometa/scopes@1.1.0
  - @autometa/test-builder@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [fcb7a4a7b]
- Updated dependencies [6b275fbba]
  - @autometa/config@1.1.0
  - @autometa/messages@1.1.0
  - @autometa/test-builder@1.0.1
  - @autometa/executor@1.0.1

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 83dceff75: Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

  Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.

- f8bfa32bc: **A scenario tagged `@skip` no longer runs.** A scenario, rule or feature tagged `@skip` is now reported as skipped, with the reason `skip-tag`, on the standalone runtime, Vitest, Jest and Playwright. If your project uses `@skip` for something else, those scenarios stop running: set `test.skipTag` to another tag expression, or to `""` to turn the rule off.

  `test.skipTag` is a new key, `"@skip"` by default. It applies after the selection, so `--tags @skip` does not run those scenarios either. A scenario the tag filter leaves out keeps the reason `tag-filter`, whether or not it is also tagged `@skip`; `skip-tag` no longer means "left out by a filter and tagged `@skip`".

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

- 65d17ec4a: A scenario that ends pending (a `requires` its environment does not meet, or a pending step) is reported as skipped on Vitest and Playwright, with the reason, where it showed as passed. `ExecutorRuntime` gains an optional `skipCurrentTest`, which the executor calls once the scenario's events are out. Jest has no way to skip a running test and still shows the scenario as passed; the scenario events report it as skipped.
- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- e7f1bd9ec: A secret the run knows is masked in what a test writes to the console under Playwright. The standalone runtime already masked the console it captures; under Playwright the console was left to the host, so a token a step printed with `console.log` showed in Playwright's own stdout, its HTML report and its JSON report, and in Autometa's reporter. The worker now wraps `console.log`, `info`, `debug`, `warn` and `error` once, and a call whose text holds a registered secret is written as the masked text (`‹RELAY_TOKEN›`) before Playwright captures it. A call with no secret is passed on untouched. Direct writes to `process.stdout` and the other console methods are not masked.
- 9a603f77c: Emit only declarations from the types build so the published ESM entry (`dist/index.js`) is always the tsup bundle that matches its source map and the CJS entry, instead of whichever of tsup or tsc happened to write it last.
- 9cecf3a62: Report a feature where every scenario is skipped from the Playwright runner process only. Playwright loads spec files in the runner process and again in every worker, so the feature's events would otherwise be emitted once per process.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- Updated dependencies [c49c8c8c0]
- Updated dependencies [30858f253]
- Updated dependencies [9f818f0b9]
- Updated dependencies [201ccf8f0]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [f89d6e706]
- Updated dependencies [feb820939]
- Updated dependencies [76a45c2bb]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
- Updated dependencies [92575f131]
- Updated dependencies [53fa9cae8]
- Updated dependencies [5b1e84a01]
- Updated dependencies [db39610bf]
- Updated dependencies [98d48189e]
- Updated dependencies [cb26b5ed1]
- Updated dependencies [018f686e4]
- Updated dependencies [2b75f8c5a]
- Updated dependencies [0ec77ab44]
- Updated dependencies [0e8b4e84f]
- Updated dependencies [b21db10d2]
- Updated dependencies [8b7d92250]
- Updated dependencies [65d17ec4a]
- Updated dependencies [9cecf3a62]
- Updated dependencies [18421bcad]
- Updated dependencies [b745c6a63]
- Updated dependencies [3a2d744f7]
- Updated dependencies [dfe3519a1]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [3bcffc028]
- Updated dependencies [0a982efbd]
- Updated dependencies [a8c9ffff6]
- Updated dependencies [e5c286b09]
- Updated dependencies [51411ed5f]
- Updated dependencies [602da8b46]
- Updated dependencies [f46b07b90]
- Updated dependencies [79111df2d]
- Updated dependencies [212793aa2]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [194871e06]
- Updated dependencies [62390c4bd]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [8be7c3be0]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [e4553c6e4]
- Updated dependencies [317559142]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [da5065e59]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [49bd2d10d]
- Updated dependencies [ee88fce32]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [543dfc693]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [b4c11870f]
- Updated dependencies [5c402dae9]
- Updated dependencies [6eec473b8]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [0c6549453]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [f6871287f]
- Updated dependencies [7358725fd]
- Updated dependencies [71334e0a8]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0
  - @autometa/events@1.0.0
  - @autometa/messages@1.0.0
  - @autometa/config@1.0.0
  - @autometa/scopes@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/test-builder@1.0.0

## 1.0.0-rc.7

### Patch Changes

- Updated dependencies [201ccf8f0]
  - @autometa/messages@1.0.0-rc.1

## 1.0.0-rc.6

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 83dceff75: Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

  Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.

- f8bfa32bc: **A scenario tagged `@skip` no longer runs.** A scenario, rule or feature tagged `@skip` is now reported as skipped, with the reason `skip-tag`, on the standalone runtime, Vitest, Jest and Playwright. If your project uses `@skip` for something else, those scenarios stop running: set `test.skipTag` to another tag expression, or to `""` to turn the rule off.

  `test.skipTag` is a new key, `"@skip"` by default. It applies after the selection, so `--tags @skip` does not run those scenarios either. A scenario the tag filter leaves out keeps the reason `tag-filter`, whether or not it is also tagged `@skip`; `skip-tag` no longer means "left out by a filter and tagged `@skip`".

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

### Minor Changes

- 65d17ec4a: A scenario that ends pending (a `requires` its environment does not meet, or a pending step) is reported as skipped on Vitest and Playwright, with the reason, where it showed as passed. `ExecutorRuntime` gains an optional `skipCurrentTest`, which the executor calls once the scenario's events are out. Jest has no way to skip a running test and still shows the scenario as passed; the scenario events report it as skipped.
- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- e7f1bd9ec: A secret the run knows is masked in what a test writes to the console under Playwright. The standalone runtime already masked the console it captures; under Playwright the console was left to the host, so a token a step printed with `console.log` showed in Playwright's own stdout, its HTML report and its JSON report, and in Autometa's reporter. The worker now wraps `console.log`, `info`, `debug`, `warn` and `error` once, and a call whose text holds a registered secret is written as the masked text (`‹RELAY_TOKEN›`) before Playwright captures it. A call with no secret is passed on untouched. Direct writes to `process.stdout` and the other console methods are not masked.
- 9cecf3a62: Report a feature where every scenario is skipped from the Playwright runner process only. Playwright loads spec files in the runner process and again in every worker, so the feature's events would otherwise be emitted once per process.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- Updated dependencies [30858f253]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [f89d6e706]
- Updated dependencies [feb820939]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
- Updated dependencies [92575f131]
- Updated dependencies [53fa9cae8]
- Updated dependencies [5b1e84a01]
- Updated dependencies [db39610bf]
- Updated dependencies [98d48189e]
- Updated dependencies [cb26b5ed1]
- Updated dependencies [018f686e4]
- Updated dependencies [0ec77ab44]
- Updated dependencies [0e8b4e84f]
- Updated dependencies [b21db10d2]
- Updated dependencies [8b7d92250]
- Updated dependencies [65d17ec4a]
- Updated dependencies [9cecf3a62]
- Updated dependencies [18421bcad]
- Updated dependencies [b745c6a63]
- Updated dependencies [3a2d744f7]
- Updated dependencies [dfe3519a1]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [3bcffc028]
- Updated dependencies [0a982efbd]
- Updated dependencies [a8c9ffff6]
- Updated dependencies [51411ed5f]
- Updated dependencies [212793aa2]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [62390c4bd]
- Updated dependencies [8be7c3be0]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [e4553c6e4]
- Updated dependencies [317559142]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [da5065e59]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [49bd2d10d]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [2421ce209]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [b4c11870f]
- Updated dependencies [5c402dae9]
- Updated dependencies [6eec473b8]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0-rc.6
  - @autometa/events@1.0.0-rc.5
  - @autometa/messages@1.0.0-rc.0
  - @autometa/config@1.0.0-rc.5
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/errors@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.5

## 1.0.0-rc.5

### Patch Changes

- 9a603f77: Emit only declarations from the types build so the published ESM entry (`dist/index.js`) is always the tsup bundle that matches its source map and the CJS entry, instead of whichever of tsup or tsc happened to write it last.
- Updated dependencies [c49c8c8c]
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/test-builder@1.0.0-rc.4
  - @autometa/config@1.0.0-rc.4
  - @autometa/scopes@1.0.0-rc.2

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [e5c286b0]
- Updated dependencies [7358725f]
  - @autometa/config@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/executor@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/executor@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/test-builder@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/executor@1.0.0-rc.1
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
  - @autometa/executor@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0
  - @autometa/test-builder@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. This executor did not exist in Autometa v0 and begins its history at the upcoming release candidate.
