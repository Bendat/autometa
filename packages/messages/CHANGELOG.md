# @autometa/messages

## 1.2.0

### Minor Changes

- 2e01bb326: Performance mode: the load-summary record counts the iterations a load abandoned when its grace ran out
  (`abandoned`, 0 normally, and at least that many when a worker was ended). `autometa perf` says how many after its
  summary, and the report's Load tab says so in the load's verdict.
- ef52d3a64: Performance mode: `perf.grace` (a duration, default `"30s"`) says how long a load waits for the iterations still
  running when it is stopped, fails or reaches its end, and for its tear-down. The load-summary record keeps it as
  `graceMs`, and lists the workers the grace ended in `endedWorkers`, each with whether it was ended `during` the load,
  its last figures missing, or its tear-down. A worker the grace ended fails the load: `autometa perf` exits with 1, or 8
  when a threshold failed, and the report's verdict says Failed and names it.
- 75a7b0c4e: Performance mode: the load-summary record, one per load, with its media type
  (`application/vnd.autometa.load-summary+json`) and JSON schema (`LOAD_SUMMARY_SCHEMA`, `loadSummaryAttachment`).
  `autometa perf --format json:<path>` writes it alone, and the Messages stream attaches it to the test run.

  - **The load as run:** its `groups` (each with its model, start, warm-up and measured span; a load with `perf.model`
    is one group, `default`), its `periods`, the seed, the environment and its targets, how many `workers` carried it,
    and its `arrivals`, with the slots a paced load dropped.
  - **Latency:** a histogram per scenario, step and HTTP operation, kept as `offset` and `counts`. Each scenario and
    step carries its feature's `uri`, so two of one name in two features are two entries.
  - **Where a step's time goes:** its `totalMs`, `meanMs` and `operations` (the HTTP calls it made, by operation), its
    `parts` per chart bar and its `bands`, the mean parts of its typical iterations and its slow ones. A step keeps its
    eight operations with the most time, and any a threshold names, and folds the rest into `otherOperations`, so the
    record stays small and every figure still adds up.
  - **Over time:** a `series` of at most 600 windows, each with every group's arrivals, completed iterations, errors,
    drops and active users, and the p95 of each bounded target and each scenario (up to 40 scenarios).
  - **The verdict:** each threshold's outcome, with the bound read as `comparison` and `figure` in the unit it was
    measured in, `stopOnFail` when it was declared with it, and the `uri` a scenario threshold resolved to. `stoppedBy`
    says what stopped the load: a `stopOnFail` bound, `{ worker, error }` or `{ limit: "duration", durationMs }`.
  - **The generator:** an optional `generator`, the load generator's event-loop delay and CPU, and with workers
    `generator.mainProcess`, the command's own process apart from the workers.
  - **Examples:** `exemplars`, the iterations the load kept in full, each as a scenario view. In those views,
    `ViewAttachment.body` holds a text attachment's body, masked and capped.
  - **What went wrong after:** `teardownFailures`, each with the fixture (and its scope) or hook that failed, or the
    worker that ended while tearing down, its masked error and how many users or workers it failed in. It is absent when
    every tear-down passed. `assertionRecords: "all"` marks a load that recorded every iteration's assertions.

  `MessagesMapper.finish` takes `attachments`, records of the run as a whole such as this one, each written as an
  attachment of the test run right before `testRunFinished`. `@autometa/messages/internal` holds the wording the cli
  and the report share for a load; it is not public API.

- 32123723c: Performance mode: a load's tear-down is bounded by its grace, after a stop, a failure or the end of its schedule. A
  tear-down still running when the grace runs out is a teardown failure of kind `timeout` in the load-summary record,
  with its `graceMs` and, when it is known, the fixture or hook it was still in, and the load goes on to its summary.
- 053d97bdb: A scenario view's hook item says its kind (`hook`, such as `beforeStep`), as its events say it. The report
  reads it, so a `BeforeStep` hook after the first step is shown as a set-up hook, not an `After` one. A view
  without it, written by an earlier version, shows the hook's label as it is.

