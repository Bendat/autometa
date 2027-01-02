# @autometa/scopes

## 1.1.0

### Minor Changes

- ef52d3a64: Performance mode: a fixture can have the scope `vu`, one instance for each virtual user of a load. It is built on the
  user's first read, kept for the user's iterations and torn down when the load ends or is stopped, so a user signs in
  once. A build that fails is tried again in the user's next iteration. Each worker and each load group has its own
  users, and the smoke gate is a user of its own. On every other run there is one user per process, and `vu` behaves as
  `worker`.

  - A `vu` fixture reads fixtures of `run`, `worker` and `vu` scope. A `worker`, `run` or `feature` fixture cannot read
    it (AM2513). `unique` on a `vu` fixture's world gives each user names of its own.
  - A step definition can say it is a load's set-up with `{ perf: "setup" }`. In a load the step still runs in every
    iteration and its failures count, but it is listed quietly under its scenario and its HTTP calls are not tabled as
    operations. Every other step, a `Given` included, is timed. Ordinary runs ignore the option, and any other value is
    refused when the step is registered (AM2502).
  - An HTTP client of a `vu` fixture that is used after its user has ended says so. During a load, the fetch and undici
    transports check each redirect hop against the load's targets before following it; nothing changes without a load.

## 1.0.0

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 459a7f7b8: Remove the `failing` mode. `@failing` and `@fails` are plain tags: a scenario that carries one runs and reports what it does, and a failure fails the run. Before, they inverted the result, so a broken scenario looked green.

  - `@autometa/scopes`: `"failing"` leaves `ExecutionMode`, and `.failing` leaves `Scenario`, `Feature`, `Rule`, steps and hooks in the scopes DSL (`ExecutableScopeFn`, `StepDsl`). Calling `.failing(...)` is now a type error and a `TypeError` at run time.
  - `@autometa/runner`: the same `.failing` variant leaves the runner's step and hook DSLs.
  - `@autometa/executor`: `resolveModeFromTags` no longer maps `@failing` or `@fails` to a mode, so `resolveModeFromTags("default", ["@failing"])` is `"default"`. `TestFn` has no `failing` or `fails`, and `selectTestByMode` has no `"failing"` case; the wrapping that made a failing scenario pass is deleted. `ModeTagOrigin` and the `origin` argument are kept and unused.
  - `@autometa/vitest-executor`: the runtime no longer forwards Vitest's `test.fails` and `test.failing`.
  - `@autometa/project`: the plan's `AM2402` warning for a leftover `@failing` or `@fails` tag now says the tag does nothing since 1.0, and shows the quarantine entry to write. Its code and exit codes are unchanged.

  Migrate each tag to an entry in `autometa.quarantine.json` with a reason, an owner and the day it began, and write `.failing(...)` as the plain form. See the migration guide, "`@failing`, `@fails` and `.failing` become quarantine entries".

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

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

- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- f46b07b90: Hook `tags` now filter: a hook registered with `options.tags` only runs when the effective tags of the scenario (or of the feature, rule or outline scope for scope-level hooks) match. Each entry is a Cucumber tag expression and entries are combined with OR. Hooks without tags are unaffected. Hook registrations also gain a `.tags(...)` modifier.
- 0d23fe30e: The plan resolves an outline's rows from the Examples blocks the tag expression keeps, and no others. With `-t @smoke` an outline whose `@smoke` block binds and whose `@wip` block has an undefined or ambiguous step no longer reports that step in `autometa steps`, `autometa verify` or the preflight of `autometa run`, because a run never executes that row. The model records it: an outline scenario has `keptBlocks` (the Examples blocks the expression keeps, absent when all run), and an outline step has `expansionBlocks` beside `expansions` (the blocks that give each text; only for an outline with more than one block). `rowsThatRun(step, keptBlocks)` is the one split of a step's texts into those that run and those that do not. Usage is unchanged: a definition only an excluded row uses is not reported unused. Recorded bindings hold only the rows that run, and `{ rows }` names the others in `skipped`. A step with more distinct texts than the model keeps (25) is now sampled across the Examples blocks rather than from the first rows in the file. The model and manifest shape change (D-65).
- 7b7a19866: `planProject` records the definition every step line of every feature binds to (`plan.bindings`, by feature uri and line: `{ step: id }`, `{ step: null }` for none, `{ rows }` for an outline step whose example rows bind differently, `{ unrecorded: true }` for one with more distinct example texts than the model keeps, which a worker matches itself), covering the whole project whatever the selection. A definitions manifest carries them as `model.bindings`, and `featureEntry` puts the feature's lines on its scope (`scope.bindings`, `RecordedBindings` in `@autometa/scopes`) for the test builder to run. A feature the manifest does not list has no recorded bindings, and a worker matches its steps itself. `getProject` takes a `model` you already hold, which the standalone runtime uses for the preflight's. New types: `RecordedStep`, `FeatureBindings`; `ScenarioStep.expansionsTruncated` marks a sampled outline step. A manifest path in AM1010 is shown with forward slashes.

  A manifest is now named `<rev>-<content hash>.json`: the `rev` and a hash of its own text. The preflight loads without fingerprints, so two runs over features that differ (a step added) share a `rev` while their recorded bindings differ, and a file named by the `rev` alone could be replaced under workers still reading it. Prune still treats the older `<rev>.json` files as manifests. A scenario's id is now derived from its line instead of the parser's per-parse random id, so loading the same file twice gives the same model, and so the same manifest.

