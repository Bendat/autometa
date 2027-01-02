# @autometa/executor

## 1.0.2

### Patch Changes

- a927bf181: A parameter type takes an optional `resolve(value, world)`: it is given what the transformer returned and the scenario's
  world, and its result is the step's argument. The transformer is still given the captured text only.

  - `resolve` runs with the step, within its timeout, and is not called once the step has ended. The fixtures it reads
    are ready for it: in step text, in a declared table's column and in a mapped HTTP step's table.
  - A step's `step.started` event carries the captured text for such an argument, and `step.completed` the resolved
    value.
  - `autometa verify` runs the transformer and leaves the step for the run, without calling `resolve`.
  - A transformer or `resolve` that throws has the parameter type's name in front of its message.
  - An asynchronous transformer's value reaches the handler and a mapped HTTP step table, as its type says. It used to
    arrive as a promise.

- 51892816c: Two runs of one scenario open at once in one process each conclude with their own result: a run that ends pending
  while another run of the same scenario passes is reported pending, not passed. An error raised as a worker's scopes
  end says which fixture or hook failed, with its message unchanged. The suite tree's shared state moves to version 2,
  so a process that loads two copies of `@autometa/suite-tree` from different releases is refused with AM1021 rather
  than failing a fixture's cleanup.
- Updated dependencies [d6abd7fce]
- Updated dependencies [a927bf181]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [ef52d3a64]
- Updated dependencies [e84a8f2b9]
  - @autometa/config@1.2.0
  - @autometa/project@1.1.0
  - @autometa/scopes@1.1.0
  - @autometa/test-builder@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [fcb7a4a7b]
- Updated dependencies [6b275fbba]
  - @autometa/config@1.1.0
  - @autometa/test-builder@1.0.1
  - @autometa/project@1.0.1

## 1.0.0

### Major Changes

- 30858f253: refactor(errors)!: the descriptive `AUTOMETA_*` codes become `AM` codes (D-115)

  There is one family of codes now. Each descriptive code took the number the error-code reference had planned for it, and the warnings keep their text:

  | Old code                                                           | New code                          | Package     |
  | ------------------------------------------------------------------ | --------------------------------- | ----------- |
  | `AUTOMETA_INVALID_DURATION`                                        | `AM1007`                          | executor    |
  | `AUTOMETA_DEPRECATED_TAG_FAILING`, `AUTOMETA_DEPRECATED_TAG_FAILS` | `AM2402` (one code for both tags) | executor    |
  | `AUTOMETA_LISTENER_FAILED`                                         | `AM3101`                          | events      |
  | `AUTOMETA_SKIPPED_EVENTS_FAILED`                                   | `AM3102`                          | executor    |
  | `AUTOMETA_COLLECTION_REPORT_FAILED`                                | `AM3103`                          | cli         |
  | `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`                             | `AM3105`                          | messages    |
  | `AUTOMETA_MESSAGES_FINISH_FAILED`                                  | `AM3106`                          | messages    |
  | `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`                        | `AM3201`                          | dto-builder |
  | `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`                          | `AM3202`                          | dto-builder |

  Breaking:

  - A suite that matches an old code (`error.code`, the `code` of a Node warning, the text of a warning) matches the new one. The exported constants (`LISTENER_FAILED_WARNING_CODE`, `SKIPPED_EVENTS_FAILED_CODE`, `COLLECTION_REPORT_FAILED_CODE`, `FEATURE_UNREADABLE_WARNING_CODE`, `FINISH_FAILED_WARNING_CODE`) hold the new codes. The old sections stay in the error-code reference as retired, each pointing at its new code.
  - `InvalidDurationError` (executor) and `DtoDecoratorError` (dto-builder) extend `DiagnosticError`, so they are no longer `TypeError`s, and their messages start with the code: `AM1007: Timeout "30sec" ... is not a duration`, `AM3201: DTO default decorators ...`. Catch them with `isDiagnosticError` and `error.code`, or `instanceof` the class. `@autometa/dto-builder` depends on `@autometa/errors` now.
  - `AM4416` and `AM4417` (config, project) are `DiagnosticError`s with exit code 2: the message is `AM4416: openapi.specs.a has no "source". ...` where it was `AM4416 openapi.specs.a has no "source". ...`, and the CLI prints `AM4416 error: ...` and the `See` line.

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 0e8b4e84f: Add the `@autometa/executor/internal` subpath, which is not public API and carries no semver promise. `createStepArgumentMatcher` and the `StepArgumentMatcher` type moved there from the package root, so the public API does not grow just for the CLI's `verify`. Import them from `@autometa/executor/internal` if you must; they may change in any release.
- 3a2d744f7: **Breaking** (D-63): hooks of equal `order` and equal scope depth break the tie by registration order for `Before*` hooks and by the reverse of it for `After*` hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`), so teardown unwinds setup under the standalone runtime, Vitest, Jest and Playwright. An explicit `order` is unchanged: lower first for `Before*`, higher first for `After*`. To keep the old sequence, give the hooks explicit `order` values.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 459a7f7b8: Remove the `failing` mode. `@failing` and `@fails` are plain tags: a scenario that carries one runs and reports what it does, and a failure fails the run. Before, they inverted the result, so a broken scenario looked green.

  - `@autometa/scopes`: `"failing"` leaves `ExecutionMode`, and `.failing` leaves `Scenario`, `Feature`, `Rule`, steps and hooks in the scopes DSL (`ExecutableScopeFn`, `StepDsl`). Calling `.failing(...)` is now a type error and a `TypeError` at run time.
  - `@autometa/runner`: the same `.failing` variant leaves the runner's step and hook DSLs.
  - `@autometa/executor`: `resolveModeFromTags` no longer maps `@failing` or `@fails` to a mode, so `resolveModeFromTags("default", ["@failing"])` is `"default"`. `TestFn` has no `failing` or `fails`, and `selectTestByMode` has no `"failing"` case; the wrapping that made a failing scenario pass is deleted. `ModeTagOrigin` and the `origin` argument are kept and unused.
  - `@autometa/vitest-executor`: the runtime no longer forwards Vitest's `test.fails` and `test.failing`.
  - `@autometa/project`: the plan's `AM2402` warning for a leftover `@failing` or `@fails` tag now says the tag does nothing since 1.0, and shows the quarantine entry to write. Its code and exit codes are unchanged.

  Migrate each tag to an entry in `autometa.quarantine.json` with a reason, an owner and the day it began, and write `.failing(...)` as the plain form. See the migration guide, "`@failing`, `@fails` and `.failing` become quarantine entries".

- 7c36d9be7: `getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.
- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 7fceebdc9: Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.
- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

- f8bfa32bc: **A scenario tagged `@skip` no longer runs.** A scenario, rule or feature tagged `@skip` is now reported as skipped, with the reason `skip-tag`, on the standalone runtime, Vitest, Jest and Playwright. If your project uses `@skip` for something else, those scenarios stop running: set `test.skipTag` to another tag expression, or to `""` to turn the rule off.

  `test.skipTag` is a new key, `"@skip"` by default. It applies after the selection, so `--tags @skip` does not run those scenarios either. A scenario the tag filter leaves out keeps the reason `tag-filter`, whether or not it is also tagged `@skip`; `skip-tag` no longer means "left out by a filter and tagged `@skip`".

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