### Patch Changes

- 4c89a1a36: A load counts an iteration as a late start only when it started more than 50 ms after it was due, the loop delay
  generator health holds healthy. Before, any start more than 1 ms late counted, so ordinary timer jitter was flagged on
  a healthy run: a sample load on loopback showed about 550 late starts of 970 iterations. The terminal summary says
  `N iterations started more than 50 ms late`, and the report's Late starts flag and the load-summary record's `late`
  follow the same rule. A late start's latency still counts from when it was due.

## 1.1.0

### Minor Changes

- fcb7a4a7b: **Output in CI changes by default.** Under GitHub Actions, GitLab CI and Azure Pipelines, `autometa run` on the built-in
  runtime now prints different lines than before, with no change to your project. `--ci-groups off` (or
  `reporting: { ciGroups: "off" }`) keeps the old output, for a script that compares or parses it.

  Each passed scenario's output is folded into a collapsed CI log group, and a failed scenario is left open: GitHub Actions
  (with an `::error` annotation at the failing step), GitLab CI and Azure Pipelines, detected from `GITHUB_ACTIONS`,
  `GITLAB_CI` and `TF_BUILD`. Choose with `reporting.ciGroups` or `--ci-groups` (`auto`, `off`, `github`, `gitlab`, `azure`).
  Outside those CIs the output is unchanged. `createTerminalReport` takes `aroundScenario`, called around the lines of each
  scenario.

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

- d5f63bf24: A scenario the tag filter leaves out is **not selected**, not skipped. The standalone terminal report no longer lists one: the summary line counts them (`Not selected: 312`), apart from `Total` and `Skipped`, and `--verbose` lists each one. `AutometaReporter` for Playwright does the same, and lists them with its `notSelected` option. The Messages file and listener events are unchanged.

  `autometa env check` calls a node whose `requires` is not met `pending`, the word the run uses for its scenarios, in place of `skipped`: the node status and `counts.pending` of `autometa.env-check/v1` change with it. It no longer counts the scenarios `test.skipTag` skips.

  AM1201, an unknown group in `-g`, suggests `-m` when the value names a module.

- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.

### Minor Changes

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 281bef1cd: A feature that fails before any of its scenarios run is now written to the Messages stream. Pass `featureFailures` to `startMessagesFormatter` (or `MessagesMapper.start`) and each one becomes a failed `BEFORE_TEST_RUN` hook after `testRunStarted`: a `hook`, `testRunHookStarted` and a `FAILED` `testRunHookFinished` with the exception, which Cucumber's HTML formatter, pretty formatter and JUnit formatter all show. A new `application/vnd.autometa.feature-failure+json` attachment on that hook carries the feature's uri, the diagnostic code and the node (`FEATURE_FAILURE_MEDIA_TYPE`, `FeatureFailureRecord`, `featureFailureAttachment`, `FEATURE_FAILURE_SCHEMA`). No test case or pickle is invented.
- f8d81a086: Add `@autometa/messages`: a pure mapping from Autometa's typed events to Cucumber Messages (`meta`, `source`, `gherkinDocument`, `pickle`, `stepDefinition`, `hook`, `parameterType`, `testRunStarted`, `testCase`, `testCaseStarted`, `testStepStarted`, `testStepFinished`, `attachment`, `testCaseFinished`, `testRunHookStarted`, `testRunHookFinished`, `testRunFinished`), an NDJSON file sink, a literal-value redactor, and the reserved media types for Autometa's activity, assertion, HTTP exchange and scenario outcome records, with JSON Schemas for all but the HTTP exchange (which `@autometa/http` owns).
- e4553c6e4: `@autometa/messages/terminal`: what a host that draws scenarios needs beyond the view.

  - `TerminalReport.scenario(view, place?)` takes a `ScenarioPlace`: `project` is written dim after the scenario's name (`[chromium]`), for a host that runs the same features in several projects, and `attemptsAllowed` says how many attempts this scenario may make, so a flaky pass reads `passed on attempt 2 of 3` for a host whose retries are set per test.
  - A heading or a scenario with an empty `keyword` is drawn as its name alone, for a test that has no Gherkin.
  - `formatSummaryLine(counts, { environment?, color? })` is the line that ends a run, which the standalone runtime and the Playwright reporter both write. `@autometa/cli` writes its summary line through it; its output is unchanged. `held` counts the scenarios a quarantine entry holds (`Held: 1`, after the failures and before `Skipped`).
  - `@autometa/messages/view` exports `fileUrlToPath`, which reads a `file://` URL as a path (`file:///C:/repo/a.ts` is `C:/repo/a.ts`, `%20` is a space), on any platform.