- 1a59ea2ee: `StepOptions` and `NormalizedStepOptions` gain `table`, `transpose` and `docString`, the declarations of a step's table and doc string (`tableOf(...)`, `defineTableType(...)`, `docStringOf(...)` from `@autometa/gherkin`). They are kept through `tags()` and the execution-mode variants. A step that sets none of them behaves as before.
- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
- 95f00d073: An undefined step now fails at run time with a code, on every host (the standalone runtime, Vitest, Jest and Playwright), as a `DiagnosticError` whose message starts with the code. A step no definition matches is `AM2101`. A step whose definition exists on a node the feature cannot see is `AM2103` (`AM2104` for a sibling module), with the plan's own text: it names the definition, its node and its file and line, as the preflight and `autometa steps` print it. The plan records the finding in the manifest's bindings (`outOfScope`, an optional field on a recorded step; a manifest without it still reads, and reports the step as `AM2101`).

  The run-time message text changes, so anything that matches it should be updated: it now starts with `AM2101: No step definition matched:` instead of `No step definition matched:`, and the error's class is `DiagnosticError` rather than `Error`. The "Closest step (weak match)" suggestion is gone from the run-time error, because a definition that only shares the keyword with the step pointed at something unrelated; a near match is still listed. The dry-run report keeps its weak-match hint.

### Patch Changes

- 9cc83f46c: Recorded call sites are now the line and column as written under Vitest and Jest. `captureCallSite` used to take the position from the engine's raw stack frame, which under those runners is a position in the transformed code, so hook and step failure text, hook `source`s, the Messages catalogue and the report named the wrong line. It now asks the `Error.prepareStackTrace` the runner installed (which applies the transform's source map) to map the selected frame. The standalone runtime, where no such function is installed, is unchanged.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 8be7c3be0: A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- ae247cbec: Step and hook source capture no longer depends on folder names. A frame whose file carries an inline source map is mapped back to the user's file wherever it lives (a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` included; each file is read at most once), and Autometa's own frames are recognised by the owning package (`@autometa/scopes`, `@autometa/runner`) rather than by `packages/scopes` and `packages/runner` folder names, so a project with folders of those names is no longer mis-attributed. Removes the unreleased `isMappedBundlePath` export.
- ac376fade: A step or hook definition's recorded `source` now points at the user's step file and line instead of the registering library. Autometa's own packages are skipped by package name as well as by path, and a step file the CLI compiled into its cache is mapped back through the bundle's inline source map to the original `.ts` file. The Cucumber Messages `stepDefinition.sourceReference` therefore appears for step files inside the project.
- 8584f0baf: Standard (TC39) decorators and `accessor` fields now compile under the standalone runtime. `@autometa/cli` moves its runtime esbuild from 0.18 to 0.28: esbuild lowers decorators from 0.21, and 0.18 refused them ("Transforming JavaScript decorators to the configured target environment is not supported yet"). The compile options the CLI passes are unchanged and nothing else in them needed adapting: the default `builder.target` of `node20` lowers decorators and `accessor` for Node 20 and 22, and a `tsconfig.json` with `experimentalDecorators: true` still gives legacy decorators. A `builder.target` of `esnext` leaves decorators in the bundle, which Node cannot parse.

  The check before a run read step files with jiti, whose compiler fails on `accessor` and silently compiles standard decorators as legacy ones, so `autometa run`, `steps`, `verify` and `env check` stopped on a decorated file (AM1109) or ran it differently from the run. The CLI now hands a file that has decorators or `accessor` fields to esbuild first, through a new `transformSource` option of `loadProject` in `@autometa/project` (the CLI sets it; jiti still turns the result into modules). While a `transformSource` is set, jiti's disk cache is off, because what a hook does can depend on the `tsconfig.json` and a file it leaves alone today it may rewrite later; the checks compile each step file on every run as a result.

  A rewritten file keeps its line numbers: esbuild's inline source map is composed with jiti's own and kept by file path, and `@autometa/scopes` and the preflight's detectors read a position in the rewritten code back to the line the author wrote it on, so `autometa steps` and the preflight name a step registered below a decorated class on its own line, for standard and for legacy decorators.

- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 202ccae63: Test helpers are no longer published.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [0c8261b34]
- Updated dependencies [feb820939]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [194871e06]
- Updated dependencies [606deadc7]
- Updated dependencies [c341ae79b]
- Updated dependencies [7fceebdc9]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
- Updated dependencies [39896e93e]
  - @autometa/errors@1.0.0

## 1.0.0-rc.3

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 459a7f7b8: Remove the `failing` mode. `@failing` and `@fails` are plain tags: a scenario that carries one runs and reports what it does, and a failure fails the run. Before, they inverted the result, so a broken scenario looked green.

  - `@autometa/scopes`: `"failing"` leaves `ExecutionMode`, and `.failing` leaves `Scenario`, `Feature`, `Rule`, steps and hooks in the scopes DSL (`ExecutableScopeFn`, `StepDsl`). Calling `.failing(...)` is now a type error and a `TypeError` at run time.
  - `@autometa/runner`: the same `.failing` variant leaves the runner's step and hook DSLs.
  - `@autometa/executor`: `resolveModeFromTags` no longer maps `@failing` or `@fails` to a mode, so `resolveModeFromTags("default", ["@failing"])` is `"default"`. `TestFn` has no `failing` or `fails`, and `selectTestByMode` has no `"failing"` case; the wrapping that made a failing scenario pass is deleted. `ModeTagOrigin` and the `origin` argument are kept and unused.
  - `@autometa/vitest-executor`: the runtime no longer forwards Vitest's `test.fails` and `test.failing`.
  - `@autometa/project`: the plan's `AM2402` warning for a leftover `@failing` or `@fails` tag now says the tag does nothing since 1.0, and shows the quarantine entry to write. Its code and exit codes are unchanged.

  Migrate each tag to an entry in `autometa.quarantine.json` with a reason, an owner and the day it began, and write `.failing(...)` as the plain form. See the migration guide, "`@failing`, `@fails` and `.failing` become quarantine entries".

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

### Minor Changes

- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 0d23fe30e: The plan resolves an outline's rows from the Examples blocks the tag expression keeps, and no others. With `-t @smoke` an outline whose `@smoke` block binds and whose `@wip` block has an undefined or ambiguous step no longer reports that step in `autometa steps`, `autometa verify` or the preflight of `autometa run`, because a run never executes that row. The model records it: an outline scenario has `keptBlocks` (the Examples blocks the expression keeps, absent when all run), and an outline step has `expansionBlocks` beside `expansions` (the blocks that give each text; only for an outline with more than one block). `rowsThatRun(step, keptBlocks)` is the one split of a step's texts into those that run and those that do not. Usage is unchanged: a definition only an excluded row uses is not reported unused. Recorded bindings hold only the rows that run, and `{ rows }` names the others in `skipped`. A step with more distinct texts than the model keeps (25) is now sampled across the Examples blocks rather than from the first rows in the file. The model and manifest shape change (D-65).
- 7b7a19866: `planProject` records the definition every step line of every feature binds to (`plan.bindings`, by feature uri and line: `{ step: id }`, `{ step: null }` for none, `{ rows }` for an outline step whose example rows bind differently, `{ unrecorded: true }` for one with more distinct example texts than the model keeps, which a worker matches itself), covering the whole project whatever the selection. A definitions manifest carries them as `model.bindings`, and `featureEntry` puts the feature's lines on its scope (`scope.bindings`, `RecordedBindings` in `@autometa/scopes`) for the test builder to run. A feature the manifest does not list has no recorded bindings, and a worker matches its steps itself. `getProject` takes a `model` you already hold, which the standalone runtime uses for the preflight's. New types: `RecordedStep`, `FeatureBindings`; `ScenarioStep.expansionsTruncated` marks a sampled outline step. A manifest path in AM1010 is shown with forward slashes.

  A manifest is now named `<rev>-<content hash>.json`: the `rev` and a hash of its own text. The preflight loads without fingerprints, so two runs over features that differ (a step added) share a `rev` while their recorded bindings differ, and a file named by the `rev` alone could be replaced under workers still reading it. Prune still treats the older `<rev>.json` files as manifests. A scenario's id is now derived from its line instead of the parser's per-parse random id, so loading the same file twice gives the same model, and so the same manifest.