- 357705477: Diagnostics and exit codes. These are behaviour changes on the RC line, which is why the bump is minor and not patch.

  - **Invalid `--tags` expression (AM1206).** An expression that does not parse used to let the raw `@cucumber/tag-expressions` error escape (for `"@a and"` or `"not"`, only `empty stack`) and the CLI exited 1. It is now a coded `AM1206` error that quotes the expression, names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or a hook's `tags`), and hints at a dangling operator. The CLI checks the expression before starting any runner and exits 2. `@autometa/project` and `@autometa/executor` throw the new `TagExpressionError`, so the Vitest plugin, Jest transformer and Playwright loader print the same message. `@autometa/executor` now depends on `@autometa/project`.
  - **Exit codes.** A usage error from the argument parser (an unknown option, a missing argument) now exits 2 (was 1). A step or support file that throws or fails to compile while loading in the standalone runtime now exits 3 (was 1), reported as `AM1109` with the files being loaded. Failed scenarios still exit 1. When a native runner (Vitest, Jest, Playwright) exits non-zero, `autometa run` now exits with the runner's own code, and a runner killed by a signal gives 128 plus the signal number (130 for Ctrl+C); before, the signal case reported success. Scripts that test for exactly `1` should test for non-zero. The error-code registry's exit-code table says which codes are returned now.
  - **After-step hook errors.** When a step handler and an `AfterStep` hook both fail, the handler's error stays the primary failure and the hook's error is attached, with both messages in the message text. The hook's error used to replace the handler's.

- 3e86a3ca6: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 7fbd41886: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- 6c0c368a1: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 5b1e84a01: Add `world.runtime.getDataTable(options?)` and `world.runtime.requireDataTable(options?)`, which return the current step's table as a `DataTable` from `@autometa/gherkin` (strings, no coercion). `requireDataTable` throws a clear error when the step has no table; neither one clears the table. Pass `{ transpose: true }` to read a vertical key/value table. A standalone `getDataTable(world, options?)` is exported too. The `"matrix"` overloads of `getTable`, `consumeTable` and `requireTable` are marked `@deprecated` in favour of `DataTable#hashesBy()`; they keep working.
- db39610bf: A step whose options declare `table` and/or `docString` now receives them typed, on the world as `world.table` and `world.docString`. The executor reads the feature step's table through its `tableOf(...)`, `tableOf.schema(...)` or `defineTableType(...)` declaration (transposed first when the step sets `transpose: true`), reads the doc string through `docStringOf(...)`, `docStringOf.json(...)` or `defineDocStringType(...)`, and fails the step before its handler runs when either does not fit, with a `StepDataError` (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that names the cell. Cells are parsed by the runner's parameter types, matched as a whole; `string`, `word` and the anonymous type take the text as it is. The table and doc string are removed from the world when the step ends, and a world property of the same name is restored.

  A step that declares nothing is unchanged: `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers work as before. Exports `createCellTypeResolver`, `resolveDeclaredStepData`, `attachDeclaredStepData` and `detachDeclaredStepData`.

- cb26b5ed1: feat(executor): export `hookMatchesTags`, the rule that decides whether a hook runs for a set of tags

  A hook's `tags` entries are each a tag expression and the hook runs when any one matches; with none, or only blank ones, it always runs. The CLI reads a hook's model entry with this same function when it decides which features a saved file reaches, so the answer cannot drift from what a run does. It takes anything with an `options.tags` list.

- 0ec77ab44: `onHostEnd(handler)` asks for work that has to wait for the end of what the host runs, not the end of one feature: a root-level `afterAll` that every feature registration adds when a handler is waiting, so a Vitest or Jest test file, a Playwright worker's spec file or the standalone run runs it after its last test. The suite tree uses it to end the worker and run scopes of its fixtures.
- b21db10d2: `ExecutorRuntime` gains an optional `loadFailure(title, error)`, which reports a feature that could not be loaded as a failure that focus, skip and mode do not apply to. The standalone runtime offers it.
- 65d17ec4a: A scenario that ends pending (a `requires` its environment does not meet, or a pending step) is reported as skipped on Vitest and Playwright, with the reason, where it showed as passed. `ExecutorRuntime` gains an optional `skipCurrentTest`, which the executor calls once the scenario's events are out. Jest has no way to skip a running test and still shows the scenario as passed; the scenario events report it as skipped.
- 9cecf3a62: Scenarios that will not run now emit events. A scenario excluded by the tag filter, excluded while tagged `@skip`, or in skip mode (its own, or its Feature, Rule or Scenario Outline's) emits `scenario.started`, `status.changed` and `scenario.completed` (plus `example.started` and `example.completed` for an outline row) with `metadata.status: "skipped"`, `durationMs: 0` and a `metadata.reason`: `"tag-filter"`, `"skip-tag"` (excluded by the filter and tagged `@skip`) or `"skip-mode"`. No step or hook events are emitted. The host runner still reports these tests as skipped. `feature.started` and `feature.completed` now fire even when every scenario of the feature is skipped. Skipped scenarios are reported by the scenario that runs nearest to them, inside its test, in the order the host runs the tests, once each even when Playwright spreads a feature over workers. A feature where nothing runs is reported while the feature file is collected, because no host runner runs the hooks of a fully skipped suite. `ExecutorRuntime` gains three optional members: `focusRequiresRunnableTest`, which is `true` for a host (Jest) where a `.only` suite of skipped tests focuses nothing, and otherwise lets the executor treat a focused suite whose scenarios are all excluded as focus that makes the host skip the rest, `reportsSkippedFeatures()`, so a host that collects files in several processes reports such a feature once, and `onCollected(callback)`, so a runtime that registers every feature before running any (the standalone runtime) can wait for the events of features where nothing runs, which it reports one feature at a time in registration order, and can report a feature that another feature's `.only` skips entirely. `onCollected` takes an optional second argument naming the feature (`CollectionSource`), so a runtime can say which feature a failed callback belonged to. A skipped scenario counts as reported only once every listener has handled it, so a strict listener that throws while it is reported fails the reporting test again on every retry. Focus (`.only`) is taken into account when choosing which scenario reports a skipped one. A strict listener that throws while a feature where nothing runs is reported produces a warning with the code `AM3102`, since no test can fail.
- 18421bcad: Run each step handler in a step scope. `runInStepScope`, `tryGetStepScope` and the `StepScope` type are exported: code running inside a step can register an end-of-step finalizer that decides the step's outcome, which is how `ensure.soft` failures fail the step with one aggregated error listing all of them. Steps that register nothing behave exactly as before.
- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

- 83dceff75: Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

  Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.

- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- f6a6af76b: Add `world.step.type`: `"context"`, `"action"`, `"outcome"` or `"unknown"`, typed as `StepType`. `step.keyword` is the word
  as written, so it could not say whether an `And` was setup. `And` and `But`, and a language's own words for them, take the
  type of the step before them, counted over the Feature Background, the Rule Background and the scenario's steps; `*` is
  `"unknown"`. It is on the world of a step, `BeforeStep` and `AfterStep`, and on the step metadata the executor gives hooks.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- 1bd3dbe54: feat: add explicit table keys mapping and class/instance table option providers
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

- 9bdf2b6b4: ### @autometa/events

  - Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
  - Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

  ### @autometa/executor

  - `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
  - Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
  - `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
  - Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`