- 317559142: Add `@autometa/messages/testing`, a test-only entry for the owners of reserved media types: `validateRecord(schema, value)` lists what is wrong with a record, `assertValidRecord` throws on it, and `recordsOf(envelopes, mediaType)` reads the records of one media type out of a Messages stream. It checks against a draft 2020-12 JSON Schema with `ajv` (a new optional peer dependency, installed only by packages that import this entry; the main entry never touches it). The scenario-outcome record is now checked against its schema from what the mapper really writes.

  The reserved HTTP exchange record, schema and `httpExchangeAttachment` helper move out of this package: `@autometa/http` owns that record now. `HTTP_EXCHANGE_MEDIA_TYPE` stays, so a reader can still recognise the attachment. Nothing wrote or read the reserved shape, and this package has not been released.

- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- c0fda9e8b: A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

  `autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.

- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- dc81f1cfa: `@autometa/messages` has two new entry points. `@autometa/messages/view` holds the **scenario view**, a plain-data record of one scenario (its place, its attempts, and for each attempt every step and hook with status, duration, location, error, log entries and attachments), and `createScenarioViews`, a listener for `registerTestListener` that builds one view for each scenario from the events and calls you when the scenario is over. `@autometa/messages/terminal` holds `createTerminalReport`, the one renderer that lays a view out for a terminal: a scenario that passed is one line, and one that did not pass lists its steps with the error printed under the step that failed. `AUTOMETA_STACK=full` prints every stack frame. See the new reference page "Terminal output" and the new events section "One result per scenario".

  `@autometa/gherkin`: `SimplePickleFeatureRef`, `SimplePickleRuleRef` and `SimplePickleScenarioRef` gain an optional `keyword`, the word as written in the feature file (so a German feature shows `Funktionalität:` and not `Feature:`). The pickle generator fills it in; an absent keyword reads as the English word.

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

- c99cae97b: `autometa run --standalone --workers <n> --format messages` writes the Messages stream (D-149). Until now it was a usage error with more than one worker.

  The CLI's own process writes the head of `run.ndjson` (`meta`, every feature's source, document and pickles, the definitions, `testRunStarted`) and its end (`testRunFinished`), once. Each worker runs a mapper in worker mode, is handed the feature file's pickles as the main process wrote them so that its `testCase` messages point at pickles that are in the file, and sends each scenario as one batch when it finishes; the main process appends the batches as they arrive. Every `testCaseStarted`, and every `testRunHookStarted` of a hook a worker ran, carries the worker's number as `workerId`. The file is in arrival order, not file order; apart from ids, worker ids and order it is the stream of a run with one worker, and `@cucumber/query`, Cucumber's HTML formatter and the Autometa Report read it the same. A hook or step definition that two workers each found is written once. When a worker ends while it had a feature file, the scenarios it finished are in the file as they were, and the main process writes what the worker could not: the scenario that was running is a test case whose last step is a failed hook step carrying the AM3501 failure, each scenario of the file that had not started is a skipped test case with the outcome record reason `worker-ended`, and a run hook the worker left open ends as failed. A scenario the worker was retrying ends with the attempt it was waiting for, failed with the same error, so no attempt is left saying it will be retried, and a repeated scenario whose worker ended during a later repetition gets that repetition as a failed test case of the same pickle. The end of the stream is `success: false` with the worker and its file in `message`.

  `@autometa/messages` (additive): `MessagesMapper` gets `workerContext()`, `featureEnvelopes(uri)`, `startWorker(context)`, `adoptFeature(uri, envelopes)` and `finishWorker({ timestamp })`; `MessagesMapper` also gets `noteWorkerBatch` and `lostWorkerEnvelopes`; `MessagesFormatter` gets `workerContext()`, `featureEnvelopes(uri)`, `append(envelopes)` (which writes a worker's batch whole and drops a `hook` or `stepDefinition` the file already has) and `workerEnded(...)` (what a worker that ended left out); `startWorkerMessages` is the worker's half (a mapper listening to the process's events that sends each scenario's envelopes as a batch); `loadedFeatureOf`, and the types `WorkerContext`, `LostScenario`, `HookRole`, `WorkerMessages`, `WorkerMessagesOptions` and `Envelope`. The failure hook of a scenario that failed outside every step is allocated once for the run, so workers that each need it share one `hook` message. A write that fails while appending a worker's batch is one AM3106 warning, and the file takes nothing more from the workers.

  `@autometa/cli`: the worker protocol's `hello` carries the stream's context, `run` carries the feature file's envelopes and workers send `envelopes` messages. Internal, as the protocol was; the protocol version is unchanged.

- b4c11870f: The Messages stream now masks with the redactor of `@autometa/env`, so one run has one redactor and one mask. A value declared `.secret()` in any env the run read is masked in `run.ndjson` (as written, URL-encoded, base64 and in a query string) with its key's mask, `‹CAFE_TOKEN›`, as errors, `log` and the HTTP capture already did. Before, the stream knew only environment variables with secret-looking names, and masked them with `***`.

  `--format messages` registers those named variables with the env redactor under their own names (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`), as the fallback D-55 item 5 keeps. A base64 attachment is masked too, searched as bytes with `redactBytes`.

  `@autometa/messages` drops `createLiteralRedactor`, `REDACTION_MASK`, the `Redactor` type and the `redact` option of the mapper and the formatter. A tool that writes the stream from code calls `registerSecrets({ NAME: value })` from `@autometa/env`. A value shorter than six characters is no longer masked (the floor was three).

  The removals are a public API change, which would be a major bump. The bump is `minor` because `@autometa/messages` is unreleased (0.0.0): nothing published changes.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 9f818f0b9: A failed assertion's record says `failure.lossy` when a limit on members, depth or size left part of `expected` or
  `actual` out. The report then keeps the error's own comparison, and never draws a diff of two sides that read the same.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 89999cbd2: A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- a8c9ffff6: The terminal report shows why a held (quarantined) scenario failed. Under the `◇` line it now writes the scenario's steps
  and the last error, as for a failed scenario, in `autometa run --standalone` and the Playwright `AutometaReporter` alike.