- 1a59ea2ee: `StepOptions` and `NormalizedStepOptions` gain `table`, `transpose` and `docString`, the declarations of a step's table and doc string (`tableOf(...)`, `defineTableType(...)`, `docStringOf(...)` from `@autometa/gherkin`). They are kept through `tags()` and the execution-mode variants. A step that sets none of them behaves as before.
- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
- 95f00d073: An undefined step now fails at run time with a code, on every host (the standalone runtime, Vitest, Jest and Playwright), as a `DiagnosticError` whose message starts with the code. A step no definition matches is `AM2101`. A step whose definition exists on a node the feature cannot see is `AM2103` (`AM2104` for a sibling module), with the plan's own text: it names the definition, its node and its file and line, as the preflight and `autometa steps` print it. The plan records the finding in the manifest's bindings (`outOfScope`, an optional field on a recorded step; a manifest without it still reads, and reports the step as `AM2101`).

  The run-time message text changes, so anything that matches it should be updated: it now starts with `AM2101: No step definition matched:` instead of `No step definition matched:`, and the error's class is `DiagnosticError` rather than `Error`. The "Closest step (weak match)" suggestion is gone from the run-time error, because a definition that only shares the keyword with the step pointed at something unrelated; a near match is still listed. The dry-run report keeps its weak-match hint.

### Patch Changes

- 9cc83f46c: Recorded call sites are now the line and column as written under Vitest and Jest. `captureCallSite` used to take the position from the engine's raw stack frame, which under those runners is a position in the transformed code, so hook and step failure text, hook `source`s, the Messages catalogue and the report named the wrong line. It now asks the `Error.prepareStackTrace` the runner installed (which applies the transform's source map) to map the selected frame. The standalone runtime, where no such function is installed, is unchanged.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 8be7c3be0: A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
- ae247cbec: Step and hook source capture no longer depends on folder names. A frame whose file carries an inline source map is mapped back to the user's file wherever it lives (a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` included; each file is read at most once), and Autometa's own frames are recognised by the owning package (`@autometa/scopes`, `@autometa/runner`) rather than by `packages/scopes` and `packages/runner` folder names, so a project with folders of those names is no longer mis-attributed. Removes the unreleased `isMappedBundlePath` export.
- ac376fade: A step or hook definition's recorded `source` now points at the user's step file and line instead of the registering library. Autometa's own packages are skipped by package name as well as by path, and a step file the CLI compiled into its cache is mapped back through the bundle's inline source map to the original `.ts` file. The Cucumber Messages `stepDefinition.sourceReference` therefore appears for step files inside the project.
- 8584f0baf: Standard (TC39) decorators and `accessor` fields now compile under the standalone runtime. `@autometa/cli` moves its runtime esbuild from 0.18 to 0.28: esbuild lowers decorators from 0.21, and 0.18 refused them ("Transforming JavaScript decorators to the configured target environment is not supported yet"). The compile options the CLI passes are unchanged and nothing else in them needed adapting: the default `builder.target` of `node20` lowers decorators and `accessor` for Node 20 and 22, and a `tsconfig.json` with `experimentalDecorators: true` still gives legacy decorators. A `builder.target` of `esnext` leaves decorators in the bundle, which Node cannot parse.

  The check before a run read step files with jiti, whose compiler fails on `accessor` and silently compiles standard decorators as legacy ones, so `autometa run`, `steps`, `verify` and `env check` stopped on a decorated file (AM1109) or ran it differently from the run. The CLI now hands a file that has decorators or `accessor` fields to esbuild first, through a new `transformSource` option of `loadProject` in `@autometa/project` (the CLI sets it; jiti still turns the result into modules). While a `transformSource` is set, jiti's disk cache is off, because what a hook does can depend on the `tsconfig.json` and a file it leaves alone today it may rewrite later; the checks compile each step file on every run as a result.

  A rewritten file keeps its line numbers: esbuild's inline source map is composed with jiti's own and kept by file path, and `@autometa/scopes` and the preflight's detectors read a position in the rewritten code back to the line the author wrote it on, so `autometa steps` and the preflight name a step registered below a decorated class on its own line, for standard and for legacy decorators.

- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 202ccae63: Test helpers are no longer published.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [0c8261b34]
- Updated dependencies [feb820939]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [606deadc7]
- Updated dependencies [7fceebdc9]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
  - @autometa/errors@1.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- f46b07b9: Hook `tags` now filter: a hook registered with `options.tags` only runs when the effective tags of the scenario (or of the feature, rule or outline scope for scope-level hooks) match. Each entry is a Cucumber tag expression and entries are combined with OR. Hooks without tags are unaffected. Hook registrations also gain a `.tags(...)` modifier.

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).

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

## 0.7.2

### Patch Changes

- @autometa/dto-builder@0.13.11
- @autometa/app@0.4.2
- @autometa/gherkin@0.7.2
- @autometa/cucumber-expressions@0.4.4
- @autometa/events@0.3.2

## 0.7.1

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/app@0.4.1
  - @autometa/dto-builder@0.13.10
  - @autometa/cucumber-expressions@0.4.3
  - @autometa/gherkin@0.7.1
  - @autometa/events@0.3.1

## 0.7.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/gherkin@0.7.0
  - @autometa/events@0.3.0
  - @autometa/app@0.4.0
  - @autometa/cucumber-expressions@0.4.2

## 0.6.6

### Patch Changes

- Updated dependencies [205ee3b]
  - @autometa/gherkin@0.6.15
  - @autometa/events@0.2.27

## 0.6.5

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5
  - @autometa/cucumber-expressions@0.4.1

## 0.6.4

### Patch Changes

- Updated dependencies [6e2203c]
  - @autometa/gherkin@0.6.14
  - @autometa/events@0.2.26

## 0.6.3

### Patch Changes

- Updated dependencies [bf6e5dd]
  - @autometa/gherkin@0.6.13
  - @autometa/events@0.2.25

## 0.6.2

### Patch Changes

- Updated dependencies [c9cc41c]
  - @autometa/gherkin@0.6.12
  - @autometa/events@0.2.24

## 0.6.1

### Patch Changes

- Updated dependencies [be770fc]
  - @autometa/gherkin@0.6.11
  - @autometa/events@0.2.23

## 0.6.0

### Minor Changes

- 884c9dd: Add support to access App instance from cucumber expression transformer

### Patch Changes

- Updated dependencies [884c9dd]
  - @autometa/cucumber-expressions@0.4.0

## 0.5.12

### Patch Changes

- Updated dependencies [51ad241]
  - @autometa/gherkin@0.6.10
  - @autometa/events@0.2.22

## 0.5.11

### Patch Changes

- Updated dependencies [603d0d0]
  - @autometa/dto-builder@0.13.9
  - @autometa/gherkin@0.6.9
  - @autometa/events@0.2.21

## 0.5.10

### Patch Changes

- 4e78dc4: fix: release updated scopes library

## 0.5.9

### Patch Changes

- 7a10612: fix(scopes): allow table documents to be passed

## 0.5.8

### Patch Changes

- @autometa/dto-builder@0.13.8
- @autometa/app@0.3.4
- @autometa/gherkin@0.6.8
- @autometa/events@0.2.20

## 0.5.7

### Patch Changes

- Updated dependencies [536004e]
- Updated dependencies [bac2661]
  - @autometa/dto-builder@0.13.7
  - @autometa/app@0.3.3
  - @autometa/gherkin@0.6.7
  - @autometa/events@0.2.19