- eba2474dc: An async assertion a hook does not await now fails that hook with `AM5001`, as it does a step. Before, the scenario
  passed, and a standalone run then died after its summary with an uncaught `EnsureError`. This covers every kind of
  hook, `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` included, and a suite tree's `cleanup.add` functions. A
  poll the hook left running stops with it.
  `ensure.soft` in a hook still fails at once.

  Hooks now run in a scope of their own, so `tryGetStepScope()` returns one inside a hook, not only inside a step. The
  scope's new `kind` is `"step"` or `"hook"`, and `ended` says whether it is over.

  The shared state `@autometa/executor/step-scope` is now at version 2. Its owner (`@autometa/executor`) and its reader
  (`@autometa/assertions`) move together: a process that holds copies from before and after this change fails with AM1021,
  instead of an older copy of the assertions taking a hook's scope for a step's and collecting `ensure.soft` failures there.

  In a suite-tree project the report is masked like any other failure: a registered secret in it is hidden, whether the
  forgotten check was in a step, a hook, a cleanup or a fixture's teardown.

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

- e7ac67526: The suite tree's world says where it is and how things went. Every world of feature scope or narrower (steps, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, and the factory of a feature- or scenario-scoped fixture) has `feature: { name, tags, uri }`, read-only, with `uri` relative to the project root and `/` between folders. `scenario.example` is `{ index, values }` for a row of a scenario outline (`index` counts from 0 in its `Examples` table, `values` are the cells by header as written) and is absent otherwise. `step` is `{ text, keyword, line }`: the word as written in the feature file, trimmed (`"And"`, `"*"`, or the language's own), and the 1-based line (for an outline row, the step's line in the outline); step packs have them too. `AfterStep` is told `step.status` (`'passed' | 'failed' | 'skipped' | 'pending'`; a step that called `skip` is `'pending'`) and `step.error`, the value the step threw as it was thrown, and `After` is told `scenario.status` and `scenario.error`: the outcome of the `Before` hooks and the steps, fixed before the first `After` hook runs. `status` and `error` exist only there, in the types and at run time: the union will grow, so compare with `'passed'` and do not list the others. `error` is not redacted in process, even when the step threw a secret: the tree masks a copy of the error for the report, and `log`, `attach` and an error a hook throws still go through the redactor. `AfterStep` already ran after a failed step; a test now covers it. `feature` is a built-in name of the world, so a fixture called `feature` is `AM2511`, as `scenario` and `step` are.

  `@autometa/executor` adds the same facts to the context of a hook: `metadata.step` gains `line` and, in an after-step hook, `error`; `metadata.scenario` gains `example` and, in an after-scenario hook, `status` and `error` (the thrown value, not the report's wrapper). `@autometa/executor` also exports `reportThrown(thrown, reported)` for a host that masks what a step or a hook throws: it tells the executor the value as thrown, so the hooks that run afterwards are given it, while the error that leaves the step stays the masked one. `@autometa/env`'s `redactError(error, { copy: true })` masks copies of the errors in the value and leaves the ones it was given as they were (without it an error is masked in place, as before). `@autometa/project` passes the feature's name, tags and uri to the tree's executor when it builds a feature's environment, and `feature` is required on the request: the world reads the feature from nowhere else.

  **Breaking:** `feature` is now required on `EnvironmentRequest` (`@autometa/suite-tree`) and `TreeEnvironmentRequest` (`@autometa/project`). Code that builds a tree environment request itself must pass `feature: { name, tags, uri }`.

### Patch Changes

- c49c8c8c0: After hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`) now all run even when an earlier After hook throws. Errors are aggregated and rethrown after every hook has run; Before hooks remain fail-fast. Scope worlds are also disposed when a feature, rule or outline teardown hook fails.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 89999cbd2: A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 8ededb1ed: Drops what 1.0 does not need.

  `@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

  Dependencies a package listed and never imported are gone, so a project installs less:

  - `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
  - `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
  - `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
  - `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
  - `@autometa/http`: `url-join-ts`.
  - `@autometa/runner`: `tslib`, which only its type-check needs, is a development dependency.

  Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.

- 92575f131: Publish `attach` and `tryGetAttachmentContext` on `globalThis` (`__AUTOMETA_EXECUTOR_ATTACH_API__`), next to the attachment context storage that was already there. A package that must not depend on the executor, such as the HTTP ledger in `@autometa/http`, uses it to attach a record to the running step. No change to the executor's exports.
- 53fa9cae8: `attach()` records nothing once its step or hook has ended, even from a handler that kept running after a timeout. A failing hook's `durationMs` is measured when the handler settles, before `onError` listeners run. New export: `createAttachmentScope`.

  A failing step's `durationMs` is likewise measured before `onError` listeners run.

- 98d48189e: A step whose parameter transforms include an async one that rejects, followed by one that throws, now fails with the thrown error and nothing else. Before, the async transform's rejection went unhandled and Node 22 ended the whole run.
- 018f686e4: `feature.started` and `feature.completed` events (and everything else carrying the feature ref) now include the feature file `uri`.
- 2b75f8c5a: Hooks with the same `order` at the same scope depth now run in the order they appear in the plan (registration order, with a group environment's inherited parent hooks first) instead of being sorted by their id strings. Ids are `hook-<n>` strings, so string comparison ran `hook-10` before `hook-9`, and an inherited root hook could run after a group hook depending on registration timing.
- 8b7d92250: A pending scenario is recognised across two copies of the package. The marker of `ScenarioPendingError` is a registered symbol, so a scenario a suite tree skips is reported as skipped under Playwright's loader, which holds an ES module and a CommonJS copy.
- b745c6a63: A step that times out now runs its step-end finalizers before it fails. Previously the handler was simply abandoned, so an awaited `ensure.eventually` kept polling to its own budget after the step had already failed, and soft failures and un-awaited assertion checks from that step were never reported. The step still fails with the timeout error as the primary error; an error from the finalizers is attached as its `cause`.
- 5eb7f5b3e: One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
- 602da8b46: Enforce `timeout` on individual hooks and steps. A hook or step that does not settle in time now fails with an `ExecutionTimeoutError` that names it (previously these options were stored but ignored and only feature, rule and scenario timeouts applied).
- f46b07b90: Hook `tags` now filter: a hook registered with `options.tags` only runs when the effective tags of the scenario (or of the feature, rule or outline scope for scope-level hooks) match. Each entry is a Cucumber tag expression and entries are combined with OR. Hooks without tags are unaffected. Hook registrations also gain a `.tags(...)` modifier.
- 212793aa2: A retried or repeated scenario starts each attempt with an empty HTTP ledger. `scenarioExchanges()`, `lastHttpResponse(...)` and `ensure.http.last(...)` read the calls of the attempt that is running: before, they also returned the calls of earlier attempts of the same scenario, so a second attempt could match the first attempt's response. The report and OpenAPI coverage are unchanged, and still hold the calls of every attempt. The executor's attachment context gains an optional `attempt` (one object for each attempt) that the ledger keys on; a runner that does not set it keeps the ledger per scenario, as before.

  `ExecutorRuntime` is documented for host authors: `currentTestName()`, `skipCurrentTest()` and `reportOutcome()` are called inside the test's own async context, so a runtime that runs tests at the same time answers from that context. A test pins it.

- 194871e06: Introduce the unified umbrella package `@autometa/autometa` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/autometa` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/autometa` for a simpler DX.

- 8e66873a4: Add the quarantine file, `autometa.quarantine.json` in the project root: the place for a scenario that fails for a known reason, with a `reason`, an `owner`, a `since` day, and optionally `expires`, `issue` and `$schema`. An entry names a scenario by `feature` and `scenario` (and `rule`), or by an `@id:<value>` tag with `id`; `example` narrows an outline to the rows whose named cells equal the given strings. `@autometa/project` reads and matches the file (`parseQuarantine`, `matchQuarantine`, `quarantineFindings` and `holdsFor` from `@autometa/project/pure`; `ProjectModel.quarantine`; `FeatureEntry.quarantine`; a `now` option on `loadProject` and `loadProjectSync`) and reports `AM7001` (the file is invalid: an error, exit `2` from every command that loads the project), `AM7002` (an entry has expired: an error), `AM7003` (an entry matches no scenario: a warning) and `AM7004` (an entry matches more than one scenario, or two entries match one: an error). `autometa verify` fails with exit `4` for `AM7002` and `AM7004`; the preflight of `autometa run` prints them and the run goes on, and `--strict` stops it with `4`. `AM2402` is now the plan warning for a leftover `@failing` or `@fails` tag, with the quarantine entry to write in its place (a warning, `4` under `--strict`), reported by `verify`, `steps` and the preflight; the findings carry `details.entry` in the command documents. A run does not hold a quarantined scenario yet. In `@autometa/executor` the run-time `DeprecationWarning` for those tags is gone.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- e6b5f88c7: A secret no longer reaches the runner, a reporter, the Messages stream or the console through an error that left a step by a road the redaction did not cover. Before, `ensure.soft(...)` in a hard node, a step's `AM5001` and a step that timed out with failures collected were thrown by the step's end-of-step finalizers, after the executor's masking had finished with the handler, so the aggregate (its message, each failure's message, `actual`, `expected`) held the secret as written. Now every error that leaves a step, a hook or a cleanup goes through one rule, `redactError` of `@autometa/env`, at two doors: `redacting(...)` around what the tree runs, and a new step-scope error mapper (`StepScope.mapStepError`, `@autometa/executor`) around what the step ends with, the finalizers' errors included. A mapper that throws fails closed: the step leaves with an error that keeps the original's name and code, a fixed message and nothing else of it.

  `redactError` now walks every field of an error, not a list of them (`message`, `stack`, `cause`, `errors`, `failures` and the `error` each failure keeps, `actual`, `expected`, `label`, the `unawaited` of `AM5001`, the headers of an HTTP client's error, any field an error class adds). A value in a field is copied with the secret masked when it holds one (arrays, plain objects, instances of your own classes, maps, sets and bytes), so what a test still holds is never changed; a value that cannot be copied is replaced by its masked text; anything nested deeper than 64 levels becomes a note. An error is still masked in place, so its identity, class, `name` and `code` stay, and an error that holds a secret where it cannot be written (a frozen one) comes back as a copy with the same prototype; a sealed error is masked in place. A thrown string is masked, and so are the strings in a thrown object. The function does not throw: an error it cannot walk is replaced by one that names the class and the code and holds no message.

  A `message`, `cause` or other reporting field that is a getter (on the error or on its class) is read through the getter and masked; a value in a cycle that holds a secret is copied with the cycle kept, and the original is never returned once a secret was found in it. The same holds for a field read from the error's class or from the error it was made from.

- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- 3dc28696f: The standalone reporter's failure output now shows your own code, and keeps a message in one piece. The code frame under a failed scenario skips every frame inside an Autometa package, in a workspace checkout (`packages/<name>/src`) and in an installed project (`node_modules/@autometa/<name>`, including pnpm's `.pnpm/@autometa+...` folders), on POSIX and Windows paths. Before, an undefined step (AM2101) showed `test-plan-builder.ts` and a missing required env key (AM2524) showed `resolve.ts` as the "Step implementation"; now the first is shown without a code frame, and the second shows the step's definition. An error's whole message, first line and the lines after it, is now printed together before the step list, instead of being split around the failing step row. See the new "Reading a failed scenario" section of the CLI reference.
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- d85bc5a91: A standalone run now takes a promise nobody awaited that rejects, and an error thrown in a callback, instead of ending
  with a raw stack after a passing summary. It fails the run with the new `AM5003`, which says what was rejected or
  thrown, where, and which scenario was running when it surfaced. The summary line counts them (`Errors: 1`), the Messages
  stream ends with `success: false`, and it works with `--workers` too. `RuntimeSummary` gains `lateFailures`.

  A `BeforeRun` hook that throws is written once, under its name, and each scenario it reaches says which hook stopped it;
  before, one process printed the whole error under every scenario. A run in one process now goes the way a run with workers
  does, so the report and the Messages stream are the same whatever the worker count: every `BeforeRun` runs before the
  first feature, and `BeforeRun` and `AfterRun` each raise their hook events once, not once for each feature. A
  `BeforeAll` hook that throws is named in each scenario it fails. A value either hook throws that is not an `Error`, such
  as a string, now fails the scenarios as what it says.

  `behaviour/standalone-run-data`, of `standaloneConformanceProjects`, also has a `BeforeRun` hook that fails.

- 1b12183df: Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

  In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

  `FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.

- f545199e5: Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.
- 444d3d531: A step or an executor hook whose handler never awaits now times out when it finishes over its `timeout`. Before, a synchronous loop that ran past the limit and then returned still passed, because its promise settles in a microtask, before the timer can fire. The handler's outcome is now checked against the clock when it settles, and a step or hook that finished over its limit fails with the same `ExecutionTimeoutError` an async one gets, naming it and its limit. Steps and hooks that finish inside their limit, and those without a limit, are unchanged.
- 202ccae63: Test helpers are no longer published.
- 5c402dae9: `@autometa/events` exports `isStrictListenerFailure(error)` and `STRICT_LISTENER_FAILURE`: the dispatcher marks the error a strict listener throws, where it rethrows it, without replacing it (a thrown primitive or a frozen error is wrapped in an `Error` that carries it as `cause`). The executor uses it, so a strict listener that rejects on any event (step, hook, scenario or error) fails the host's test with its own error, is not retried, and is never held by a quarantine entry.
- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [b6538bcf7]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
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
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [fad9ab442]
- Updated dependencies [018f686e4]
- Updated dependencies [605c0fbe2]
- Updated dependencies [4705c95d1]
- Updated dependencies [83e7efb78]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [8e582d99e]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [e5c286b09]
- Updated dependencies [51411ed5f]
- Updated dependencies [f46b07b90]
- Updated dependencies [3cfb52105]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [194871e06]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [974cb1bfa]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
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
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [523a84ffd]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [543dfc693]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [0066796c6]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [3e5950326]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [f6871287f]
- Updated dependencies [7358725fd]
- Updated dependencies [71334e0a8]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/events@1.0.0
  - @autometa/config@1.0.0
  - @autometa/project@1.0.0
  - @autometa/scopes@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0
  - @autometa/test-builder@1.0.0

## 1.0.0-rc.6

### Major Changes

- 30858f253: refactor(errors)!: the descriptive `AUTOMETA_*` codes become `AM` codes (D-115)

  There is one family of codes now. Each descriptive code took the number the error-code reference had planned for it, and the warnings keep their text:

  | Old code                                                           | New code                          | Package     |
  | ------------------------------------------------------------------ | --------------------------------- | ----------- |
  | `AUTOMETA_INVALID_DURATION`                                        | `AM1007`                          | executor    |
  | `AUTOMETA_DEPRECATED_TAG_FAILING`, `AUTOMETA_DEPRECATED_TAG_FAILS` | `AM2402` (one code for both tags) | executor    |
  | `AUTOMETA_LISTENER_FAILED`                                         | `AM3101`                          | events      |
  | `AUTOMETA_SKIPPED_EVENTS_FAILED`                                   | `AM3102`                          | executor    |
  | `AUTOMETA_COLLECTION_REPORT_FAILED`                                | `AM3103`                          | cli         |
  | `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`                             | `AM3105`                          | messages    |
  | `AUTOMETA_MESSAGES_FINISH_FAILED`                                  | `AM3106`                          | messages    |
  | `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET`                        | `AM3201`                          | dto-builder |
  | `AUTOMETA_DTO_DECORATOR_METADATA_MISSING`                          | `AM3202`                          | dto-builder |

  Breaking:

  - A suite that matches an old code (`error.code`, the `code` of a Node warning, the text of a warning) matches the new one. The exported constants (`LISTENER_FAILED_WARNING_CODE`, `SKIPPED_EVENTS_FAILED_CODE`, `COLLECTION_REPORT_FAILED_CODE`, `FEATURE_UNREADABLE_WARNING_CODE`, `FINISH_FAILED_WARNING_CODE`) hold the new codes. The old sections stay in the error-code reference as retired, each pointing at its new code.
  - `InvalidDurationError` (executor) and `DtoDecoratorError` (dto-builder) extend `DiagnosticError`, so they are no longer `TypeError`s, and their messages start with the code: `AM1007: Timeout "30sec" ... is not a duration`, `AM3201: DTO default decorators ...`. Catch them with `isDiagnosticError` and `error.code`, or `instanceof` the class. `@autometa/dto-builder` depends on `@autometa/errors` now.
  - `AM4416` and `AM4417` (config, project) are `DiagnosticError`s with exit code 2: the message is `AM4416: openapi.specs.a has no "source". ...` where it was `AM4416 openapi.specs.a has no "source". ...`, and the CLI prints `AM4416 error: ...` and the `See` line.

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 0e8b4e84f: Add the `@autometa/executor/internal` subpath, which is not public API and carries no semver promise. `createStepArgumentMatcher` and the `StepArgumentMatcher` type moved there from the package root, so the public API does not grow just for the CLI's `verify`. Import them from `@autometa/executor/internal` if you must; they may change in any release.
- 3a2d744f7: **Breaking** (D-63): hooks of equal `order` and equal scope depth break the tie by registration order for `Before*` hooks and by the reverse of it for `After*` hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`), so teardown unwinds setup under the standalone runtime, Vitest, Jest and Playwright. An explicit `order` is unchanged: lower first for `Before*`, higher first for `After*`. To keep the old sequence, give the hooks explicit `order` values.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 459a7f7b8: Remove the `failing` mode. `@failing` and `@fails` are plain tags: a scenario that carries one runs and reports what it does, and a failure fails the run. Before, they inverted the result, so a broken scenario looked green.

  - `@autometa/scopes`: `"failing"` leaves `ExecutionMode`, and `.failing` leaves `Scenario`, `Feature`, `Rule`, steps and hooks in the scopes DSL (`ExecutableScopeFn`, `StepDsl`). Calling `.failing(...)` is now a type error and a `TypeError` at run time.
  - `@autometa/runner`: the same `.failing` variant leaves the runner's step and hook DSLs.
  - `@autometa/executor`: `resolveModeFromTags` no longer maps `@failing` or `@fails` to a mode, so `resolveModeFromTags("default", ["@failing"])` is `"default"`. `TestFn` has no `failing` or `fails`, and `selectTestByMode` has no `"failing"` case; the wrapping that made a failing scenario pass is deleted. `ModeTagOrigin` and the `origin` argument are kept and unused.
  - `@autometa/vitest-executor`: the runtime no longer forwards Vitest's `test.fails` and `test.failing`.
  - `@autometa/project`: the plan's `AM2402` warning for a leftover `@failing` or `@fails` tag now says the tag does nothing since 1.0, and shows the quarantine entry to write. Its code and exit codes are unchanged.

  Migrate each tag to an entry in `autometa.quarantine.json` with a reason, an owner and the day it began, and write `.failing(...)` as the plain form. See the migration guide, "`@failing`, `@fails` and `.failing` become quarantine entries".

- 7c36d9be7: `getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.
- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 7fceebdc9: Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.
- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

- f8bfa32bc: **A scenario tagged `@skip` no longer runs.** A scenario, rule or feature tagged `@skip` is now reported as skipped, with the reason `skip-tag`, on the standalone runtime, Vitest, Jest and Playwright. If your project uses `@skip` for something else, those scenarios stop running: set `test.skipTag` to another tag expression, or to `""` to turn the rule off.

  `test.skipTag` is a new key, `"@skip"` by default. It applies after the selection, so `--tags @skip` does not run those scenarios either. A scenario the tag filter leaves out keeps the reason `tag-filter`, whether or not it is also tagged `@skip`; `skip-tag` no longer means "left out by a filter and tagged `@skip`".

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

### Minor Changes

- 357705477: Diagnostics and exit codes. These are behaviour changes on the RC line, which is why the bump is minor and not patch.

  - **Invalid `--tags` expression (AM1206).** An expression that does not parse used to let the raw `@cucumber/tag-expressions` error escape (for `"@a and"` or `"not"`, only `empty stack`) and the CLI exited 1. It is now a coded `AM1206` error that quotes the expression, names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or a hook's `tags`), and hints at a dangling operator. The CLI checks the expression before starting any runner and exits 2. `@autometa/project` and `@autometa/executor` throw the new `TagExpressionError`, so the Vitest plugin, Jest transformer and Playwright loader print the same message. `@autometa/executor` now depends on `@autometa/project`.
  - **Exit codes.** A usage error from the argument parser (an unknown option, a missing argument) now exits 2 (was 1). A step or support file that throws or fails to compile while loading in the standalone runtime now exits 3 (was 1), reported as `AM1109` with the files being loaded. Failed scenarios still exit 1. When a native runner (Vitest, Jest, Playwright) exits non-zero, `autometa run` now exits with the runner's own code, and a runner killed by a signal gives 128 plus the signal number (130 for Ctrl+C); before, the signal case reported success. Scripts that test for exactly `1` should test for non-zero. The error-code registry's exit-code table says which codes are returned now.
  - **After-step hook errors.** When a step handler and an `AfterStep` hook both fail, the handler's error stays the primary failure and the hook's error is attached, with both messages in the message text. The hook's error used to replace the handler's.

- 7fbd41886: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- 6c0c368a1: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 5b1e84a01: Add `world.runtime.getDataTable(options?)` and `world.runtime.requireDataTable(options?)`, which return the current step's table as a `DataTable` from `@autometa/gherkin` (strings, no coercion). `requireDataTable` throws a clear error when the step has no table; neither one clears the table. Pass `{ transpose: true }` to read a vertical key/value table. A standalone `getDataTable(world, options?)` is exported too. The `"matrix"` overloads of `getTable`, `consumeTable` and `requireTable` are marked `@deprecated` in favour of `DataTable#hashesBy()`; they keep working.
- db39610bf: A step whose options declare `table` and/or `docString` now receives them typed, on the world as `world.table` and `world.docString`. The executor reads the feature step's table through its `tableOf(...)`, `tableOf.schema(...)` or `defineTableType(...)` declaration (transposed first when the step sets `transpose: true`), reads the doc string through `docStringOf(...)`, `docStringOf.json(...)` or `defineDocStringType(...)`, and fails the step before its handler runs when either does not fit, with a `StepDataError` (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that names the cell. Cells are parsed by the runner's parameter types, matched as a whole; `string`, `word` and the anonymous type take the text as it is. The table and doc string are removed from the world when the step ends, and a world property of the same name is restored.

  A step that declares nothing is unchanged: `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers work as before. Exports `createCellTypeResolver`, `resolveDeclaredStepData`, `attachDeclaredStepData` and `detachDeclaredStepData`.

- cb26b5ed1: feat(executor): export `hookMatchesTags`, the rule that decides whether a hook runs for a set of tags

  A hook's `tags` entries are each a tag expression and the hook runs when any one matches; with none, or only blank ones, it always runs. The CLI reads a hook's model entry with this same function when it decides which features a saved file reaches, so the answer cannot drift from what a run does. It takes anything with an `options.tags` list.

- 0ec77ab44: `onHostEnd(handler)` asks for work that has to wait for the end of what the host runs, not the end of one feature: a root-level `afterAll` that every feature registration adds when a handler is waiting, so a Vitest or Jest test file, a Playwright worker's spec file or the standalone run runs it after its last test. The suite tree uses it to end the worker and run scopes of its fixtures.
- b21db10d2: `ExecutorRuntime` gains an optional `loadFailure(title, error)`, which reports a feature that could not be loaded as a failure that focus, skip and mode do not apply to. The standalone runtime offers it.
- 65d17ec4a: A scenario that ends pending (a `requires` its environment does not meet, or a pending step) is reported as skipped on Vitest and Playwright, with the reason, where it showed as passed. `ExecutorRuntime` gains an optional `skipCurrentTest`, which the executor calls once the scenario's events are out. Jest has no way to skip a running test and still shows the scenario as passed; the scenario events report it as skipped.
- 9cecf3a62: Scenarios that will not run now emit events. A scenario excluded by the tag filter, excluded while tagged `@skip`, or in skip mode (its own, or its Feature, Rule or Scenario Outline's) emits `scenario.started`, `status.changed` and `scenario.completed` (plus `example.started` and `example.completed` for an outline row) with `metadata.status: "skipped"`, `durationMs: 0` and a `metadata.reason`: `"tag-filter"`, `"skip-tag"` (excluded by the filter and tagged `@skip`) or `"skip-mode"`. No step or hook events are emitted. The host runner still reports these tests as skipped. `feature.started` and `feature.completed` now fire even when every scenario of the feature is skipped. Skipped scenarios are reported by the scenario that runs nearest to them, inside its test, in the order the host runs the tests, once each even when Playwright spreads a feature over workers. A feature where nothing runs is reported while the feature file is collected, because no host runner runs the hooks of a fully skipped suite. `ExecutorRuntime` gains three optional members: `focusRequiresRunnableTest`, which is `true` for a host (Jest) where a `.only` suite of skipped tests focuses nothing, and otherwise lets the executor treat a focused suite whose scenarios are all excluded as focus that makes the host skip the rest, `reportsSkippedFeatures()`, so a host that collects files in several processes reports such a feature once, and `onCollected(callback)`, so a runtime that registers every feature before running any (the standalone runtime) can wait for the events of features where nothing runs, which it reports one feature at a time in registration order, and can report a feature that another feature's `.only` skips entirely. `onCollected` takes an optional second argument naming the feature (`CollectionSource`), so a runtime can say which feature a failed callback belonged to. A skipped scenario counts as reported only once every listener has handled it, so a strict listener that throws while it is reported fails the reporting test again on every retry. Focus (`.only`) is taken into account when choosing which scenario reports a skipped one. A strict listener that throws while a feature where nothing runs is reported produces a warning with the code `AM3102`, since no test can fail.
- 18421bcad: Run each step handler in a step scope. `runInStepScope`, `tryGetStepScope` and the `StepScope` type are exported: code running inside a step can register an end-of-step finalizer that decides the step's outcome, which is how `ensure.soft` failures fail the step with one aggregated error listing all of them. Steps that register nothing behave exactly as before.
- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

- 83dceff75: Under Playwright a scenario is a tree of steps, not one opaque test. The executor's runtime gains two optional members, `step(host, body)` and `skippedStep(host)`, and runs each Gherkin step (with its `BeforeStep` and `AfterStep` hooks), each hook of any kind and each retry after the first inside them; a runtime without them runs as before. The Playwright runtime shows a step as a `test.step` located at its line in the feature, a hook as a `test.step` at its source, and a step that did not run as a skipped one, so the HTML report and the trace viewer show the Gherkin. A step that ends the scenario pending is skipped, not failed. A user attachment is filed under its step, a step's `log` entries are one `log` attachment, and the scenario's view travels with the test as an attachment named `_autometa-scenario`, which Playwright's own reports leave out.

  Breaking: `@autometa/playwright-executor` and `@autometa/playwright-loader` need `@playwright/test` `^1.51.0` (was `^1.40.0`), for `location` on `test.step`, `test.step.skip` and the step's own `skip`.

- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- f6a6af76b: Add `world.step.type`: `"context"`, `"action"`, `"outcome"` or `"unknown"`, typed as `StepType`. `step.keyword` is the word
  as written, so it could not say whether an `And` was setup. `And` and `But`, and a language's own words for them, take the
  type of the step before them, counted over the Feature Background, the Rule Background and the scenario's steps; `*` is
  `"unknown"`. It is on the world of a step, `BeforeStep` and `AfterStep`, and on the step metadata the executor gives hooks.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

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

- eba2474dc: An async assertion a hook does not await now fails that hook with `AM5001`, as it does a step. Before, the scenario
  passed, and a standalone run then died after its summary with an uncaught `EnsureError`. This covers every kind of
  hook, `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` included, and a suite tree's `cleanup.add` functions. A
  poll the hook left running stops with it.
  `ensure.soft` in a hook still fails at once.

  Hooks now run in a scope of their own, so `tryGetStepScope()` returns one inside a hook, not only inside a step. The
  scope's new `kind` is `"step"` or `"hook"`, and `ended` says whether it is over.

  The shared state `@autometa/executor/step-scope` is now at version 2. Its owner (`@autometa/executor`) and its reader
  (`@autometa/assertions`) move together: a process that holds copies from before and after this change fails with AM1021,
  instead of an older copy of the assertions taking a hook's scope for a step's and collecting `ensure.soft` failures there.

  In a suite-tree project the report is masked like any other failure: a registered secret in it is hidden, whether the
  forgotten check was in a step, a hook, a cleanup or a fixture's teardown.

- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

- e7ac67526: The suite tree's world says where it is and how things went. Every world of feature scope or narrower (steps, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, and the factory of a feature- or scenario-scoped fixture) has `feature: { name, tags, uri }`, read-only, with `uri` relative to the project root and `/` between folders. `scenario.example` is `{ index, values }` for a row of a scenario outline (`index` counts from 0 in its `Examples` table, `values` are the cells by header as written) and is absent otherwise. `step` is `{ text, keyword, line }`: the word as written in the feature file, trimmed (`"And"`, `"*"`, or the language's own), and the 1-based line (for an outline row, the step's line in the outline); step packs have them too. `AfterStep` is told `step.status` (`'passed' | 'failed' | 'skipped' | 'pending'`; a step that called `skip` is `'pending'`) and `step.error`, the value the step threw as it was thrown, and `After` is told `scenario.status` and `scenario.error`: the outcome of the `Before` hooks and the steps, fixed before the first `After` hook runs. `status` and `error` exist only there, in the types and at run time: the union will grow, so compare with `'passed'` and do not list the others. `error` is not redacted in process, even when the step threw a secret: the tree masks a copy of the error for the report, and `log`, `attach` and an error a hook throws still go through the redactor. `AfterStep` already ran after a failed step; a test now covers it. `feature` is a built-in name of the world, so a fixture called `feature` is `AM2511`, as `scenario` and `step` are.

  `@autometa/executor` adds the same facts to the context of a hook: `metadata.step` gains `line` and, in an after-step hook, `error`; `metadata.scenario` gains `example` and, in an after-scenario hook, `status` and `error` (the thrown value, not the report's wrapper). `@autometa/executor` also exports `reportThrown(thrown, reported)` for a host that masks what a step or a hook throws: it tells the executor the value as thrown, so the hooks that run afterwards are given it, while the error that leaves the step stays the masked one. `@autometa/env`'s `redactError(error, { copy: true })` masks copies of the errors in the value and leaves the ones it was given as they were (without it an error is masked in place, as before). `@autometa/project` passes the feature's name, tags and uri to the tree's executor when it builds a feature's environment, and `feature` is required on the request: the world reads the feature from nowhere else.

  **Breaking:** `feature` is now required on `EnvironmentRequest` (`@autometa/suite-tree`) and `TreeEnvironmentRequest` (`@autometa/project`). Code that builds a tree environment request itself must pass `feature: { name, tags, uri }`.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 89999cbd2: A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 8ededb1ed: Drops what 1.0 does not need.

  `@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

  Dependencies a package listed and never imported are gone, so a project installs less:

  - `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
  - `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
  - `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
  - `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
  - `@autometa/http`: `url-join-ts`.
  - `@autometa/runner`: `tslib`, which only its type-check needs, is a development dependency.

  Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.

- 92575f131: Publish `attach` and `tryGetAttachmentContext` on `globalThis` (`__AUTOMETA_EXECUTOR_ATTACH_API__`), next to the attachment context storage that was already there. A package that must not depend on the executor, such as the HTTP ledger in `@autometa/http`, uses it to attach a record to the running step. No change to the executor's exports.
- 53fa9cae8: `attach()` records nothing once its step or hook has ended, even from a handler that kept running after a timeout. A failing hook's `durationMs` is measured when the handler settles, before `onError` listeners run. New export: `createAttachmentScope`.

  A failing step's `durationMs` is likewise measured before `onError` listeners run.

- 98d48189e: A step whose parameter transforms include an async one that rejects, followed by one that throws, now fails with the thrown error and nothing else. Before, the async transform's rejection went unhandled and Node 22 ended the whole run.
- 018f686e4: `feature.started` and `feature.completed` events (and everything else carrying the feature ref) now include the feature file `uri`.
- 8b7d92250: A pending scenario is recognised across two copies of the package. The marker of `ScenarioPendingError` is a registered symbol, so a scenario a suite tree skips is reported as skipped under Playwright's loader, which holds an ES module and a CommonJS copy.
- b745c6a63: A step that times out now runs its step-end finalizers before it fails. Previously the handler was simply abandoned, so an awaited `ensure.eventually` kept polling to its own budget after the step had already failed, and soft failures and un-awaited assertion checks from that step were never reported. The step still fails with the timeout error as the primary error; an error from the finalizers is attached as its `cause`.
- 5eb7f5b3e: One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
- 212793aa2: A retried or repeated scenario starts each attempt with an empty HTTP ledger. `scenarioExchanges()`, `lastHttpResponse(...)` and `ensure.http.last(...)` read the calls of the attempt that is running: before, they also returned the calls of earlier attempts of the same scenario, so a second attempt could match the first attempt's response. The report and OpenAPI coverage are unchanged, and still hold the calls of every attempt. The executor's attachment context gains an optional `attempt` (one object for each attempt) that the ledger keys on; a runner that does not set it keeps the ledger per scenario, as before.

  `ExecutorRuntime` is documented for host authors: `currentTestName()`, `skipCurrentTest()` and `reportOutcome()` are called inside the test's own async context, so a runtime that runs tests at the same time answers from that context. A test pins it.

- 8e66873a4: Add the quarantine file, `autometa.quarantine.json` in the project root: the place for a scenario that fails for a known reason, with a `reason`, an `owner`, a `since` day, and optionally `expires`, `issue` and `$schema`. An entry names a scenario by `feature` and `scenario` (and `rule`), or by an `@id:<value>` tag with `id`; `example` narrows an outline to the rows whose named cells equal the given strings. `@autometa/project` reads and matches the file (`parseQuarantine`, `matchQuarantine`, `quarantineFindings` and `holdsFor` from `@autometa/project/pure`; `ProjectModel.quarantine`; `FeatureEntry.quarantine`; a `now` option on `loadProject` and `loadProjectSync`) and reports `AM7001` (the file is invalid: an error, exit `2` from every command that loads the project), `AM7002` (an entry has expired: an error), `AM7003` (an entry matches no scenario: a warning) and `AM7004` (an entry matches more than one scenario, or two entries match one: an error). `autometa verify` fails with exit `4` for `AM7002` and `AM7004`; the preflight of `autometa run` prints them and the run goes on, and `--strict` stops it with `4`. `AM2402` is now the plan warning for a leftover `@failing` or `@fails` tag, with the quarantine entry to write in its place (a warning, `4` under `--strict`), reported by `verify`, `steps` and the preflight; the findings carry `details.entry` in the command documents. A run does not hold a quarantined scenario yet. In `@autometa/executor` the run-time `DeprecationWarning` for those tags is gone.
- e6b5f88c7: A secret no longer reaches the runner, a reporter, the Messages stream or the console through an error that left a step by a road the redaction did not cover. Before, `ensure.soft(...)` in a hard node, a step's `AM5001` and a step that timed out with failures collected were thrown by the step's end-of-step finalizers, after the executor's masking had finished with the handler, so the aggregate (its message, each failure's message, `actual`, `expected`) held the secret as written. Now every error that leaves a step, a hook or a cleanup goes through one rule, `redactError` of `@autometa/env`, at two doors: `redacting(...)` around what the tree runs, and a new step-scope error mapper (`StepScope.mapStepError`, `@autometa/executor`) around what the step ends with, the finalizers' errors included. A mapper that throws fails closed: the step leaves with an error that keeps the original's name and code, a fixed message and nothing else of it.

  `redactError` now walks every field of an error, not a list of them (`message`, `stack`, `cause`, `errors`, `failures` and the `error` each failure keeps, `actual`, `expected`, `label`, the `unawaited` of `AM5001`, the headers of an HTTP client's error, any field an error class adds). A value in a field is copied with the secret masked when it holds one (arrays, plain objects, instances of your own classes, maps, sets and bytes), so what a test still holds is never changed; a value that cannot be copied is replaced by its masked text; anything nested deeper than 64 levels becomes a note. An error is still masked in place, so its identity, class, `name` and `code` stay, and an error that holds a secret where it cannot be written (a frozen one) comes back as a copy with the same prototype; a sealed error is masked in place. A thrown string is masked, and so are the strings in a thrown object. The function does not throw: an error it cannot walk is replaced by one that names the class and the code and holds no message.

  A `message`, `cause` or other reporting field that is a getter (on the error or on its class) is read through the getter and masked; a value in a cycle that holds a secret is copied with the cycle kept, and the original is never returned once a secret was found in it. The same holds for a field read from the error's class or from the error it was made from.

- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- 3dc28696f: The standalone reporter's failure output now shows your own code, and keeps a message in one piece. The code frame under a failed scenario skips every frame inside an Autometa package, in a workspace checkout (`packages/<name>/src`) and in an installed project (`node_modules/@autometa/<name>`, including pnpm's `.pnpm/@autometa+...` folders), on POSIX and Windows paths. Before, an undefined step (AM2101) showed `test-plan-builder.ts` and a missing required env key (AM2524) showed `resolve.ts` as the "Step implementation"; now the first is shown without a code frame, and the second shows the step's definition. An error's whole message, first line and the lines after it, is now printed together before the step list, instead of being split around the failing step row. See the new "Reading a failed scenario" section of the CLI reference.
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- d85bc5a91: A standalone run now takes a promise nobody awaited that rejects, and an error thrown in a callback, instead of ending
  with a raw stack after a passing summary. It fails the run with the new `AM5003`, which says what was rejected or
  thrown, where, and which scenario was running when it surfaced. The summary line counts them (`Errors: 1`), the Messages
  stream ends with `success: false`, and it works with `--workers` too. `RuntimeSummary` gains `lateFailures`.

  A `BeforeRun` hook that throws is written once, under its name, and each scenario it reaches says which hook stopped it;
  before, one process printed the whole error under every scenario. A run in one process now goes the way a run with workers
  does, so the report and the Messages stream are the same whatever the worker count: every `BeforeRun` runs before the
  first feature, and `BeforeRun` and `AfterRun` each raise their hook events once, not once for each feature. A
  `BeforeAll` hook that throws is named in each scenario it fails. A value either hook throws that is not an `Error`, such
  as a string, now fails the scenarios as what it says.

  `behaviour/standalone-run-data`, of `standaloneConformanceProjects`, also has a `BeforeRun` hook that fails.