- 79111df2d: The records of the HTTP steps say what they checked. A status, header or body record has the matcher `status`,
  `header` or `body` and names its response ("status of the order"), and a header or body record now holds the
  expected and received values, with the client's mask rules and declared secrets applied. A record is marked
  `masked` when a mask rule or a declared secret hid something in it, and `withheld` only when it holds no value,
  as for the assertions of a mapping's `check` escape.
- e7479cd7a: The Messages writer is more faithful to what ran. Only the step that called `Pending(...)` is `PENDING`; the steps after it stay `SKIPPED`, and the reason is read from the execution result and masked by the redactor in the outcome attachment too. A hook that first runs on a later attempt gets a revised `testCase`. A failure outside every step and hook (a world that will not build or dispose) is written on a synthetic `scenario lifecycle` hook step, so the scenario reads as failed. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle. Finishing the stream never throws on a write failure (it warns) and always closes the sink. The unreadable-feature warning starts with `AM3105`, exported as `FEATURE_UNREADABLE_WARNING_CODE`.

  A retry whose plan did not change reuses the written test case's test step ids. A failure to write the end of the stream or to close the sink warns with `AM3106` (exported as `FINISH_FAILED_WARNING_CODE`) and names the file.

- ee88fce32: The report's Autometa line, the stream's `meta` and `autometa --version` name the installed `@autometa/autometa`
  release. The run record carries the CLI's own version as `cli`, and the report shows it beside the release.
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