## 0.5.6

### Patch Changes

- Updated dependencies [cccedea]
  - @autometa/dto-builder@0.13.6
  - @autometa/gherkin@0.6.6
  - @autometa/events@0.2.18

## 0.5.5

### Patch Changes

- Updated dependencies [db87a56]
  - @autometa/dto-builder@0.13.5
  - @autometa/gherkin@0.6.5
  - @autometa/events@0.2.17

## 0.5.4

### Patch Changes

- Updated dependencies [ae7e34f]
  - @autometa/dto-builder@0.13.4
  - @autometa/gherkin@0.6.4
  - @autometa/events@0.2.16

## 0.5.3

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.3
  - @autometa/gherkin@0.6.3
  - @autometa/events@0.2.15

## 0.5.2

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.2
  - @autometa/gherkin@0.6.2
  - @autometa/events@0.2.14

## 0.5.1

### Patch Changes

- Updated dependencies [95512a3]
  - @autometa/dto-builder@0.13.1
  - @autometa/gherkin@0.6.1
  - @autometa/events@0.2.13

## 0.5.0

### Minor Changes

- 7e9d2bc: feat: Table Documents

  Introduces a new way of handling tables which are horizontal (HTable) or vertical (VTable) which maps
  the headers of a table to an object properties, defined using a class.

  [docs](https://bendat.github.io/autometa/docs/cucumber/test_runner/datatables#table-documents)

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/dto-builder@0.13.0
  - @autometa/gherkin@0.6.0
  - @autometa/events@0.2.12

## 0.4.14

### Patch Changes

- d563916: feat: replace 'reflect-metadata' with custom solution
- Updated dependencies [d563916]
  - @autometa/dto-builder@0.12.0
  - @autometa/gherkin@0.5.8
  - @autometa/app@0.3.2
  - @autometa/events@0.2.11

## 0.4.13

### Patch Changes

- Updated dependencies [6c4bb8d]
  - @autometa/app@0.3.1

## 0.4.12

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/app@0.3.0

## 0.4.11

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/app@0.2.4
  - @autometa/cucumber-expressions@0.3.11
  - @autometa/events@0.2.10
  - @autometa/gherkin@0.5.7
  - @autometa/phrases@0.1.12

## 0.4.10

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/app@0.2.3
  - @autometa/cucumber-expressions@0.3.10
  - @autometa/events@0.2.9
  - @autometa/gherkin@0.5.6
  - @autometa/phrases@0.1.11

## 0.4.9

### Patch Changes

- eeccd7d: fix: windows paths for test start up not loading correctly

## 0.4.8

### Patch Changes

- 09ddb3c: fix: read 'hooks.ts' files

## 0.4.7

### Patch Changes

- Updated dependencies [4f7d4d0]
  - @autometa/dto-builder@0.11.1
  - @autometa/gherkin@0.5.5
  - @autometa/events@0.2.8

## 0.4.6

### Patch Changes

- edf1819: fix: tagged hooks executing when scenario untagged

## 0.4.5

### Patch Changes

- Updated dependencies [8ec0cdc]
  - @autometa/app@0.2.2

## 0.4.4

### Patch Changes

- @autometa/app@0.2.1
- @autometa/cucumber-expressions@0.3.9
- @autometa/phrases@0.1.10

## 0.4.3

### Patch Changes

- 6fe8f64: docs: improved typedocs on public interface
- Updated dependencies [6fe8f64]
  - @autometa/gherkin@0.5.4
  - @autometa/cucumber-expressions@0.3.8
  - @autometa/events@0.2.7

## 0.4.2

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/errors@0.2.0
  - @autometa/dto-builder@0.11.0
  - @autometa/app@0.2.0
  - @autometa/cucumber-expressions@0.3.7
  - @autometa/events@0.2.6
  - @autometa/gherkin@0.5.3
  - @autometa/phrases@0.1.9

## 0.4.1

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/cucumber-expressions@0.3.6
  - @autometa/bind-decorator@0.5.1
  - @autometa/dto-builder@0.10.1
  - @autometa/overloaded@0.3.2
  - @autometa/gherkin@0.5.2
  - @autometa/phrases@0.1.8
  - @autometa/errors@0.1.4
  - @autometa/events@0.2.5
  - @autometa/app@0.1.13

## 0.4.0

### Minor Changes

- de6dad7: Feat: Expressions are now loaded using config

## 0.3.6

### Patch Changes

- Updated dependencies [020b205]
  - @autometa/cucumber-expressions@0.3.5

## 0.3.5

### Patch Changes

- Updated dependencies [bc3d616]
  - @autometa/cucumber-expressions@0.3.4

## 0.3.4

### Patch Changes

- Updated dependencies [f8b311e]
  - @autometa/cucumber-expressions@0.3.3

## 0.3.3

### Patch Changes

- @autometa/cucumber-expressions@0.3.2

## 0.3.2

### Patch Changes

- Updated dependencies [4b796f8]
  - @autometa/gherkin@0.5.1
  - @autometa/events@0.2.4

## 0.3.1

### Patch Changes

- 4ee4e99: Fixes strings like 'abc2bd' being parsed as NaN in `primitive` expression type. Not supports comma and decimal delimters (EU, US respectively
- Updated dependencies [4ee4e99]
  - @autometa/cucumber-expressions@0.3.1
  - @autometa/app@0.1.12

## 0.3.0

### Minor Changes

- 329c6b8: Fix: asJson missing from new tables, 'missing' missing from primitive regex's

### Patch Changes

- Updated dependencies [329c6b8]
  - @autometa/cucumber-expressions@0.3.0
  - @autometa/gherkin@0.5.0
  - @autometa/events@0.2.3

## 0.2.20

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/cucumber-expressions@0.2.2
  - @autometa/phrases@0.1.7
  - @autometa/app@0.1.11

## 0.2.19

### Patch Changes

- Updated dependencies [85050386]
  - @autometa/phrases@0.1.6
  - @autometa/app@0.1.10
  - @autometa/cucumber-expressions@0.2.1

## 0.2.18

### Patch Changes

- fix: exporting event types
- Updated dependencies
  - @autometa/events@0.2.2

## 0.2.17

### Patch Changes

- Updated dependencies [3672161c]
  - @autometa/events@0.2.1

## 0.2.16

### Patch Changes

- Updated dependencies [51d88780]
  - @autometa/cucumber-expressions@0.2.0
  - @autometa/events@0.2.0

## 0.2.15

### Patch Changes

- 5b44aa88: Fix: miscalculated Levenshtein distance when comparing a gherkin step literal to a cucumber expression with a string expression
- Updated dependencies [5b44aa88]
  - @autometa/cucumber-expressions@0.1.10

## 0.2.14

### Patch Changes

- 4af1139a: Fix: fuzzy search for step names prints malformed strings
- Updated dependencies [4af1139a]
  - @autometa/cucumber-expressions@0.1.9

## 0.2.13

### Patch Changes

- 4bbb87e4: Fix: step search returns literal strings instead of expressions when no exact match is found
- Updated dependencies [4bbb87e4]
  - @autometa/cucumber-expressions@0.1.8

## 0.2.12

### Patch Changes

- ddbdb401: Fix: World object not resolving correctly with DI
- Updated dependencies [ddbdb401]
  - @autometa/app@0.1.9

## 0.2.11

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/app@0.1.8
  - @autometa/errors@0.1.3
  - @autometa/events@0.1.6
  - @autometa/gherkin@0.4.5
  - @autometa/phrases@0.1.5
  - @autometa/types@0.4.1

## 0.2.10

### Patch Changes

- Fix: bad dist published
- Updated dependencies
  - @autometa/app@0.1.7

## 0.2.9

### Patch Changes

- f167963f: Fix: typo in AutometaWorld 'dfromPhrase' -> 'fromPhrase'
- Updated dependencies [f167963f]
  - @autometa/app@0.1.6

## 0.2.8

### Patch Changes

- 12bd4b1e: fix: hooks not handling errors correctly
- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/app@0.1.5
  - @autometa/events@0.1.5
  - @autometa/gherkin@0.4.4
  - @autometa/phrases@0.1.4

## 0.2.7

### Patch Changes

- Updated dependencies [ff45dc43]
  - @autometa/events@0.1.4

## 0.2.6

### Patch Changes

- Updated dependencies [29ed7239]
  - @autometa/gherkin@0.4.3
  - @autometa/events@0.1.3

## 0.2.5

### Patch Changes

- 4a16497d: fix(scopes): hooks not executing without tag expressions
- Updated dependencies [4a16497d]
  - @autometa/app@0.1.4

## 0.2.4

### Patch Changes

- e243e8b4: fix: globally scoped hooks not executing
- Updated dependencies [e243e8b4]
  - @autometa/overloaded@0.3.1
  - @autometa/gherkin@0.4.2
  - @autometa/events@0.1.2

## 0.2.3

### Patch Changes

- Updated dependencies [0cc7f6aa]
  - @autometa/phrases@0.1.3
  - @autometa/app@0.1.3

## 0.2.2

### Patch Changes

- e8f02f3a: Small bug fixes, unit test coverage, tag expressions
- Updated dependencies [e8f02f3a]
  - @autometa/gherkin@0.4.1
  - @autometa/phrases@0.1.2
  - @autometa/errors@0.1.1
  - @autometa/app@0.1.2
  - @autometa/events@0.1.1

## 0.2.1

### Patch Changes

- Updated dependencies [bf23fc4]
  - @autometa/phrases@0.1.1
  - @autometa/app@0.1.1

## 0.2.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/bind-decorator@0.5.0
  - @autometa/dto-builder@0.10.0
  - @autometa/overloaded@0.3.0
  - @autometa/app@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/events@0.1.0
  - @autometa/gherkin@0.4.0
  - @autometa/phrases@0.1.0
  - @automета/types@0.4.0

## 0.1.10

### Patch Changes

- Updated dependencies [06785c2]
- Updated dependencies [8ad0f1f]
  - @autometa/overloaded@0.2.9
  - @autometa/dto-builder@0.9.4
  - @autometa/gherkin@0.3.3
  - @autometa/events@0.0.10

## 0.1.9

### Patch Changes

- Updated dependencies [b3edef2]
  - @autometa/dto-builder@0.9.3
  - @autometa/gherkin@0.3.2
  - @autometa/events@0.0.9

## 0.1.8

### Patch Changes

- Updated dependencies [42badf4]
  - @autometa/overloaded@0.2.8

## 0.1.7

### Patch Changes

- Updated dependencies [adeb833]
  - @autometa/overloaded@0.2.7

## 0.1.6

### Patch Changes

- 6a4a9ac: Swapped project type to "composite", unified build system for most projects
- Updated dependencies [6a4a9ac]
  - @autometa/bind-decorator@0.4.1
  - @autometa/dto-builder@0.9.2
  - @autometa/overloaded@0.2.6
  - @autometa/events@0.0.8
  - @autometa/gherkin@0.3.1
  - @autometa/types@0.3.1

## 0.1.5

### Patch Changes

- Updated dependencies [61f6294]
- Updated dependencies [61f6294]
- Updated dependencies [61f6294]
- Updated dependencies [61f6294]
  - @autometa/overloaded@0.2.5

## 0.1.4

### Patch Changes

- Updated dependencies [83cc218]
- Updated dependencies [83cc218]
- Updated dependencies [83cc218]
  - @autometa/overloaded@0.2.4

## 0.1.3

### Patch Changes

- Updated dependencies [6915447]
- Updated dependencies [6915447]
  - @autometa/overloaded@0.2.3

## 0.1.2

### Patch Changes

- Updated dependencies [0bb7108]
  - @autometa/overloaded@0.2.2

## 0.1.1

### Patch Changes

- Updated dependencies [939bc8f]
  - @autometa/overloaded@0.2.1

## 0.1.0

### Minor Changes

- b48f577: Added initial implemention of scopes and updated `overloads`

### Patch Changes

- Updated dependencies [b48f577]
- Updated dependencies [b48f577]
- Updated dependencies [b48f577]
  - @autometa/overloaded@0.2.0
  - @autometa/bind-decorator@0.4.0
  - @autometa/gherkin@0.3.0
  - @autometa/types@0.3.0
  - @autometa/events@0.0.7
  - @autometa/dto-builder@0.9.1

## 0.2.1

### Patch Changes

- cfc35f4: Update build systems on packages to use tsup
- Updated dependencies [cfc35f4]
  - @autometa/dto-builder@0.7.1
  - @autometa/types@0.2.1