- 1b12183df: Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

  In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

  `FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.

- f545199e5: Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.
- 444d3d531: A step or an executor hook whose handler never awaits now times out when it finishes over its `timeout`. Before, a synchronous loop that ran past the limit and then returned still passed, because its promise settles in a microtask, before the timer can fire. The handler's outcome is now checked against the clock when it settles, and a step or hook that finished over its limit fails with the same `ExecutionTimeoutError` an async one gets, naming it and its limit. Steps and hooks that finish inside their limit, and those without a limit, are unchanged.
- 202ccae63: Test helpers are no longer published.
- 5c402dae9: `@autometa/events` exports `isStrictListenerFailure(error)` and `STRICT_LISTENER_FAILURE`: the dispatcher marks the error a strict listener throws, where it rethrows it, without replacing it (a thrown primitive or a frozen error is wrapped in an `Error` that carries it as `cause`). The executor uses it, so a strict listener that rejects on any event (step, hook, scenario or error) fails the host's test with its own error, is not retried, and is never held by a quarantine entry.
- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [051d8e0bb]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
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
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [fad9ab442]
- Updated dependencies [018f686e4]
- Updated dependencies [605c0fbe2]
- Updated dependencies [4705c95d1]
- Updated dependencies [83e7efb78]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [8e582d99e]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [ad763bd5f]
- Updated dependencies [0a982efbd]
- Updated dependencies [51411ed5f]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [a7cb693f1]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [974cb1bfa]
- Updated dependencies [68e4c4abb]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [d5f63bf24]
- Updated dependencies [4402c7a3b]
- Updated dependencies [4c2efd592]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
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
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [523a84ffd]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [0066796c6]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [3e5950326]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/events@1.0.0-rc.5
  - @autometa/config@1.0.0-rc.5
  - @autometa/project@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.5

## 1.0.0-rc.5

### Minor Changes

- 3e86a3ca: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 9bdf2b6b: ### @autometa/events

  - Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
  - Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

  ### @autometa/executor

  - `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
  - Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
  - `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
  - Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`