- 0c6549453: A passing table check's record now also holds the compared table: `compared.cells`, the subject's rows cut to the
  expected table's columns, as text, redacted and capped at 2 KB (`truncated`). `columns` and `rows` are unchanged.
- Updated dependencies [30858f253]
- Updated dependencies [c97b071b9]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [3fa9189a2]
- Updated dependencies [76a45c2bb]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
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
- Updated dependencies [08bc1c0aa]
- Updated dependencies [62390c4bd]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [c341ae79b]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [49bd2d10d]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [543dfc693]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [78db7cef9]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [71334e0a8]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [e7ac67526]
  - @autometa/events@1.0.0
  - @autometa/env@1.0.0
  - @autometa/gherkin@1.0.0

## 1.0.0-rc.1

### Minor Changes

- 201ccf8f0: Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
  a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
  expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
  HTTP body, attribute and header steps record their assertions without values.

  The built-in HTTP status steps record their check ("status is 201").

  The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
  `AUTOMETA_STACK=full` keeps them.

## 1.0.0-rc.0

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

- d5f63bf24: A scenario the tag filter leaves out is **not selected**, not skipped. The standalone terminal report no longer lists one: the summary line counts them (`Not selected: 312`), apart from `Total` and `Skipped`, and `--verbose` lists each one. `AutometaReporter` for Playwright does the same, and lists them with its `notSelected` option. The Messages file and listener events are unchanged.

  `autometa env check` calls a node whose `requires` is not met `pending`, the word the run uses for its scenarios, in place of `skipped`: the node status and `counts.pending` of `autometa.env-check/v1` change with it. It no longer counts the scenarios `test.skipTag` skips.

  AM1201, an unknown group in `-g`, suggests `-m` when the value names a module.

- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.

### Minor Changes

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 281bef1cd: A feature that fails before any of its scenarios run is now written to the Messages stream. Pass `featureFailures` to `startMessagesFormatter` (or `MessagesMapper.start`) and each one becomes a failed `BEFORE_TEST_RUN` hook after `testRunStarted`: a `hook`, `testRunHookStarted` and a `FAILED` `testRunHookFinished` with the exception, which Cucumber's HTML formatter, pretty formatter and JUnit formatter all show. A new `application/vnd.autometa.feature-failure+json` attachment on that hook carries the feature's uri, the diagnostic code and the node (`FEATURE_FAILURE_MEDIA_TYPE`, `FeatureFailureRecord`, `featureFailureAttachment`, `FEATURE_FAILURE_SCHEMA`). No test case or pickle is invented.
- f8d81a086: Add `@autometa/messages`: a pure mapping from Autometa's typed events to Cucumber Messages (`meta`, `source`, `gherkinDocument`, `pickle`, `stepDefinition`, `hook`, `parameterType`, `testRunStarted`, `testCase`, `testCaseStarted`, `testStepStarted`, `testStepFinished`, `attachment`, `testCaseFinished`, `testRunHookStarted`, `testRunHookFinished`, `testRunFinished`), an NDJSON file sink, a literal-value redactor, and the reserved media types for Autometa's activity, assertion, HTTP exchange and scenario outcome records, with JSON Schemas for all but the HTTP exchange (which `@autometa/http` owns).
- e4553c6e4: `@autometa/messages/terminal`: what a host that draws scenarios needs beyond the view.

  - `TerminalReport.scenario(view, place?)` takes a `ScenarioPlace`: `project` is written dim after the scenario's name (`[chromium]`), for a host that runs the same features in several projects, and `attemptsAllowed` says how many attempts this scenario may make, so a flaky pass reads `passed on attempt 2 of 3` for a host whose retries are set per test.
  - A heading or a scenario with an empty `keyword` is drawn as its name alone, for a test that has no Gherkin.
  - `formatSummaryLine(counts, { environment?, color? })` is the line that ends a run, which the standalone runtime and the Playwright reporter both write. `@autometa/cli` writes its summary line through it; its output is unchanged. `held` counts the scenarios a quarantine entry holds (`Held: 1`, after the failures and before `Skipped`).
  - `@autometa/messages/view` exports `fileUrlToPath`, which reads a `file://` URL as a path (`file:///C:/repo/a.ts` is `C:/repo/a.ts`, `%20` is a space), on any platform.

