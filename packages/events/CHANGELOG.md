# @autometa/events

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

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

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

### Minor Changes

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 76a45c2bb: ### @autometa/events

  - Add `currentScope`, `docstring`, and `table` fields to `EventEnvelope` for richer listener context
  - `currentScope: ExecutionScope` is derived from the event type (feature, scenario, step, etc.)
  - `docstring?: EnvelopeDocstring` contains the step's docstring content and optional mediaType
  - `table?: readonly (readonly string[])[]` contains the step's data table as a 2D array
  - Refactor `EventDispatcher.dispatch()` to accept `DispatchContext` instead of a plain tags array

  ### @autometa/testrail-cucumber

  - Add `login` command to store TestRail credentials securely on the user's device
  - Add `logout` command to remove stored credentials
  - Add `set-url` command to update the stored URL without re-entering credentials
  - Add `set-project` command to update the default project ID without re-entering credentials
  - Stored credentials are used automatically when CLI flags are omitted

- 6c0c368a1: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 018f686e4: `registerTestListener` now calls every handler (including `onEvent`) with the listener as `this`. Class-based listeners with private fields and instance state work without `@Bind` or manual binding.
- 448016fa7: Listeners are isolated. A listener that throws, or rejects, no longer fails the hook or test that emitted the event, and the listeners after it still run. The first failure of each listener is reported once as a `process` warning with the code `AM3101` (it names the listener, the event type and the error message), and every failure is published as an `error` event with `phase: "runner"` and `metadata.source: "listener"`. A failing `onError` listener is only warned about, so it cannot loop. `registerTestListener(listener, { strict: true })` opts a listener back in to failing the run: its errors propagate as before. `registerTestListener` also takes a `name` for the warning (it defaults to the listener's constructor name). Raw `dispatcher.subscribe` subscribers are isolated the same way and take the same `strict` and `name` options as a third argument. Add `reason` (`"tag-filter" | "skip-tag" | "skip-mode"`) to `ScenarioEventMetadata`, set on scenarios the executor skips without running them.
- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 543dfc693: bug fixes in testrails, default interactive mode, better write backs and config
- 5c402dae9: `@autometa/events` exports `isStrictListenerFailure(error)` and `STRICT_LISTENER_FAILURE`: the dispatcher marks the error a strict listener throws, where it rethrows it, without replacing it (a thrown primitive or a frozen error is wrapped in an `Error` that carries it as `cause`). The executor uses it, so a strict listener that rejects on any event (step, hook, scenario or error) fails the host's test with its own error, is not retried, and is never held by a quarantine entry.
- 9bdf2b6b4: ### @autometa/events

  - Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
  - Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

  ### @autometa/executor

  - `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
  - Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
  - `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
  - Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- 71334e0a8: The public API now explains itself in the editor: every export and public member of these packages has a summary, functions and the methods you call have an example that is type-checked against the source, and options say what they default to. Comments that described the behaviour wrongly are corrected. Comments only: nothing behaves differently.
- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [feb820939]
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
- Updated dependencies [e5f6e57b2]
- Updated dependencies [99c5a2a6d]
- Updated dependencies [194871e06]
- Updated dependencies [606deadc7]
- Updated dependencies [c341ae79b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [202ccae63]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0
  - @autometa/injection@1.0.0

## 1.0.0-rc.5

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

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

- f8bfa32bc: **A scenario tagged `@skip` no longer runs.** A scenario, rule or feature tagged `@skip` is now reported as skipped, with the reason `skip-tag`, on the standalone runtime, Vitest, Jest and Playwright. If your project uses `@skip` for something else, those scenarios stop running: set `test.skipTag` to another tag expression, or to `""` to turn the rule off.

  `test.skipTag` is a new key, `"@skip"` by default. It applies after the selection, so `--tags @skip` does not run those scenarios either. A scenario the tag filter leaves out keeps the reason `tag-filter`, whether or not it is also tagged `@skip`; `skip-tag` no longer means "left out by a filter and tagged `@skip`".

### Minor Changes

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 6c0c368a1: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 018f686e4: `registerTestListener` now calls every handler (including `onEvent`) with the listener as `this`. Class-based listeners with private fields and instance state work without `@Bind` or manual binding.
- 448016fa7: Listeners are isolated. A listener that throws, or rejects, no longer fails the hook or test that emitted the event, and the listeners after it still run. The first failure of each listener is reported once as a `process` warning with the code `AM3101` (it names the listener, the event type and the error message), and every failure is published as an `error` event with `phase: "runner"` and `metadata.source: "listener"`. A failing `onError` listener is only warned about, so it cannot loop. `registerTestListener(listener, { strict: true })` opts a listener back in to failing the run: its errors propagate as before. `registerTestListener` also takes a `name` for the warning (it defaults to the listener's constructor name). Raw `dispatcher.subscribe` subscribers are isolated the same way and take the same `strict` and `name` options as a third argument. Add `reason` (`"tag-filter" | "skip-tag" | "skip-mode"`) to `ScenarioEventMetadata`, set on scenarios the executor skips without running them.
- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 5c402dae9: `@autometa/events` exports `isStrictListenerFailure(error)` and `STRICT_LISTENER_FAILURE`: the dispatcher marks the error a strict listener throws, where it rethrows it, without replacing it (a thrown primitive or a frozen error is wrapped in an `Error` that carries it as `cause`). The executor uses it, so a strict listener that rejects on any event (step, hook, scenario or error) fails the host's test with its own error, is not retried, and is never held by a quarantine entry.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- 71334e0a8: The public API now explains itself in the editor: every export and public member of these packages has a summary, functions and the methods you call have an example that is type-checked against the source, and options say what they default to. Comments that described the behaviour wrongly are corrected. Comments only: nothing behaves differently.
- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [feb820939]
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
- Updated dependencies [e5f6e57b2]
- Updated dependencies [99c5a2a6d]
- Updated dependencies [606deadc7]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [202ccae63]
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
- Updated dependencies [a70fb8723]
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/injection@1.0.0-rc.3

## 1.0.0-rc.4

### Minor Changes

- 9bdf2b6b: ### @autometa/events

  - Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
  - Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

  ### @autometa/executor

  - `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
  - Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
  - `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
  - Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`

## 1.0.0-rc.3

### Minor Changes

- 76a45c2b: ### @autometa/events

  - Add `currentScope`, `docstring`, and `table` fields to `EventEnvelope` for richer listener context
  - `currentScope: ExecutionScope` is derived from the event type (feature, scenario, step, etc.)
  - `docstring?: EnvelopeDocstring` contains the step's docstring content and optional mediaType
  - `table?: readonly (readonly string[])[]` contains the step's data table as a 2D array
  - Refactor `EventDispatcher.dispatch()` to accept `DispatchContext` instead of a plain tags array

  ### @autometa/testrail-cucumber

  - Add `login` command to store TestRail credentials securely on the user's device
  - Add `logout` command to remove stored credentials
  - Add `set-url` command to update the stored URL without re-entering credentials
  - Add `set-project` command to update the default project ID without re-entering credentials
  - Stored credentials are used automatically when CLI flags are omitted

- 543dfc69: bug fixes in testrails, default interactive mode, better write backs and config

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [194871e0]
- Updated dependencies [1bd3dbe5]
  - @autometa/injection@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/injection@1.0.0-rc.1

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
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/injection@1.0.0-rc.0

## 0.3.2

### Patch Changes

- @autometa/gherkin@0.7.2

## 0.3.1

### Patch Changes

- @autometa/gherkin@0.7.1

## 0.3.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/gherkin@0.7.0

## 0.2.27

### Patch Changes

- Updated dependencies [205ee3b]
  - @autometa/gherkin@0.6.15

## 0.2.26

### Patch Changes

- Updated dependencies [6e2203c]
  - @autometa/gherkin@0.6.14

## 0.2.25

### Patch Changes

- Updated dependencies [bf6e5dd]
  - @autometa/gherkin@0.6.13

## 0.2.24

### Patch Changes

- Updated dependencies [c9cc41c]
  - @autometa/gherkin@0.6.12

## 0.2.23

### Patch Changes

- Updated dependencies [be770fc]
  - @autometa/gherkin@0.6.11

## 0.2.22

### Patch Changes

- Updated dependencies [51ad241]
  - @autometa/gherkin@0.6.10

## 0.2.21

### Patch Changes

- @autometa/gherkin@0.6.9

## 0.2.20

### Patch Changes

- @autometa/gherkin@0.6.8

## 0.2.19

### Patch Changes

- @autometa/gherkin@0.6.7

## 0.2.18

### Patch Changes

- @autometa/gherkin@0.6.6

## 0.2.17

### Patch Changes

- @autometa/gherkin@0.6.5

## 0.2.16

### Patch Changes

- @autometa/gherkin@0.6.4

## 0.2.15

### Patch Changes

- Updated dependencies
  - @autometa/gherkin@0.6.3

## 0.2.14

### Patch Changes

- @autometa/gherkin@0.6.2

## 0.2.13

### Patch Changes

- @autometa/gherkin@0.6.1

## 0.2.12

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/gherkin@0.6.0

## 0.2.11

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/gherkin@0.5.8

## 0.2.10

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/gherkin@0.5.7

## 0.2.9

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/gherkin@0.5.6

## 0.2.8

### Patch Changes

- @autometa/gherkin@0.5.5

## 0.2.7

### Patch Changes

- Updated dependencies [6fe8f64]
  - @autometa/gherkin@0.5.4

## 0.2.6

### Patch Changes

- Updated dependencies [b5ce008]
  - @autometa/errors@0.2.0
  - @autometa/gherkin@0.5.3

## 0.2.5

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/gherkin@0.5.2
  - @autometa/errors@0.1.4

## 0.2.4

### Patch Changes

- Updated dependencies [4b796f8]
  - @autometa/gherkin@0.5.1

## 0.2.3

### Patch Changes

- Updated dependencies [329c6b8]
  - @autometa/gherkin@0.5.0

## 0.2.2

### Patch Changes

- fix: exporting event types

## 0.2.1

### Patch Changes

- 3672161c: Fix: export event option types

## 0.2.0

### Minor Changes

- 51d88780: Feat: Add Async Test Event support to new runner

## 0.1.6

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/errors@0.1.3
  - @autometa/gherkin@0.4.5
  - @autometa/types@0.4.1

## 0.1.5

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/gherkin@0.4.4

## 0.1.4

### Patch Changes

- ff45dc43: fix(jest-executor): step text was not correctly logged

## 0.1.3

### Patch Changes

- 29ed7239: fix(test-builder): onStepStart event not firing
- Updated dependencies [29ed7239]
  - @autometa/gherkin@0.4.3

## 0.1.2

### Patch Changes

- @autometa/gherkin@0.4.2

## 0.1.1

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/gherkin@0.4.1
  - @autometa/errors@0.1.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/errors@0.1.0
  - @autometa/gherkin@0.4.0
  - @autometa/types@0.4.0

## 0.0.10

### Patch Changes

- @autometa/gherkin@0.3.3

## 0.0.9

### Patch Changes

- @autometa/gherkin@0.3.2

## 0.0.8

### Patch Changes

- 6a4a9ac: Swapped project type to "composite", unified build system for most projects
- Updated dependencies [6a4a9ac]
  - @autometa/gherkin@0.3.1
  - @autometa/types@0.3.1

## 0.0.7

### Patch Changes

- Updated dependencies [b48f577]
  - @autometa/gherkin@0.3.0
  - @autometa/types@0.3.0
  - @autometa/dto-builder@0.9.1

## 0.0.6

### Patch Changes

- Updated dependencies [a874510]
  - @autometa/dto-builder@0.9.0
  - @autometa/gherkin@0.2.5

## 0.0.5

### Patch Changes

- bc5e12c: Added 'overloaded' package for overloaded or pattern matched functins and methods
- Updated dependencies [bc5e12c]
  - @autometa/gherkin@0.2.4

## 0.0.4

### Patch Changes

- Updated dependencies [64bacd4]
  - @autometa/gherkin@0.2.3

## 0.0.3

### Patch Changes

- Updated dependencies [064b589]
  - @autometa/dto-builder@0.8.0
  - @autometa/gherkin@0.2.2

## 0.0.2

### Patch Changes

- Updated dependencies [cfc35f4]
  - @autometa/dto-builder@0.7.1
  - @autometa/gherkin@0.2.1
  - @autometa/types@0.2.1