### Patch Changes

- c49c8c8c: After hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`) now all run even when an earlier After hook throws. Errors are aggregated and rethrown after every hook has run; Before hooks remain fail-fast. Scope worlds are also disposed when a feature, rule or outline teardown hook fails.
- 2b75f8c5: Hooks with the same `order` at the same scope depth now run in the order they appear in the plan (registration order, with a group environment's inherited parent hooks first) instead of being sorted by their id strings. Ids are `hook-<n>` strings, so string comparison ran `hook-10` before `hook-9`, and an inherited root hook could run after a group hook depending on registration timing.
- 602da8b4: Enforce `timeout` on individual hooks and steps. A hook or step that does not settle in time now fails with an `ExecutionTimeoutError` that names it (previously these options were stored but ignored and only feature, rule and scenario timeouts applied).
- f46b07b9: Hook `tags` now filter: a hook registered with `options.tags` only runs when the effective tags of the scenario (or of the feature, rule or outline scope for scope-level hooks) match. Each entry is a Cucumber tag expression and entries are combined with OR. Hooks without tags are unaffected. Hook registrations also gain a `.tags(...)` modifier.
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [f46b07b9]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [9bdf2b6b]
  - @autometa/test-builder@1.0.0-rc.4
  - @autometa/config@1.0.0-rc.4
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/events@1.0.0-rc.4

## 1.0.0-rc.4

### Patch Changes

- Updated dependencies [e5c286b0]
- Updated dependencies [7358725f]
  - @autometa/config@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.3

## 1.0.0-rc.3

### Patch Changes

- Updated dependencies [76a45c2b]
- Updated dependencies [543dfc69]
  - @autometa/events@1.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- 1bd3dbe5: feat: add explicit table keys mapping and class/instance table option providers

### Patch Changes

- 194871e0: Introduce the unified umbrella package `@autometa/core` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/core` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/core` for a simpler DX.

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/errors@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/events@1.0.0-rc.2
  - @autometa/test-builder@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/errors@1.0.0-rc.1
  - @autometa/events@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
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
  - @autometa/errors@1.0.0-rc.0
  - @autometa/events@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0
  - @autometa/test-builder@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. This package replaces the legacy executor internals and starts fresh at v1.0.0-rc.0.