- 317559142: Add `@autometa/messages/testing`, a test-only entry for the owners of reserved media types: `validateRecord(schema, value)` lists what is wrong with a record, `assertValidRecord` throws on it, and `recordsOf(envelopes, mediaType)` reads the records of one media type out of a Messages stream. It checks against a draft 2020-12 JSON Schema with `ajv` (a new optional peer dependency, installed only by packages that import this entry; the main entry never touches it). The scenario-outcome record is now checked against its schema from what the mapper really writes.

  The reserved HTTP exchange record, schema and `httpExchangeAttachment` helper move out of this package: `@autometa/http` owns that record now. `HTTP_EXCHANGE_MEDIA_TYPE` stays, so a reader can still recognise the attachment. Nothing wrote or read the reserved shape, and this package has not been released.

- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- c0fda9e8b: A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

  `autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.

- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- dc81f1cfa: `@autometa/messages` has two new entry points. `@autometa/messages/view` holds the **scenario view**, a plain-data record of one scenario (its place, its attempts, and for each attempt every step and hook with status, duration, location, error, log entries and attachments), and `createScenarioViews`, a listener for `registerTestListener` that builds one view for each scenario from the events and calls you when the scenario is over. `@autometa/messages/terminal` holds `createTerminalReport`, the one renderer that lays a view out for a terminal: a scenario that passed is one line, and one that did not pass lists its steps with the error printed under the step that failed. `AUTOMETA_STACK=full` prints every stack frame. See the new reference page "Terminal output" and the new events section "One result per scenario".

  `@autometa/gherkin`: `SimplePickleFeatureRef`, `SimplePickleRuleRef` and `SimplePickleScenarioRef` gain an optional `keyword`, the word as written in the feature file (so a German feature shows `Funktionalität:` and not `Feature:`). The pickle generator fills it in; an absent keyword reads as the English word.

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

- c99cae97b: `autometa run --standalone --workers <n> --format messages` writes the Messages stream (D-149). Until now it was a usage error with more than one worker.

  The CLI's own process writes the head of `run.ndjson` (`meta`, every feature's source, document and pickles, the definitions, `testRunStarted`) and its end (`testRunFinished`), once. Each worker runs a mapper in worker mode, is handed the feature file's pickles as the main process wrote them so that its `testCase` messages point at pickles that are in the file, and sends each scenario as one batch when it finishes; the main process appends the batches as they arrive. Every `testCaseStarted`, and every `testRunHookStarted` of a hook a worker ran, carries the worker's number as `workerId`. The file is in arrival order, not file order; apart from ids, worker ids and order it is the stream of a run with one worker, and `@cucumber/query`, Cucumber's HTML formatter and the Autometa Report read it the same. A hook or step definition that two workers each found is written once. When a worker ends while it had a feature file, the scenarios it finished are in the file as they were, and the main process writes what the worker could not: the scenario that was running is a test case whose last step is a failed hook step carrying the AM3501 failure, each scenario of the file that had not started is a skipped test case with the outcome record reason `worker-ended`, and a run hook the worker left open ends as failed. A scenario the worker was retrying ends with the attempt it was waiting for, failed with the same error, so no attempt is left saying it will be retried, and a repeated scenario whose worker ended during a later repetition gets that repetition as a failed test case of the same pickle. The end of the stream is `success: false` with the worker and its file in `message`.

  `@autometa/messages` (additive): `MessagesMapper` gets `workerContext()`, `featureEnvelopes(uri)`, `startWorker(context)`, `adoptFeature(uri, envelopes)` and `finishWorker({ timestamp })`; `MessagesMapper` also gets `noteWorkerBatch` and `lostWorkerEnvelopes`; `MessagesFormatter` gets `workerContext()`, `featureEnvelopes(uri)`, `append(envelopes)` (which writes a worker's batch whole and drops a `hook` or `stepDefinition` the file already has) and `workerEnded(...)` (what a worker that ended left out); `startWorkerMessages` is the worker's half (a mapper listening to the process's events that sends each scenario's envelopes as a batch); `loadedFeatureOf`, and the types `WorkerContext`, `LostScenario`, `HookRole`, `WorkerMessages`, `WorkerMessagesOptions` and `Envelope`. The failure hook of a scenario that failed outside every step is allocated once for the run, so workers that each need it share one `hook` message. A write that fails while appending a worker's batch is one AM3106 warning, and the file takes nothing more from the workers.

  `@autometa/cli`: the worker protocol's `hello` carries the stream's context, `run` carries the feature file's envelopes and workers send `envelopes` messages. Internal, as the protocol was; the protocol version is unchanged.

- b4c11870f: The Messages stream now masks with the redactor of `@autometa/env`, so one run has one redactor and one mask. A value declared `.secret()` in any env the run read is masked in `run.ndjson` (as written, URL-encoded, base64 and in a query string) with its key's mask, `‹CAFE_TOKEN›`, as errors, `log` and the HTTP capture already did. Before, the stream knew only environment variables with secret-looking names, and masked them with `***`.

  `--format messages` registers those named variables with the env redactor under their own names (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`), as the fallback D-55 item 5 keeps. A base64 attachment is masked too, searched as bytes with `redactBytes`.

  `@autometa/messages` drops `createLiteralRedactor`, `REDACTION_MASK`, the `Redactor` type and the `redact` option of the mapper and the formatter. A tool that writes the stream from code calls `registerSecrets({ NAME: value })` from `@autometa/env`. A value shorter than six characters is no longer masked (the floor was three).

  The removals are a public API change, which would be a major bump. The bump is `minor` because `@autometa/messages` is unreleased (0.0.0): nothing published changes.

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 89999cbd2: A failure's code frame no longer lands in a dependency. A dry run whose step did not resolve showed a code frame at commander's `parseAsync` in `node_modules`. `isFrameworkStackFile` (the one rule for whose stack frame is whose, from `@autometa/errors/node`) now treats any frame under a `node_modules` folder as not the project's, so the code frame is the project's own first frame, or the step definition's line, or none; the dependency's frames are counted in the "n frames hidden" line, and `AUTOMETA_STACK=full` still prints them.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- a8c9ffff6: The terminal report shows why a held (quarantined) scenario failed. Under the `◇` line it now writes the scenario's steps
  and the last error, as for a failed scenario, in `autometa run --standalone` and the Playwright `AutometaReporter` alike.
- e7479cd7a: The Messages writer is more faithful to what ran. Only the step that called `Pending(...)` is `PENDING`; the steps after it stay `SKIPPED`, and the reason is read from the execution result and masked by the redactor in the outcome attachment too. A hook that first runs on a later attempt gets a revised `testCase`. A failure outside every step and hook (a world that will not build or dispose) is written on a synthetic `scenario lifecycle` hook step, so the scenario reads as failed. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle. Finishing the stream never throws on a write failure (it warns) and always closes the sink. The unreadable-feature warning starts with `AM3105`, exported as `FEATURE_UNREADABLE_WARNING_CODE`.

  A retry whose plan did not change reuses the written test case's test step ids. A failure to write the end of the stream or to close the sink warns with `AM3106` (exported as `FINISH_FAILED_WARNING_CODE`) and names the file.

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

- Updated dependencies [30858f253]
- Updated dependencies [c97b071b9]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [3fa9189a2]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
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
- Updated dependencies [08bc1c0aa]
- Updated dependencies [62390c4bd]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [49bd2d10d]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [78db7cef9]
- Updated dependencies [71334e0a8]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [e7ac67526]
  - @autometa/events@1.0.0-rc.5
  - @autometa/env@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.3
