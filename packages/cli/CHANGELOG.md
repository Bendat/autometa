# @autometa/cli

## 1.2.0

### Minor Changes

- ef52d3a64: Performance mode: `autometa perf -e <environment>` runs the scenarios tagged `@perf` as a load against the origins
  the environment's `perf.targets` lists, measures it and judges it by its thresholds.

  **Run a load**

  - It prints the environment, model, limits and mix first, runs each scenario once untimed as a smoke gate, warms up
    for `perf.warmUp`, then runs the measured load from the start of its model. A scenario that fails the smoke gate
    stops the command before anything is measured.
  - `--vus`, `--rate`, `--duration` and `--iterations` override the model within `perf.limits` (AM3602). `--seed` picks
    the mix (default 1, so two loads run the same sequence), and the header says how to repeat it:
    `Workers: 4 · repeat with --seed 4711 --workers 4`. `--dry-run` prints the plan and sends nothing.
  - An environment with no `perf` is AM3603, and a suite with nothing tagged is AM3605.
  - A quarantined `@perf` scenario is not skipped: it runs and counts in the figures, and the header says
    `quarantine is ignored under load: <scenario>` for each.

  **Shape the load**

  - A closed model of virtual users, paced or not, or an open model of arrivals a second in stages. `perf.groups` runs
    several models side by side, each over the scenarios its tag expression selects, with its own `startAt` and
    `warmUp`. `@perf:weight=N` sets a scenario's share of its mix, and an outline's rows share its weight.
  - `--workers <n>` (or `perf.workers`) spreads the load over worker processes and adds up what each measured. More
    workers than virtual users is refused (AM3607). The smoke gate runs once, in the command's process, and the load
    starts once every worker has run its set-up.

  **Keep it to its targets**

  - A request to an origin `perf.targets` does not list is refused before it is sent and stops the load (AM3601),
    whether it comes from an Autometa HTTP client, `fetch` or undici's `request()`. The check is on before the support
    and step files are imported, in the command and in each worker.
  - Every redirect hop is checked too, including those undici's redirect interceptor follows, and a global dispatcher
    the suite sets during the load is put behind the same check. A request with no absolute URL is refused. Clients
    that open sockets themselves, such as `node:http`, are not checked.
  - An HTTP client created without a transport sends with the undici transport, which takes about half the CPU of
    `fetch`. `perf.transport: "fetch"` switches back, a client given its own transport keeps it, and the header names
    the one in use.

  **Set up and tear down**

  - Only the features and rules with a scenario in the load are set up: an untagged feature's `BeforeFeature` and
    `BeforeRule` hooks do not run. With workers, a `run` fixture, `BeforeRun` and `AfterRun` run once for the whole load.
  - Each virtual user has its own `vu` fixtures, so a user can sign in once and keep its session. A step declared with
    `{ perf: "setup" }` runs in every iteration but is listed quietly, and its HTTP calls are not tabled as operations.
  - A `BeforeRun` or `BeforeAll` hook that throws still has what was set up torn down. A tear-down that fails after
    the load keeps the figures: the summary names the fixture or hook, in how many users or workers it failed, and
    whether the smoke gate failed the same way, and the command exits 1.

  **Read what it measured**

  - The summary gives each scenario's, step's and HTTP operation's latency and errors. Same-named scenarios in two
    features are kept apart by their file. A step's time is split into its requests, by operation, and the rest (test
    code, fixtures, assertions, waits), and the summary compares its typical iterations with its slow ones.
  - For a closed model without pacing, one line says latency is service time. A paced closed load counts the slots
    its users fell behind on as dropped.
  - The load measures its generator: when the event loop is held up 50 ms or more (p99) for five seconds, the summary
    says the generator may be the bottleneck. With workers, it says so of the command's own process separately.
  - With two or more groups the summary has a `Groups` block, and with `perf.periods` a `Periods` block that compares
    each target with the baseline, failed targets first.
  - A live line shows users, iterations a second, p95, error rate and progress on a terminal while the load runs.

  **Judge it**

  - `perf.thresholds` bounds the run, a scenario, a step or an HTTP operation, and `perf.thresholds.periods` bounds one
    period. With none declared, the run's error rate must stay below 1%. A failed threshold exits 8.
  - A threshold naming a scenario or step the load does not have is refused before it starts (AM3606). So is one whose
    scenario name two features share (AM3609), with the qualified form to copy:
    `"features/kiosk.feature: Order a coffee"`.
  - `stopOnFail` stops a load whose bound keeps failing: it is checked once a second after its `delay`, and stops the
    load once it has failed for a `hold`, `dropped` bounds included. The summary names the bound and how long it failed.

  **Keep examples and outputs**

  - A few iterations of each scenario are kept in full as examples: its three slowest, the first three failures of
    each error group, and a typical one. The summary names an example under each scenario that failed. Iterations'
    console output is dropped except an example's; the smoke gate prints it as usual.
  - Only the smoke gate records what each step asserted, since recording costs a load about a third of its
    throughput. `perf.assertionRecords: "all"`, or `--record-assertions` for one run, records it for every iteration,
    and the header, summary and report say that latencies include the cost.
  - `--format json:<path>` writes the load-summary record, and `--format messages[:path]` the Messages stream with the
    record attached to the test run, which the report draws in its Load tab. Both paths are relative to the folder you
    run from. The load's iterations are never test cases, and `testRunFinished` has `success: false` when a threshold
    failed or the load was stopped.
  - Everything the command writes is masked as its records are, on the terminal and in files, including the error it
    stops on and its warnings.

  **Stop it**

  - Ctrl-C stops the load with 130 and prints the figures so far. `perf.limits.duration` stops a load that runs past it
    (exit 1), and a worker that ends before its share is done stops the load (AM3608, exit 1). Either way the figures
    so far are printed and judged, and a threshold that also failed makes it 8.
  - A load that is stopped, fails or reaches its end waits `perf.grace` (30 s) for what is still running, then abandons
    it and says how many iterations it left. It ends a worker still waiting, which fails the load. A request an
    abandoned iteration was waiting on is cancelled once the load is over. An interrupt during set-up or the smoke gate
    gives what is running the same grace, then exits 130 having measured nothing.

- ef52d3a64: Performance mode: `@perf` and `@perf:weight=<number>` are no longer reserved tags. A scenario tagged with them runs in
  an ordinary run as any other, and joins a load under `autometa perf`. A `@perf:` tag the load does not read warns
  (AM1028) with the tag it likely meant. A weight that is not a number above 0 is an integrity error (AM3604): `verify`
  lists it, the preflight of `autometa run` prints it while the run goes on, and `--strict` stops the run on it.
- e84a8f2b9: - A module that `modules.discover` finds in a folder with no `node.*` file needs no empty node: it runs on its
  parent's node with no AM2532 warning. `Config.resolve` names such modules in `implicitModules`.
  - `autometa verify` checks the arguments of a step on a group or module with no node, with the parameter types of the
    node it runs on.
  - `autometa --version --verbose` lists the installed version of each Autometa package.
  - `autometaVersion` in the `--json` documents of `list`, `steps`, `verify` and `env check` is the installed
    `@autometa/autometa`'s version, as `--version` prints it.
  - `@autometa/autometa` exports the `Cleanup` type.

### Patch Changes

- 0fa1bc2d5: Paths and feature text written into generated code now have `<`, U+2028 and U+2029 escaped. The values they hold are
  unchanged.
- b4167bb62: Paths and feature text written into generated modules now have `<`, U+2028 and U+2029 escaped. The values they hold
  are unchanged.
- 0fa1bc2d5: Trimming trailing slashes from module group roots and ledger paths, and trailing newlines from a report's log
  entries, now takes linear time.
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

- 8a67a03c8: Peer dependencies on `@autometa/env` and `@autometa/openapi` are caret ranges (`^1.0.0`, not an exact
  version), so a minor release of either no longer forces a major release of the packages that peer on
  them, and a project can take a newer minor of either side.
- 2e01bb326: Performance mode: the load-summary record counts the iterations a load abandoned when its grace ran out
  (`abandoned`, 0 normally, and at least that many when a worker was ended). `autometa perf` says how many after its
  summary, and the report's Load tab says so in the load's verdict.
- 9d2f91eba: `@autometa/cli` now depends on `@autometa/assertions` and on `undici`, which `autometa perf` uses for its transport
  and its target checks.
- 4c89a1a36: A load counts an iteration as a late start only when it started more than 50 ms after it was due, the loop delay
  generator health holds healthy. Before, any start more than 1 ms late counted, so ordinary timer jitter was flagged on
  a healthy run: a sample load on loopback showed about 550 late starts of 970 iterations. The terminal summary says
  `N iterations started more than 50 ms late`, and the report's Late starts flag and the load-summary record's `late`
  follow the same rule. A late start's latency still counts from when it was due.
- 51892816c: Two runs of one scenario open at once in one process each conclude with their own result: a run that ends pending
  while another run of the same scenario passes is reported pending, not passed. An error raised as a worker's scopes
  end says which fixture or hook failed, with its message unchanged. The suite tree's shared state moves to version 2,
  so a process that loads two copies of `@autometa/suite-tree` from different releases is refused with AM1021 rather
  than failing a fixture's cleanup.
- 32123723c: Performance mode: a load's tear-down is bounded by its grace, after a stop, a failure or the end of its schedule. A
  tear-down still running when the grace runs out is a teardown failure of kind `timeout` in the load-summary record,
  with its `graceMs` and, when it is known, the fixture or hook it was still in, and the load goes on to its summary.
- Updated dependencies [4c055bf79]
- Updated dependencies [457697bf1]
- Updated dependencies [0ca1fe204]
- Updated dependencies [584027fe0]
- Updated dependencies [d6abd7fce]
- Updated dependencies [0fa1bc2d5]
- Updated dependencies [a927bf181]
- Updated dependencies [8a67a03c8]
- Updated dependencies [2e01bb326]
- Updated dependencies [75a7b0c4e]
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
  - @autometa/assertions@1.1.0
  - @autometa/http@3.0.0
  - @autometa/config@1.2.0
  - @autometa/executor@1.0.2
  - @autometa/project@1.1.0
  - @autometa/messages@1.2.0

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

### Patch Changes

- Updated dependencies [fcb7a4a7b]
- Updated dependencies [6b275fbba]
  - @autometa/config@1.1.0
  - @autometa/messages@1.1.0
  - @autometa/suite-tree@1.0.1
  - @autometa/project@1.0.1
  - @autometa/executor@1.0.1
  - @autometa/http@2.0.1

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

- 9944e94ac: **Breaking:** one head on every command's JSON document, and `autometa steps` exits `4` on an error finding.

  `autometa verify --json`, `autometa steps --json` and `autometa list --json` (or `--format json`) now start with the same eight fields, in this order: `schema`, `autometaVersion`, `ok`, `exitCode`, `profile`, `tags`, `selection` and `diagnostics`. Each document is printed on standard output for every exit code the command sets: `steps` and `list` used to print nothing on stdout for a config, selection or load error (exit `2` or `3`) and put the error on stderr; under `--json` they now print the head with the error in `diagnostics`, and nothing on stderr. An error of the argument parser and an unexpected error stay text on stderr. `--format github-matrix` and the text formats are unchanged. The schemas stay `autometa.*/v1`: 1.0 has not shipped.

  - `autometa.verify/v1`: `selection.profile` and `selection.tags` move to top-level `profile` and `tags`. `summary: { features, scenarios, steps: { resolved, undefined, ambiguous, outOfScope } }` becomes `counts: { features, scenarios, steps, resolved, undefined, ambiguous, outOfScope, stepData }`; `steps` is the number of steps checked, and `undefined`, `ambiguous`, `outOfScope` and `stepData` are the number of diagnostics of those kinds in the same document. `rev`, `stages`, `next` and `selection.changed` are unchanged, and `rev` comes after the head.
  - `autometa.steps/v1`: gains `autometaVersion`, `ok` and `exitCode`. The `undefined[]`, `ambiguous[]`, `outOfScope[]`, `stepData[]` and `warnings[]` lists are removed: each entry is a diagnostic (`code`, `location` the feature and line, `scope` the node, `details.step`, `details.candidates`; a warning's `detail` is `details.detail`). Read `.undefined[]` as `.diagnostics[] | select(.code == "AM2101")`. `counts` gains `features` and `resolved`. `wholeProject`, `unused[]`, `limits[]` and `unchecked[]` are unchanged.
  - `autometa.list/v1`: gains `autometaVersion`, `ok`, `exitCode`, `selection` (`paths` is always `[]`) and `diagnostics`. Warnings that went to stderr are in `diagnostics` under `--json`, and still go to stderr for text and `github-matrix`. `groups`, `modules`, `features`, `shards` and `root` are unchanged.
  - `autometa steps` exits `4` when the report holds an error (an undefined, ambiguous or out-of-scope step, or a table or doc string that does not fit its definition), as `autometa verify` does, with or without `--strict`. `--strict` makes a warning fail too. It used to exit `0` whatever it found unless `--strict` was given. `autometa run`'s preflight is unchanged: it reports and the run goes on.
  - Exports: `listProject` returns `{ listing, warnings, root }` instead of the listing; `Listing` and `StepsReport` have no `schema`; `VerifySummary` is replaced by `StepCounts`, and `VerifyDiagnostic` extends the new `Diagnostic`. New: `CommandDocumentHead`, `Diagnostic`, `DocumentSelection`, `StepsDocument`, `ListDocument`, `stepsDocument` and `listDocument`.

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

- 8044e6ac5: `autometa verify`, `autometa steps` and the plan now check each bound step's table and doc string against the definition it binds to, on a suite-tree project, before a run: a feature that gives a step a table its definition does not declare is `AM2302`, a doc string it does not declare is `AM2309`, and a table or doc string the definition declares (not `.optional()`) that the feature does not give is `AM2301` or `AM2309`. Each is an error at the feature file's line, with the code and message the step's start gives, and it names the definition's file and line. Breaking: a project that passed `verify` and has such a step now fails the `resolve` stage (exit 4). A run without `verify` is unchanged: the preflight prints the finding and the scenario fails with the same code when the step starts. The steps report (`autometa.steps/v1`) gains `stepData` and `counts.stepData`. `@autometa/project` exports `AM2301`, `AM2302` and `AM2309`, records `table` and `docString` on a model's `ScenarioStep`, and reads `stepDataProblems` from a live table.

  `verify`'s `bind` stage now converts a suite-tree project's arguments with the parameter types of the feature's own node. It found no registry for a tree before, counted every step as unreachable and checked nothing; a transformer that throws is now `AM2110` at the feature line, and one that reads the scenario's world is left for the run. A tree parameter type's transformer is called with the world a match gives it.

- 0454d5ee0: The standalone runtime no longer supports builder projects (D-67). `AUTOMETA_STANDALONE_LEGACY` and the code it chose are gone: every run goes through the project model, and a project with features and no suite tree runs on an empty tree, so each step is reported as undefined. A group the tree gives no node is an empty node (`AM2532`) and no longer fails its feature (`AM2112` is retired). `autometa verify` and `autometa steps` no longer read builder environments, and `@autometa/runner` is no longer a dependency; `@autometa/suite-tree` is, because the runtime builds environments with it. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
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

- a70fb8723: `autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.

### Minor Changes

- 4bfdbb6b4: A feature that cannot be placed (`AM2108`: a directory or `@scope` tag names a group the config does not declare) now fails that feature alone under `autometa run --standalone`, as it does under Vitest, Jest and Playwright (D-63), instead of stopping the whole run with exit code 2. The other features run, the console report lists the feature as a failed scenario, the exit code is 1, and `--format messages` writes it as a failed test-run hook (see the feature-failure record). The preflight of `autometa run` still prints the error but no longer stops the run for it, under any runner; `--strict` stops it with exit code 4. `autometa steps` and `autometa verify` still report it with exit code 2.
- 1a0eebfaa: feat(cli): add --config flag and enhance config discovery

  - New `--config` / `-c` flag to point the CLI at a specific Autometa config file.
  - Broader default discovery: searches upward from the current directory for:
    - `autometa.config.{ts,mts,cts,js,mjs,cjs}`
    - `autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}` (e.g. `autometa.e2e.config.ts`)
  - This improves "global install" usage and aligns config ergonomics with tools like Vitest/Jest.

- ba4f51f12: A config file that throws while it is loading is now reported as `AM1002`, names the config file, prints the cause's stack, and exits 3 (was an unlabelled stack trace and exit 1). A config that loads but fails schema validation is unchanged: the validation error, exit 1. `@autometa/project` exports `AM1002`, `configLoadFailure` and `isConfigValidationError`. The signal-to-exit-code mapping for native runners (128 plus the signal number) is now the tested function `runnerExitCode`. The error-code registry gains the `AM1002` section and a planned `AM3303` section.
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

- 6a86815e7: `autometa run --standalone --format messages` now writes a feature that fails before any scenario runs (a feature that cannot be placed, `AM2108`, or one with no suite tree to run on, `AM2506`) to `run.ndjson`. It is a failed `BEFORE_TEST_RUN` hook after `testRunStarted` (`testRunHookStarted`, then a `FAILED` `testRunHookFinished` with the exception) plus an `application/vnd.autometa.feature-failure+json` attachment with the code, the feature and the node, so Cucumber's HTML, pretty and JUnit formatters show it. Before, only the console report and the exit code showed it. The console report and the exit code are unchanged, and no test case is invented for the feature.
- 02eb35989: Add `autometa run --format messages[:path]` (short `-f`): the standalone runtime writes the run as Cucumber Messages (NDJSON), by default to `reports/run.ndjson`, with environment variables that look like secrets masked. An unsupported or empty `--format` stops the run with `AM1012` and exit code 2; under a native runner, in a dry run, or when the file cannot be written, `AM3104` warns and the run goes on.
- bfcb86e7c: feat(cli): add `autometa list`, a machine-readable listing of groups and modules for CI job matrices

  - `autometa list [--groups] [--modules] [--json]` lists what `autometa run -g/-m` would run. It loads the project through `@autometa/project`, and honours `-c`, `-e`, `-g`, `-m` and `-t`.
  - `--json` prints a stable, versioned document (`autometa.list/v1`) with counts, an `empty` flag and the exact `autometa run` arguments for each group and module.
  - `--format github-matrix [--by group|module]` prints a ready-made `strategy.matrix`, leaving out anything the tag expression leaves with no scenarios.
  - An unknown group or module is AM1201, AM1202 or AM1203 and exits 2, as is an invalid tag expression (AM1206).

- e27c175cd: feat(cli): `autometa list --by feature` and `--shards N`, to split a suite into CI jobs by feature file

  - `--features` (or `--by feature` with `text` or `json`) lists the feature files with something to run, each with its scenario count, weight and exact `autometa run` arguments.
  - `--format github-matrix --by feature` makes one job per feature file.
  - `--shards N` splits the feature files into at most `N` jobs of about the same weight (scenarios, with an outline counting one per example row), deterministically: the same project and flags always give the same shards. In a matrix each job runs `autometa run <flags> <paths>`; in JSON the listing gains `features` and `shards`.
  - An invalid `--shards` value, or `--shards` with `--by group` or `--by module`, is a usage error and exits 2.

- 35658de9c: `autometa run` now checks the project before it starts a service or a runner (the preflight). It loads the project with its step files, plans it, and prints the findings to standard error, grouped by kind and file. A project with nothing to report prints nothing. Config, selection and load errors (a step file that throws, `AM1109`; a guard violation, `AM1108`) stop the run with exit code `2` or `3`, and `3` outranks `2`. Undefined, ambiguous and out-of-scope steps and the warnings `AM1101` to `AM1105` are printed and the run continues; `--strict` stops with the new exit code `4`. Skip it with `--no-preflight` or `AUTOMETA_PREFLIGHT=0` (for one minor release). It does not run under `--dry-run` and runs once at startup under `--watch`. Step files are now imported in the CLI process for Vitest, Jest and Playwright runs too, which adds roughly 150 to 230 milliseconds to a small project.
- ea5256e1d: feat(cli): `autometa run` writes a project manifest and hands it to Vitest, Jest and Playwright

  Before it starts a native runner, `autometa run` loads the project once, writes a static manifest (`autometa.project/v1`) to `<cache folder>/manifests/<rev>.json`, and starts the runner with `AUTOMETA_MANIFEST` set to it. Every worker reads the same project instead of resolving it again. The manifest records the profile (`-e`), the tag filter (`--tags` over `AUTOMETA_TAGS` over the config) and the selection (`-g`, `-m`, paths), so each combination gets its own file.

  - An `AUTOMETA_MANIFEST` you set yourself is left alone.
  - No manifest is written for `--standalone`, when no native runner is found, or in `--watch` mode.
  - If the manifest cannot be written, `AM1013` is a warning and the runner resolves the project itself.
  - The CLI's own cache-folder code is gone: it uses `resolveProjectCacheDir` from `@autometa/project`, so the manifest lands where `getProject` and the docs expect. The folder is unchanged.

- 3efe7ec2d: feat(cli): the standalone runtime places features and picks step files through the project model

  `autometa run --standalone` (and `autometa run` when no native runner is found) now asks `featureEntry` from `@autometa/project/runtime`, the function the Vitest, Jest and Playwright adapters call, which node each feature runs on, which events, support and step files that node loads, and which steps environment it runs in. The visibility rules come from `@autometa/project/pure`; the CLI's own step-file discovery, group inference and scoping code is no longer on the default path. Step and support files are still bundled with esbuild, from your `builder` settings, but no file runs until a feature needs it.

  - Support roots (`roots.support`, `roots.hooks`, `roots.app`, `roots.parameterTypes`) and `events` still load, as they always have in the standalone runtime.
  - `AUTOMETA_MANIFEST` is read as the adapters read it: when it names a manifest, the profile and file lists come from that file. A manifest that lists every step is checked (AM1010) as in the adapters: the bundle's inline source map gives each step the file it was written in. With a custom cache folder or a `builder.sourcemap` other than `inline` the check is skipped for the run.
  - `-g` and `-m` still narrow the step roots when the config has `modules.relativeRoots`.
  - A step file no feature can see is no longer imported, so one that throws no longer stops the run with `AM1109`. The error now names the file that failed, not every file.
  - A group feature whose group exports no steps environment runs in the only environment loaded, instead of stopping with "No steps environment found for group". With several environments and none for the group, the error names the node and the groups that have one.
  - A project with features and no step files still runs and reports undefined steps.

- 87415d525: feat(cli): add `autometa steps`, which reports undefined, ambiguous, out-of-scope and unused steps across the project without running anything. It loads the project with its step definitions, resolves `-g`, `-m`, `-t`, `-e` and feature paths as `run` does, and plans it with `planProject`. Text or `--json` (schema `autometa.steps/v1`); exit `0` by default, `4` under `--strict` for an undefined, ambiguous or out-of-scope step or a warning, `2` for a config or selection error, `3` when a step file throws while it loads. Also exports `stepsProject` and `buildStepsReport`.
- 3e86a3ca6: feat(cli): add runtime tag filtering with `--tags` and environment overrides

  - New `autometa run -t, --tags <expression>` option.
  - `AUTOMETA_TAGS` (and `CUCUMBER_FILTER_TAGS` for parity with v0) override `test.tagFilter`.
  - Precedence: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`.
  - `@autometa/config` applies the override in `Config.resolve()` (new `tags` resolve option and `resolveTagFilterOverride` helper), so the standalone runtime and the Vitest, Jest and Playwright integrations all honour it. The CLI forwards `--tags` to spawned native runners via `AUTOMETA_TAGS`.
  - The Jest transformer now has a cache key that includes the tag override environment variables, so changing them no longer reuses stale compiled features.
  - The Playwright bridge applies the same tag override to its runtime config.

- 7fbd41886: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- d91497ee8: `autometa run` writes a definitions manifest whenever its preflight ran, and a static one under `--no-preflight`, `--dry-run` or a preflight that could not finish. The preflight's model is written as it is, so no step file is imported a second time. `runPreflight` returns that `model`, and `prepareRunManifest` takes it. A manifest is written even when the preflight left a file half-loaded, but then it is static, because that file's definitions are unknown. With `--format messages`, the standalone runtime names steps and hooks by the project model's ids, as the executor reports them (`buildCatalogue` takes an `ids` map).
- faa0ba0ff: `modules.discover` reads the groups and modules from folders. Name a folder relative to the config (`modules: { discover: "src/groups" }`): each folder under it that holds a feature or a step file (`node.ts`, `*.steps.ts`, `*.step.ts`) is a group named and rooted by its folder, each folder under a group is a module, and deeper folders are submodules. Folders that start with `.` or `_`, `node_modules`, and folders with no feature and no step file beneath them are left out. Written `modules.groups` entries still work beside it: a written group with the name or the root of a discovered group wins, written modules merge with the discovered ones of the same root (a written module replaces the discovered one of its name), and `modules: []` opts a group out of module discovery. A discovered group is a declared group everywhere: `-g`, `-m`, `list`, step scoping, feature placement and the report read the same groups as when they are written out. `Config.resolve()` takes a new `baseDir` option, the folder that holds the config, which `discover` is read relative to; the CLI and the project loader pass it. A `discover` folder that does not exist, is not a folder, or is resolved without `baseDir` is the new `AM1025` (exit code 2). The `AM2504` message for a group or module the tree declares and the config does not now names the folder of the node's steps and suggests `modules.discover`.
- f14a16091: `autometa env check` says, before a run, whether this machine in this profile has the env the selected scenarios need. It loads the project as `verify` does, reads the `.env` files and the process environment once for the profile, and reports each node a selected scenario runs on as `ok`, `skipped` (a `requires` that is not met, under `env.onMissing: "skip"`) or `failed` ([AM2524](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2524) or [AM2525](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2525), with the run's own message), using the same function the run asks when a feature's first scenario starts. It never prints a value. The exit code is `0` when every selected node is `ok`, `7` when some are and some are not, and `78` when none is; a project that does not load, an unknown profile, a missing path, a bad tag expression and a `.env` file that does not parse exit as `verify` does (`2`, or `3` for a file that threw). `--json` prints the `autometa.env-check/v1` document: the head every command's document has, then `status`, `files`, `notices`, `counts` and `nodes`. `-g`, `-m`, `-t`, `-e`, `-c` and feature paths select as they do for `verify`. `checkEnv`, `ENV_CHECK_SCHEMA`, `ENV_PARTIAL_EXIT_CODE` and `ENV_UNAVAILABLE_EXIT_CODE` are exported. Exit codes `7` and `78` in the reference's table are now returned. `verify` is unchanged and reads no env value.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- 0a982efbd: Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 5d31903a6: fix(project,cli): a diagnostic thrown while a project file loads is reported under its own code (D-137)

  A step, support or event file that throws a diagnostic while it loads (`AM2502`, a `defineHttpSteps` mapping with a mistyped key's `AM4501`, `AM2313`, a second root's `AM2533`) was reported by `autometa verify`, `steps`, the preflight of `autometa run` and the standalone runtime as `AM1109` ("a project file threw"), with the real code only inside the stack. It is now reported as that diagnostic: its own code, its text as the message, the file and the line, with no stack. The exit code is still `3`, because the finding is marked `loading`, and it is a load error whatever its code.

  - `@autometa/project`: `ProjectDiagnostic.code` widens from `ProjectDiagnosticCode` to `ProjectDiagnosticCode | AutometaCode` (any `` `AM${number}` ``, a new exported type), and `ProjectDiagnostic` gains `loading?: boolean`. `exitCodeOfDiagnostics` answers `3` for a finding with `loading: true`. `AM1109` narrows to a file that threw something that is not a diagnostic (a diagnostic one level down an error's `cause`, or the reason of an unhandled rejection, counts as a diagnostic). The `AM2533` special case folds into the rule: it is no longer one of the introspection codes (`INTROSPECTION_CODES` and `INTROSPECTION_RULES` lose it). New exports: `thrownDiagnosticOf` and `loadingDiagnostic`.
  - `@autometa/cli`: the headline code of these findings changes in `verify`, `steps` and the preflight's text, and a `loading` finding carries `"details": { "loading": true }` in a command document. A script that counts `AM1109` sees fewer. The standalone runtime throws a `ProjectError` with that one finding (exit code `3`) where it threw `StepLoadError`; `StepLoadError` (`AM1109`) remains for other causes. The preflight softens a `loading` finding for a file no selected feature can see to a warning, as it does `AM1109`.

  See [a diagnostic thrown while a file loads](https://bendat.github.io/autometa/docs/reference/error-codes#a-diagnostic-thrown-while-a-file-loads).

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 68e4c4abb: Two `autometa run` processes in one project no longer clash on the module cache. Each run now bundles into a folder of its own (`modules/<format>/<host>-<pid>-<random>/`, which holds the aggregate entry too), so a second run no longer removes the bundle the first is importing (AM1109 "Cannot find module .../**modules**.cjs"). A run removes its own folder when the process exits and clears the folders of runs that are gone. The compiled config is now written to a temporary file and renamed, so a run never loads half of it. `builder.outDir` still works, with the run folder inside it, and the `outDir` that `builder.hooks` receive is now that run folder, not `<outDir>/<format>`. A cache folder outside the project (`AUTOMETA_CACHE_DIR` in the OS temp folder) now works: when the folder a bundle or the compiled config is written to cannot reach the project's `node_modules`, that folder gets a `node_modules` link to it (the nearest one at or above the project root, as the default cache uses), so `@autometa/autometa` and the other packages the bundle imports by name are found by Node at run time, exactly as from the project, instead of failing with AM1002. If the folder already holds a different `node_modules`, the run stops with the new AM1023. The compiled config is now `configs/<hash>/config.cjs` in the cache folder.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- d3ebfbd98: The `autometa` command has one entry point. `@autometa/cli` exports `runCli`, the function its bin runs, and the bin in `@autometa/autometa` calls it, so the two no longer differ. A usage error (an unknown option, a missing argument) run through `@autometa/autometa` now exits with code 2 and prints its message once; it exited 1 and printed the message twice.
- f20e35063: Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

  `@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).

- 4402c7a3b: feat(cli): add `autometa generate openapi`

  - `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
  - `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
  - `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
  - `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
  - New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.

- 292611ecc: `autometa run`'s preflight now names a node whose env would fail, before a host starts. For each selected node that a scenario runs on and whose env would fail when its feature starts (a required key no layer sets or a value that does not parse, [AM2524](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2524), or a `requires` that is not met under `env.onMissing: "fail"`, [AM2525](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2525)) it prints an `Env` section with the node, the number of selected scenarios that will fail on it and the run's own message, and never a value. The run goes on and those scenarios fail as they did, so the exit code without `--strict` is unchanged; `--strict` now stops on it with exit code `4`. A node the run would skip prints nothing, and neither does `--no-preflight`. A `.env` file that does not parse is an AM1014 warning, and the run goes on. The preflight shares `autometa env check`'s per-node step on the project it already loaded.
- da5065e59: feat(project): shared config discovery, the project root rule, and unknown-key checks

  - New package `@autometa/project` with `findConfig`, `requireConfig` and `resolveProjectRoot`. Config is found with `-c/--config`, then `AUTOMETA_CONFIG`, then an upward search of at most 50 folders (`autometa.config.<ext>`, then the shortest `autometa.<name>.config.<ext>`). A missing explicit file is `AM1001` and exits with code 2.
  - The folder holding the config is the project root. The CLI now resolves `roots`, group roots, `events` and globs from the config against it, not against the folder you run from. Patterns typed on the command line stay relative to the folder you run from. Native runners still start where you ran the command and receive absolute feature patterns when the two differ.
  - `AM1006` is a temporary warning, printed once per run, when a config path exists under the working folder but now resolves elsewhere. It names the entry and both locations, and is removed in a later minor release.
  - `autometa run -c <file>` now reaches Vitest, Jest and Playwright: the CLI sets the absolute path of the loaded config as `AUTOMETA_CONFIG` for the runner it starts.
  - Unknown config keys are reported as `AM1004`: a key close to a known one is an error with a "did you mean" hint, any other is a warning, and the new `--strict` flag makes every unknown key an error (exit code 2). `@autometa/config` adds `Config.source` (the raw `defineConfig` input) and `findUnknownConfigKeys`.
  - The CLI cache is now `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root, so bundled modules resolve the project's dependencies from a subfolder or a monorepo package.

- 5fac76852: Introspection mode and the preflight, after review. A step file that Autometa's own loader cannot import but the test runner may (a bare module name that only a Vite alias, tsconfig `paths` or Jest `moduleNameMapper` entry maps, a package that refuses to be required such as `vitest`, a `jest` or `vi` global) is now `AM1110`, a warning, instead of an `AM1109` error that stopped `autometa run` with exit 3. The file is reported under "Not checked", and `--strict` does not count it. A relative import that does not exist is still `AM1109`. A timer or handle a project file leaves running during the preflight is reported (`AM1105`) and then cleared or closed, so the CLI can exit. The detectors are switched off when a load ends, so a `child_process` or `fs` function a dependency captured during the load works as the original afterwards. The `@autometa/events` bus is swapped for an empty one during a load, so a listener an events file registers at the top level no longer runs twice. `copyFile` checks only its destination. An unrelated error thrown after a caught blocked call is reported as `AM1109`. A function a dependency captured during one load is checked again by the next load in the same process, instead of staying switched off for good. The preflight never reports or closes the process's own stdin, stdout or stderr, even when a step file's `console.log` is what created a piped stdout. A timer or handle one file leaves running is reported for that file but cleared only after every file has loaded, so a later file that awaits it (a support file's `ready` promise) no longer stalls the preflight. A timer a `node_modules` dependency starts is still reported (AM1105, a warning) but is no longer cleared, because the cached dependency cannot start it again. The loader-limit text in AM1110 shows paths with forward slashes.
- 8e66873a4: Add the quarantine file, `autometa.quarantine.json` in the project root: the place for a scenario that fails for a known reason, with a `reason`, an `owner`, a `since` day, and optionally `expires`, `issue` and `$schema`. An entry names a scenario by `feature` and `scenario` (and `rule`), or by an `@id:<value>` tag with `id`; `example` narrows an outline to the rows whose named cells equal the given strings. `@autometa/project` reads and matches the file (`parseQuarantine`, `matchQuarantine`, `quarantineFindings` and `holdsFor` from `@autometa/project/pure`; `ProjectModel.quarantine`; `FeatureEntry.quarantine`; a `now` option on `loadProject` and `loadProjectSync`) and reports `AM7001` (the file is invalid: an error, exit `2` from every command that loads the project), `AM7002` (an entry has expired: an error), `AM7003` (an entry matches no scenario: a warning) and `AM7004` (an entry matches more than one scenario, or two entries match one: an error). `autometa verify` fails with exit `4` for `AM7002` and `AM7004`; the preflight of `autometa run` prints them and the run goes on, and `--strict` stops it with `4`. `AM2402` is now the plan warning for a leftover `@failing` or `@fails` tag, with the quarantine entry to write in its place (a warning, `4` under `--strict`), reported by `verify`, `steps` and the preflight; the findings carry `details.entry` in the command documents. A run does not hold a quarantined scenario yet. In `@autometa/executor` the run-time `DeprecationWarning` for those tags is gone.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 7b7a19866: `autometa run` writes the plan's recorded bindings into the definitions manifest it writes after its preflight, so every Vitest, Jest and Playwright worker runs the definition the plan bound each step to instead of matching it again. The standalone runtime is handed the preflight's model, bindings included, and runs them too. `--no-preflight`, `--dry-run` and a preflight that left a file half-loaded still write a static manifest with no bindings, and workers match as before.
- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 043b3f58a: Two scenarios of one feature with the same name in different Rules no longer share a history: the rule's name joins the history key when another scenario of the feature has the name, which is when a quarantine entry needs `rule`. Every other key is unchanged. For the scenarios in a Rule that did share a name, the old points are given to neither.

  `autometa verify` and the preflight of `autometa run` warn with AM2114 when two scenarios cannot be told apart (the same Rule and name, and no `@id:` tag). It is not an error: `verify` still exits `0`, and `--strict` exits `4`. One `@id:` value on two or more scenarios of the project is an error, AM2115, naming each of them: `verify` exits `4`, `run` prints it and goes on, and `--strict` stops it. A tag on a feature or a rule that has several scenarios counts. An `@id:` with no value is no longer read as an id by the report.

  `@autometa/project/pure` exports `isNamedBy`, `namingRule` and `rowCellsKey`.

- c0fda9e8b: A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

  `autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.

- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 443b009ac: The config's `runner` key is optional, and `"standalone"` is a valid value for it. With no `runner`, or with `runner: "standalone"`, `autometa run` uses the built-in runtime, as `--standalone` does; a config that names `"vitest"`, `"jest"` or `"playwright"` runs on that host exactly as before. `--standalone` still forces the built-in runtime whatever the config names. `autometa run` no longer picks a host from a `vitest.config.*`, `jest.config.*` or `playwright.config.*` file in the project: no valid config could reach that fallback before, because `runner` was required, so no existing project changes. Documented in the configuration and CLI references.
- 1b12183df: Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

  In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

  `FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.

- f2a58eef6: Keep feature files apart in a run with workers, show how the run goes, and reserve the `@perf` tags. A feature file with a `@serial` tag (on the feature, a rule, a scenario, an outline or an Examples block) or one that the new `test.serial` list names (paths or globs relative to the project root, files or folders) runs last and alone: the files that are not serial run first on the workers, and when the last of them is done every worker but one is ended (`AfterAll` and worker fixtures close) and the serial files run one after another, in file order, on the one that is left. The terminal report follows that order. With one worker nothing changes. The worker that is left starts the serial files only after every worker that was ended has finished its teardown (or has gone), so nothing a teardown holds is still in use. A run never starts more workers than it has files that are not serial, and the summary's `| Workers: n` shows the number that was started.

  An entry of `test.serial` is matched against the feature files the run has, not against the disk, so `"."`, a folder or a glob covers a feature under a hidden folder (`roots.features: [".specs/features"]`) as it does any other. A feature outside the project root (a feature root or a group root such as `../shared/features`) is covered the same way, by an entry that starts with `../`; such a feature is no longer left out of the match, so its entry no longer gives `AM1027` and the file runs alone.

  `AM1027` (warning, exit `4` under `--strict`) is a `test.serial` entry that matches no feature file, found by `autometa verify` and the preflight of `autometa run`.

  On a terminal, a run with workers draws one status line below its output, redrawn in place: `Running 3 of 18 features on 4 workers · 31 passed · 1 failed · a.feature, b.feature`. It is cleared before anything else is written, and is not drawn on CI, a pipe or a file. A worker now masks its own stdout and stderr with the secrets it registered before it sends them, and the main process masks them again with its own.

  The tag `@perf` and every tag that starts with `@perf:` are reserved for the performance mode and do nothing: `AM1028` (warning, exit `4` under `--strict`) names the tag and asks for a rename, from `autometa verify`, `autometa steps` and the preflight. The CLI reference gains a "Reserved tags" section, and there is a how-to page, "Run feature files in parallel".

  `AM1029` (error, exit `2`) is an entry of `test.serial` that names no path: empty, blank or only slashes. `"."` or `"./"` is the project root, so every file runs alone. `@autometa/config` exports `SERIAL_BLANK_CODE` and `serialEntryPath`.

  `@autometa/project` exports `AM1027`, `AM1028` and the type `ReservedTagUse`; a feature of the model carries `reservedTags`.

- dea0b0df3: feat(cli): `autometa run --watch` reruns the features a saved file reaches on the standalone runtime (D-152, D-153)

  `--watch` on the standalone runtime starts a supervisor that watches the project and the keyboard and never loads the project's code. Every run, the first and each rerun, is an ordinary `autometa run` in a fresh process, told which files changed. The run decides what they reach with the plan its preflight built: a feature file is itself, a step file reaches the features bound to its definitions, a support, event, config, quarantine or `.env` file reaches every feature in the selection, and any other code file is placed by the import graph of the bundle (esbuild, in memory). A change during a run is queued, not cancelled; a rerun starts 100 ms after the last change. Keys on a terminal: `a` all, `f` failed, Enter again, `q` quit; Ctrl-C ends the watch with exit code 130. `AM3510` is the new error for a project folder that cannot be watched. Under Vitest, Jest and Playwright `--watch` keeps handing over to the runner.

  `autometa verify --changed` uses the same import graph: a changed helper counts as a change to each step, support or event file that imports it, directly or through other files, and a helper nothing imports reaches no feature (it was named and left out before).

  A step file that registers no definition itself (a shared suite or a helper listed in `roots.steps`) is placed by the files that import it, in watch mode and in `verify --changed`, instead of reaching nothing. The config is an entry of the import graph, so a file it imports reaches every feature.

  Every run the watch starts repeats every option of `autometa run`, including `--no-exclude` and `--workers`; a spec lists the command's options and fails when one is neither repeated nor named as not repeated.

  A step file that registers hooks and no steps (`hooks.steps.ts`) reruns the features its hooks apply to instead of "Nothing to rerun": every feature its node feeds for a hook with no `tags` or a run-level hook, and the features a `tags` expression selects for a tag-limited hook (every feature when the expression cannot be read). `autometa verify --changed` places such a file the same way.

  With `--watch --workers n`, the features that failed in a worker are kept for the `f` key: the run reads each worker's scenario views, so a feature that failed to load in the main process (AM2108) no longer hides the ones that failed in workers, and a worker that ended on a feature file puts that file on the list.

  A step file that registers a definition and also exports a value another step file imports reaches the features of both, in watch mode and in `verify --changed`: the files that import it are followed whatever it registers. A rerun also covers what a changed file affected in the run before, which the watch keeps in the cache folder (`watch/<session>/consumers.json`, one record for each watch: the supervisor makes a session id when the watch starts and gives it to every run in `AUTOMETA_WATCH_SESSION`, so two watches of one project do not overwrite each other; the watch removes its folder when it ends, and the next watch removes the ones a killed watch left more than a day ago), so removing the last hook of a file or narrowing a hook's `tags` reruns the features it used to apply to. Where there is no earlier load (`autometa verify --changed`, or the first run of a watch), a changed step file that registers nothing and that nothing imports reaches the whole selection, and the note says so.

  The watcher never looks into `node_modules`, `.git`, `.autometa`, the cache folder, `builder.outDir` or what `--format messages` writes. On macOS and Windows it makes one native recursive watch on the project root (FSEvents, ReadDirectoryChangesW), so no folder of the project is held open and a running watch does not stop you renaming or moving one (Windows refuses to rename a folder that has its own watcher). On Linux, where Node's recursive mode is written in JavaScript and fails the whole watch when a folder it is about to list is removed, the watcher lists the project itself and keeps one `fs.watch` for each folder: a folder that is removed while the watch reads the project is skipped, and a folder that another one replaced at the same path (moved away, another moved in) is watched again and its files reported. `AM3510` stays for a project folder that cannot be read. The consumers record is written to a temporary file and renamed into place.

  A hook with several `tags` entries reruns the features any one of them selects, as the run applies the hook (the entries are joined with `or`, by the executor's own `hookMatchesTags`, which `@autometa/executor` now exports), and not only those every entry selects.

  A folder that is removed, moved out of the project or moved into an ignored folder while a watch runs is reported with every file the watcher had seen in it and below it (the system reports the folder alone, which no rerun reacts to), so removing a folder of step files reruns what their definitions served.

  One rule places a code file that is reached through the import graph, in watch mode and in `autometa verify --changed`: a save reruns every feature that used anything defined in the saved file or in any file that imports it, as of now or as of the last run. Each module in the file's reverse-import closure (the file included) contributes the features that use a step definition or a hook whose registration source is that module (the module that called `Given` or `Before`, a helper as well as an entry; hooks by their tags), and the features the record of the run before holds for that module. The record is keyed by that module, so a helper that registers steps or hooks has its own previous consumers, and a hook a helper no longer registers (`if (enabled) Before(...)`, now disabled) reruns what it applied to. Nothing is filtered by the kind of module, and "Reaches no feature" is said only when the whole closure contributes nothing. An unreadable import graph or tag expression still reruns everything.

  A save that removes an import still reaches what the import led to: the watch keeps, beside the consumers, what each module imported at the last run (`watch/<session>/imports.json`, written the same way and removed with the session), and a changed file also reruns what the modules it reached at the last run and no longer reaches affected then. `bills.steps.ts` that drops its import of a helper registering a global `Before` reruns the features the helper applied to, not only the ones `bills.steps.ts` and its importers reach. `autometa verify --changed` has no earlier run and is unchanged.

- c99cae97b: `autometa run --standalone --workers <n> --format messages` writes the Messages stream (D-149). Until now it was a usage error with more than one worker.

  The CLI's own process writes the head of `run.ndjson` (`meta`, every feature's source, document and pickles, the definitions, `testRunStarted`) and its end (`testRunFinished`), once. Each worker runs a mapper in worker mode, is handed the feature file's pickles as the main process wrote them so that its `testCase` messages point at pickles that are in the file, and sends each scenario as one batch when it finishes; the main process appends the batches as they arrive. Every `testCaseStarted`, and every `testRunHookStarted` of a hook a worker ran, carries the worker's number as `workerId`. The file is in arrival order, not file order; apart from ids, worker ids and order it is the stream of a run with one worker, and `@cucumber/query`, Cucumber's HTML formatter and the Autometa Report read it the same. A hook or step definition that two workers each found is written once. When a worker ends while it had a feature file, the scenarios it finished are in the file as they were, and the main process writes what the worker could not: the scenario that was running is a test case whose last step is a failed hook step carrying the AM3501 failure, each scenario of the file that had not started is a skipped test case with the outcome record reason `worker-ended`, and a run hook the worker left open ends as failed. A scenario the worker was retrying ends with the attempt it was waiting for, failed with the same error, so no attempt is left saying it will be retried, and a repeated scenario whose worker ended during a later repetition gets that repetition as a failed test case of the same pickle. The end of the stream is `success: false` with the worker and its file in `message`.

  `@autometa/messages` (additive): `MessagesMapper` gets `workerContext()`, `featureEnvelopes(uri)`, `startWorker(context)`, `adoptFeature(uri, envelopes)` and `finishWorker({ timestamp })`; `MessagesMapper` also gets `noteWorkerBatch` and `lostWorkerEnvelopes`; `MessagesFormatter` gets `workerContext()`, `featureEnvelopes(uri)`, `append(envelopes)` (which writes a worker's batch whole and drops a `hook` or `stepDefinition` the file already has) and `workerEnded(...)` (what a worker that ended left out); `startWorkerMessages` is the worker's half (a mapper listening to the process's events that sends each scenario's envelopes as a batch); `loadedFeatureOf`, and the types `WorkerContext`, `LostScenario`, `HookRole`, `WorkerMessages`, `WorkerMessagesOptions` and `Envelope`. The failure hook of a scenario that failed outside every step is allocated once for the run, so workers that each need it share one `hook` message. A write that fails while appending a worker's batch is one AM3106 warning, and the file takes nothing more from the workers.

  `@autometa/cli`: the worker protocol's `hello` carries the stream's context, `run` carries the feature file's envelopes and workers send `envelopes` messages. Internal, as the protocol was; the protocol version is unchanged.

- 539341a9c: Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

  `worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

  `@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.

- 8584f0baf: Standard (TC39) decorators and `accessor` fields now compile under the standalone runtime. `@autometa/cli` moves its runtime esbuild from 0.18 to 0.28: esbuild lowers decorators from 0.21, and 0.18 refused them ("Transforming JavaScript decorators to the configured target environment is not supported yet"). The compile options the CLI passes are unchanged and nothing else in them needed adapting: the default `builder.target` of `node20` lowers decorators and `accessor` for Node 20 and 22, and a `tsconfig.json` with `experimentalDecorators: true` still gives legacy decorators. A `builder.target` of `esnext` leaves decorators in the bundle, which Node cannot parse.

  The check before a run read step files with jiti, whose compiler fails on `accessor` and silently compiles standard decorators as legacy ones, so `autometa run`, `steps`, `verify` and `env check` stopped on a decorated file (AM1109) or ran it differently from the run. The CLI now hands a file that has decorators or `accessor` fields to esbuild first, through a new `transformSource` option of `loadProject` in `@autometa/project` (the CLI sets it; jiti still turns the result into modules). While a `transformSource` is set, jiti's disk cache is off, because what a hook does can depend on the `tsconfig.json` and a file it leaves alone today it may rewrite later; the checks compile each step file on every run as a result.

  A rewritten file keeps its line numbers: esbuild's inline source map is composed with jiti's own and kept by file path, and `@autometa/scopes` and the preflight's detectors read a position in the rewritten code back to the line the author wrote it on, so `autometa steps` and the preflight name a step registered below a decorated class on its own line, for standard and for legacy decorators.

- 7a3849cc2: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

- b4c11870f: The Messages stream now masks with the redactor of `@autometa/env`, so one run has one redactor and one mask. A value declared `.secret()` in any env the run read is masked in `run.ndjson` (as written, URL-encoded, base64 and in a query string) with its key's mask, `‹CAFE_TOKEN›`, as errors, `log` and the HTTP capture already did. Before, the stream knew only environment variables with secret-looking names, and masked them with `***`.

  `--format messages` registers those named variables with the env redactor under their own names (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`), as the fallback D-55 item 5 keeps. A base64 attachment is masked too, searched as bytes with `redactBytes`.

  `@autometa/messages` drops `createLiteralRedactor`, `REDACTION_MASK`, the `Redactor` type and the `redact` option of the mapper and the formatter. A tool that writes the stream from code calls `registerSecrets({ NAME: value })` from `@autometa/env`. A value shorter than six characters is no longer masked (the floor was three).

  The removals are a public API change, which would be a major bump. The bump is `minor` because `@autometa/messages` is unreleased (0.0.0): nothing published changes.

- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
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

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- bf305b87a: A block of a feature file that holds nothing to run is a warning, AM2113: a scenario or an outline with no steps, an outline with no example rows, a `Rule:` with no scenarios, a feature with no scenarios, or a Background with no steps. `autometa verify`, `autometa steps` and the preflight of `autometa run` print it with the file and line of the block. It is not an error: `verify` still exits `0`, and `--strict` exits `4`. The project model gains `emptyBlocks` on each feature, and the CLI prints the file and line of a located preflight warning.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 3c7dc2cb9: `autometa steps` and `autometa verify` now refuse a feature path typed on the command line that does not exist, as `autometa run` already does: AM1207, exit code 2, naming every missing path. `steps` checks it before the config loads, and under `--json` prints it in `diagnostics`; `verify` reports it as an error of the `parse` stage, which blocks the later stages. A glob that matches no file is still a pattern, not a path, and keeps AM1205.
- 3327f48d7: Step files load from folders whose path contains `~`, such as a Windows short-name temp folder (`C:\Users\RUNNER~1\...`). The CLI imported them by a `file:` URL that wrote `~` as `%7E`, which Vite's module runner did not decode, so a run inside Vitest failed with AM1109 ("Does the file exist?").
- da9e1d4d7: The module loader that compiles TypeScript config and step files now keeps `@autometa/*` and `@cucumber/*` external, as the standalone module compiler already does. A tsconfig `paths` alias to package sources no longer makes esbuild bundle the ESM-only `@cucumber/gherkin`.
- 0df4fa86b: `--format messages` leaves out definitions that lie outside the project root on Windows too: backslash separators and absolute paths on another drive are recognised, and a definition kept inside the project is written with forward slashes.
- b6538bcf7: `autometa run` now stops when a feature path typed on the command line does not exist. The error names the path, and the run exits with code `2`, the usage-error code, so a typo in a path is no longer reported as a failed test. Before, `autometa run --standalone features/nope.feature` printed `AM1205` as a warning and exited `1`. The check runs before the config loads, so the standalone runtime, Vitest, Jest and Playwright all give the same answer, and one error names every missing path. The new code is `AM1207`. A glob that matches no file is unchanged: it still reports `AM1205` (or `AM1019` under Playwright). `@autometa/project` exports the `AM1207` diagnostic code.
- 01885b12a: The standalone runtime now places features and filters steps with the shared rules in `@autometa/project/pure` instead of its own copy. Behaviour is unchanged for valid projects: the same node per feature and the same visible steps in the same order, which a differential test over thirteen fixture projects checks against the old code. Equal-rank step definitions keep registration order, as in the earlier fix; where two definitions of the same rank match one step, the earlier-registered one wins.

  One visible change: a directory-scoped feature (`hoistedFeatures.scope: "directory"`) under a folder that names a group or module the config does not declare, with `hoistedFeatures.strict` on (the default), now stops the run with `AM2108` and exit code 2, printed on one line without a stack trace. It stopped the run before, with a plain error and exit code 1; the message now names the feature relative to the project root.

- 91e218894: Two layouts where files sit outside the project folder now run. With `AUTOMETA_CACHE_DIR` (or `--cache-dir`) outside the project, the compiled config and step files find the packages of every `node_modules` the project sees, not only the nearest one, so a project whose Autometa is installed in a workspace folder above it no longer stops with AM1002 "Cannot find module". And the standalone runtime names step files correctly when the bundle is written through a link (a `node_modules` that is a symlink, or a temp folder on macOS): it no longer stops with AM1010 "the manifest is stale", and a failed step points at your file.
- 5e7df2e26: fix(cli): give each project its own cache folder under a shared `node_modules`. Sibling packages in a monorepo that resolve the same `node_modules/.cache/autometa` no longer share one cache, so concurrent runs cannot clobber each other's compiled output. The cache is now `node_modules/.cache/autometa/<hash of project root>` in that case; `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` are unchanged.
- 90da97dfd: The standalone runtime checks a definitions manifest (AM1010) and reports step locations in a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` as it does in the default cache folder; it only skips the check when `builder.sourcemap` is not `inline`.
- 9cecf3a62: The standalone runtime (`autometa run --standalone`) now runs `beforeAll` and `afterAll` around the tests of their suite, and only when a test beneath the suite runs, like Vitest, Jest and Playwright. They used to run immediately when the feature was registered, so `feature.started` and `feature.completed` fired back to back before any scenario, and feature-level and rule-level persistent scope hooks ran before the scenarios they belong to. The runtime also waits for the events of a feature where every scenario is skipped before it starts the run, one feature at a time in registration order. If reporting a feature at that point throws, the run continues and a warning with the code `AM3103` names the feature and its file.
- e1eadf54d: Fix ESM entry points that failed to load in plain Node: `@autometa/autometa` re-exported executor types as runtime values, and `@autometa/cli` imported `source-map-support/register` without the `.js` extension.
- 7b863ac9b: Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
- 3f1edff89: `@autometa/events` is now a declared dependency of the cli and the suite tree, which load it at run time. Before,
  it was found only through another package's install, which a strict installer does not provide.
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

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- d00f39bee: Fix publish workflow to trigger correctly on releases
- 5eb7f5b3e: One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
- e5c286b09: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 1b8169786: fix(cli): `autometa list` fixes from review

  - A tag on an `Examples` block now keeps its outline in `-t` selections (and so in the listing and matrix), as a run does. `@autometa/project` gives `ScenarioInput` an optional `exampleTags`, one list per Examples block, and `resolveProject` uses it.
  - `-m` on a nested module (`-m api/orders/items`) no longer reports its group as empty or drops its job from a `--by module` matrix.
  - A group's `args` repeat the `-m` the listing was narrowed with, so the job runs only what was counted.
  - An invalid `list` option now has a code, AM1016, and still exits 2.
  - Shard weight counts only the example rows of the Examples blocks a tag expression keeps (`ScenarioInput.exampleRows`, `ScenarioModel.selectedExamples`).
  - Feature paths with glob characters are escaped in the arguments `list` gives to `run`.
  - Under Jest and Playwright, `autometa run` expands each feature argument (glob, relative to the working folder) and passes every file as an anchored, regex-escaped expression for exactly that file, so `case+1.feature` and the glob-escaped `case[[]1[]].feature` match only themselves. An argument that matches no file passes unchanged.
  - `autometa run` starts Jest, Playwright and Vitest with Node from the runner's own JavaScript entry file, with the arguments as an array and no shell, so a regular-expression feature filter is not rewritten by `sh` or `cmd.exe`. Without a resolvable entry it falls back to the `.bin` command (through a shell on Windows only).
  - `autometa list` also escapes `+` in a feature path (`case[+]1.feature`), which the glob expansion reads as a quantifier.

- 545d248db: `autometa list` leaves out the scenarios `test.skipTag` skips (`@skip` by default) from its counts, matrices and shards,
  and says how many once: a line in the text listing, `skipped` in the JSON, stderr with `--format github-matrix`.
- 974cb1bfa: `autometa run --standalone --format messages` now describes a suite-tree project's definitions. Each `stepDefinition` and `hook` message carries a `sourceReference` with the project-relative file and line (it was empty for steps and absolute for hooks), under the id the executor reports, so `stepDefinitionIds` and `hookId` in the test cases resolve. Each definition is written once instead of once per feature. The hooks the tree's executor registers for itself (scenario cleanups, the feature's store and cleanups) keep one id each across features and are written as named hooks (`Autometa: scenario cleanups`, `Autometa: feature store`, `Autometa: feature cleanups`) with an empty `sourceReference`, so a cleanup that throws shows as a failed hook step. Builder projects are unchanged.
- e4553c6e4: `@autometa/messages/terminal`: what a host that draws scenarios needs beyond the view.

  - `TerminalReport.scenario(view, place?)` takes a `ScenarioPlace`: `project` is written dim after the scenario's name (`[chromium]`), for a host that runs the same features in several projects, and `attemptsAllowed` says how many attempts this scenario may make, so a flaky pass reads `passed on attempt 2 of 3` for a host whose retries are set per test.
  - A heading or a scenario with an empty `keyword` is drawn as its name alone, for a test that has no Gherkin.
  - `formatSummaryLine(counts, { environment?, color? })` is the line that ends a run, which the standalone runtime and the Playwright reporter both write. `@autometa/cli` writes its summary line through it; its output is unchanged. `held` counts the scenarios a quarantine entry holds (`Held: 1`, after the failures and before `Skipped`).
  - `@autometa/messages/view` exports `fileUrlToPath`, which reads a `file://` URL as a path (`file:///C:/repo/a.ts` is `C:/repo/a.ts`, `%20` is a space), on any platform.

- 31f8873a8: Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
- 9248b0ddb: fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

  - `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi` when the project has `@autometa/autometa` installed (so a project with only that and a host package can compile and run it), and from `@autometa/openapi` otherwise, so a project that installs `@autometa/cli` and `@autometa/openapi` keeps working. `--check` makes the same choice. `generateOpenapi` and `runGenerateOpenapi` take a `runtimeImport` option for the package the files import from; with none they write `@autometa/openapi`, so standalone use is unchanged. Only folders generated in a project that has `@autometa/autometa` change: regenerate with `autometa generate openapi`, which rewrites the two import lines (`--check` reports the files as changed until you do).
  - `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
  - `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.

- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 7b91bf026: `autometa verify`'s bind stage takes the rows that run from the plan's kept Examples blocks (`rowsThatRun`) instead of working out the tag expression again from the parsed feature. It still reads the parsed feature for a step with more distinct texts than the model keeps, so every kept row of such a step is checked.
- c55005fae: `@autometa/autometa`, `@autometa/cli` and `@autometa/types` now ship a README. The package page on npm shows what each package is, how to install it, a minimal feature, step and config taken from the Quick start, the commands of the `autometa` command, and links to the docs site.
- 669adeacb: `autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
- a63c47343: Publish 1.0.0-rc.0 packages and fix CI workflows
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 0a8b76869: `autometa run` registers the secret-looking `process.env` variables with the redactor when the run starts, not only when `--format messages` is on, so errors on the console are masked in every run. `--format messages` no longer registers them itself.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- ee88fce32: The report's Autometa line, the stream's `meta` and `autometa --version` name the installed `@autometa/autometa`
  release. The run record carries the CLI's own version as `cli`, and the report shows it beside the release.
- 35e32a93c: The standalone reporter shows a step's location with forward slashes on every platform (`src/features/a.feature:3:5`), as
  every other displayed path does. On Windows it showed backslashes.
- 52ebafc0b: `reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- fa33083cc: Fix `@scope(<group>)` so it does not downgrade module-inferred feature scope when the feature file lives under a configured module directory.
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

- ef4b3973f: refactor(cli): split the standalone run into a plan and an execution (D-144)

  `autometa run --standalone` now builds a plan first (the feature files, the project model, the compiled bundle with esbuild's metafile, the catalogue of definitions, and every feature registered) and then executes it in the same process. Nothing a run prints or returns changes. The module compiler's result carries the bundle's `metafile`, so a later slice can read the import graph.

- 76de2ab2d: `autometa run --standalone` files every scenario under its own feature (and its rule or outline), instead of under the first feature's header, and keeps scenarios that share a name in different features apart. Before, `Apples › count` failing and `Pears › count` passing printed one `✓ Scenario: count` with no error text and exit code 1; now the failure and its error show under `Feature: Apples`. A feature, rule or outline with no name prints as `Feature: (unnamed)`, and two of them stay apart.
- d9b5cd372: `autometa run --standalone` reports every scenario that ended pending as skipped, with its reason, instead of passed. That covers a scenario with a `Pending(...)` or `ToDo(...)` step, a step that calls `skip(reason)`, and a scenario whose node `requires` a variable the profile does not set. It prints `○ Scenario: ...` with `Reason: ...` under it and counts it under `Skipped`, not `Passed`. The exit code stays `0` when nothing failed, as Vitest and Playwright already show it. Before, a CI job with a missing secret printed `✓` and `Passed: 2` for both scenarios of a gated group. The `Pending:` count is now only for scenarios declared pending in their scope and for dry runs. A skipped scenario no longer prints its hook output, which is shown for failed scenarios only. The standalone runtime now implements `skipCurrentTest`, the call the executor makes at the end of such a scenario.
- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- 96e00ad0a: An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
- Updated dependencies [c49c8c8c0]
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [d0dda18f2]
- Updated dependencies [9f818f0b9]
- Updated dependencies [201ccf8f0]
- Updated dependencies [0d5190b80]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [3142b5a80]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [b6538bcf7]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [3f1edff89]
- Updated dependencies [051d8e0bb]
- Updated dependencies [8782b3eba]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [b0c03b209]
- Updated dependencies [1dde2163b]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [635f00897]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [f89d6e706]
- Updated dependencies [3fa9189a2]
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
- Updated dependencies [d118451fe]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [834e85810]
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
- Updated dependencies [a8c9ffff6]
- Updated dependencies [e5c286b09]
- Updated dependencies [51411ed5f]
- Updated dependencies [602da8b46]
- Updated dependencies [f46b07b90]
- Updated dependencies [fac10ff17]
- Updated dependencies [10efd1bcd]
- Updated dependencies [1d0133ea7]
- Updated dependencies [79111df2d]
- Updated dependencies [8c3da4753]
- Updated dependencies [84c7df10f]
- Updated dependencies [c6ea7e490]
- Updated dependencies [0bc2dcc7c]
- Updated dependencies [976247563]
- Updated dependencies [fc546dd78]
- Updated dependencies [7b6311518]
- Updated dependencies [6748714df]
- Updated dependencies [3011f3c48]
- Updated dependencies [453a5449e]
- Updated dependencies [1f406f786]
- Updated dependencies [5b804345e]
- Updated dependencies [9e0a2ed72]
- Updated dependencies [6df2d461b]
- Updated dependencies [212793aa2]
- Updated dependencies [99d2eaabc]
- Updated dependencies [115dbd20a]
- Updated dependencies [3cfb52105]
- Updated dependencies [73bc0adbe]
- Updated dependencies [4ea88795e]
- Updated dependencies [28c6f7ae8]
- Updated dependencies [5c7b69c54]
- Updated dependencies [a7c662117]
- Updated dependencies [a0c588380]
- Updated dependencies [c2340f7cc]
- Updated dependencies [98dde2613]
- Updated dependencies [915b66fb5]
- Updated dependencies [86550968d]
- Updated dependencies [366cd9f79]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [15f6f1e5c]
- Updated dependencies [d6408eab9]
- Updated dependencies [fdcdb4c57]
- Updated dependencies [a7cb693f1]
- Updated dependencies [4de963837]
- Updated dependencies [109c32fec]
- Updated dependencies [a053b01e1]
- Updated dependencies [b124a885e]
- Updated dependencies [5b29db86f]
- Updated dependencies [8a036353b]
- Updated dependencies [05e97b012]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [5c55049a3]
- Updated dependencies [19ea2eb19]
- Updated dependencies [194871e06]
- Updated dependencies [1b8169786]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [9bdf2b6b4]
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
- Updated dependencies [68e4c4abb]
- Updated dependencies [e33352c35]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [d5f63bf24]
- Updated dependencies [a717edd15]
- Updated dependencies [6956ac7e2]
- Updated dependencies [e6f5e895e]
- Updated dependencies [f20e35063]
- Updated dependencies [4402c7a3b]
- Updated dependencies [bcf76a3f1]
- Updated dependencies [31f8873a8]
- Updated dependencies [7fe229953]
- Updated dependencies [9248b0ddb]
- Updated dependencies [4c2efd592]
- Updated dependencies [1688317d4]
- Updated dependencies [0c7157b45]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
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
- Updated dependencies [bce4f5bbe]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [9b68b80e0]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [ee88fce32]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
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
- Updated dependencies [72c70b867]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [f6a6af76b]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [b4c11870f]
- Updated dependencies [5c402dae9]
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
- Updated dependencies [1bd3dbe54]
- Updated dependencies [f6871287f]
- Updated dependencies [71334e0a8]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [de7f60efe]
- Updated dependencies [373439e50]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0
  - @autometa/events@1.0.0
  - @autometa/messages@1.0.0
  - @autometa/config@1.0.0
  - @autometa/project@1.0.0
  - @autometa/suite-tree@1.0.0
  - @autometa/http@2.0.0
  - @autometa/env@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0
  - @autometa/openapi@1.0.0

## 1.0.0-rc.11

### Patch Changes

- Updated dependencies [201ccf8f0]
- Updated dependencies [373439e50]
  - @autometa/messages@1.0.0-rc.1
  - @autometa/http@2.0.0-rc.9
  - @autometa/suite-tree@1.0.0-rc.2

## 1.0.0-rc.10

### Patch Changes

- Updated dependencies [fac10ff17]
- Updated dependencies [de7f60efe]
  - @autometa/http@2.0.0-rc.8
  - @autometa/suite-tree@1.0.0-rc.1

## 1.0.0-rc.9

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

- 9944e94ac: **Breaking:** one head on every command's JSON document, and `autometa steps` exits `4` on an error finding.

  `autometa verify --json`, `autometa steps --json` and `autometa list --json` (or `--format json`) now start with the same eight fields, in this order: `schema`, `autometaVersion`, `ok`, `exitCode`, `profile`, `tags`, `selection` and `diagnostics`. Each document is printed on standard output for every exit code the command sets: `steps` and `list` used to print nothing on stdout for a config, selection or load error (exit `2` or `3`) and put the error on stderr; under `--json` they now print the head with the error in `diagnostics`, and nothing on stderr. An error of the argument parser and an unexpected error stay text on stderr. `--format github-matrix` and the text formats are unchanged. The schemas stay `autometa.*/v1`: 1.0 has not shipped.

  - `autometa.verify/v1`: `selection.profile` and `selection.tags` move to top-level `profile` and `tags`. `summary: { features, scenarios, steps: { resolved, undefined, ambiguous, outOfScope } }` becomes `counts: { features, scenarios, steps, resolved, undefined, ambiguous, outOfScope, stepData }`; `steps` is the number of steps checked, and `undefined`, `ambiguous`, `outOfScope` and `stepData` are the number of diagnostics of those kinds in the same document. `rev`, `stages`, `next` and `selection.changed` are unchanged, and `rev` comes after the head.
  - `autometa.steps/v1`: gains `autometaVersion`, `ok` and `exitCode`. The `undefined[]`, `ambiguous[]`, `outOfScope[]`, `stepData[]` and `warnings[]` lists are removed: each entry is a diagnostic (`code`, `location` the feature and line, `scope` the node, `details.step`, `details.candidates`; a warning's `detail` is `details.detail`). Read `.undefined[]` as `.diagnostics[] | select(.code == "AM2101")`. `counts` gains `features` and `resolved`. `wholeProject`, `unused[]`, `limits[]` and `unchecked[]` are unchanged.
  - `autometa.list/v1`: gains `autometaVersion`, `ok`, `exitCode`, `selection` (`paths` is always `[]`) and `diagnostics`. Warnings that went to stderr are in `diagnostics` under `--json`, and still go to stderr for text and `github-matrix`. `groups`, `modules`, `features`, `shards` and `root` are unchanged.
  - `autometa steps` exits `4` when the report holds an error (an undefined, ambiguous or out-of-scope step, or a table or doc string that does not fit its definition), as `autometa verify` does, with or without `--strict`. `--strict` makes a warning fail too. It used to exit `0` whatever it found unless `--strict` was given. `autometa run`'s preflight is unchanged: it reports and the run goes on.
  - Exports: `listProject` returns `{ listing, warnings, root }` instead of the listing; `Listing` and `StepsReport` have no `schema`; `VerifySummary` is replaced by `StepCounts`, and `VerifyDiagnostic` extends the new `Diagnostic`. New: `CommandDocumentHead`, `Diagnostic`, `DocumentSelection`, `StepsDocument`, `ListDocument`, `stepsDocument` and `listDocument`.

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

- 8044e6ac5: `autometa verify`, `autometa steps` and the plan now check each bound step's table and doc string against the definition it binds to, on a suite-tree project, before a run: a feature that gives a step a table its definition does not declare is `AM2302`, a doc string it does not declare is `AM2309`, and a table or doc string the definition declares (not `.optional()`) that the feature does not give is `AM2301` or `AM2309`. Each is an error at the feature file's line, with the code and message the step's start gives, and it names the definition's file and line. Breaking: a project that passed `verify` and has such a step now fails the `resolve` stage (exit 4). A run without `verify` is unchanged: the preflight prints the finding and the scenario fails with the same code when the step starts. The steps report (`autometa.steps/v1`) gains `stepData` and `counts.stepData`. `@autometa/project` exports `AM2301`, `AM2302` and `AM2309`, records `table` and `docString` on a model's `ScenarioStep`, and reads `stepDataProblems` from a live table.

  `verify`'s `bind` stage now converts a suite-tree project's arguments with the parameter types of the feature's own node. It found no registry for a tree before, counted every step as unreachable and checked nothing; a transformer that throws is now `AM2110` at the feature line, and one that reads the scenario's world is left for the run. A tree parameter type's transformer is called with the world a match gives it.

- 0454d5ee0: The standalone runtime no longer supports builder projects (D-67). `AUTOMETA_STANDALONE_LEGACY` and the code it chose are gone: every run goes through the project model, and a project with features and no suite tree runs on an empty tree, so each step is reported as undefined. A group the tree gives no node is an empty node (`AM2532`) and no longer fails its feature (`AM2112` is retired). `autometa verify` and `autometa steps` no longer read builder environments, and `@autometa/runner` is no longer a dependency; `@autometa/suite-tree` is, because the runtime builds environments with it. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

- a70fb8723: `autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.

### Minor Changes

- 4bfdbb6b4: A feature that cannot be placed (`AM2108`: a directory or `@scope` tag names a group the config does not declare) now fails that feature alone under `autometa run --standalone`, as it does under Vitest, Jest and Playwright (D-63), instead of stopping the whole run with exit code 2. The other features run, the console report lists the feature as a failed scenario, the exit code is 1, and `--format messages` writes it as a failed test-run hook (see the feature-failure record). The preflight of `autometa run` still prints the error but no longer stops the run for it, under any runner; `--strict` stops it with exit code 4. `autometa steps` and `autometa verify` still report it with exit code 2.
- ba4f51f12: A config file that throws while it is loading is now reported as `AM1002`, names the config file, prints the cause's stack, and exits 3 (was an unlabelled stack trace and exit 1). A config that loads but fails schema validation is unchanged: the validation error, exit 1. `@autometa/project` exports `AM1002`, `configLoadFailure` and `isConfigValidationError`. The signal-to-exit-code mapping for native runners (128 plus the signal number) is now the tested function `runnerExitCode`. The error-code registry gains the `AM1002` section and a planned `AM3303` section.
- 357705477: Diagnostics and exit codes. These are behaviour changes on the RC line, which is why the bump is minor and not patch.

  - **Invalid `--tags` expression (AM1206).** An expression that does not parse used to let the raw `@cucumber/tag-expressions` error escape (for `"@a and"` or `"not"`, only `empty stack`) and the CLI exited 1. It is now a coded `AM1206` error that quotes the expression, names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or a hook's `tags`), and hints at a dangling operator. The CLI checks the expression before starting any runner and exits 2. `@autometa/project` and `@autometa/executor` throw the new `TagExpressionError`, so the Vitest plugin, Jest transformer and Playwright loader print the same message. `@autometa/executor` now depends on `@autometa/project`.
  - **Exit codes.** A usage error from the argument parser (an unknown option, a missing argument) now exits 2 (was 1). A step or support file that throws or fails to compile while loading in the standalone runtime now exits 3 (was 1), reported as `AM1109` with the files being loaded. Failed scenarios still exit 1. When a native runner (Vitest, Jest, Playwright) exits non-zero, `autometa run` now exits with the runner's own code, and a runner killed by a signal gives 128 plus the signal number (130 for Ctrl+C); before, the signal case reported success. Scripts that test for exactly `1` should test for non-zero. The error-code registry's exit-code table says which codes are returned now.
  - **After-step hook errors.** When a step handler and an `AfterStep` hook both fail, the handler's error stays the primary failure and the hook's error is attached, with both messages in the message text. The hook's error used to replace the handler's.

- 6a86815e7: `autometa run --standalone --format messages` now writes a feature that fails before any scenario runs (a feature that cannot be placed, `AM2108`, or one with no suite tree to run on, `AM2506`) to `run.ndjson`. It is a failed `BEFORE_TEST_RUN` hook after `testRunStarted` (`testRunHookStarted`, then a `FAILED` `testRunHookFinished` with the exception) plus an `application/vnd.autometa.feature-failure+json` attachment with the code, the feature and the node, so Cucumber's HTML, pretty and JUnit formatters show it. Before, only the console report and the exit code showed it. The console report and the exit code are unchanged, and no test case is invented for the feature.
- 02eb35989: Add `autometa run --format messages[:path]` (short `-f`): the standalone runtime writes the run as Cucumber Messages (NDJSON), by default to `reports/run.ndjson`, with environment variables that look like secrets masked. An unsupported or empty `--format` stops the run with `AM1012` and exit code 2; under a native runner, in a dry run, or when the file cannot be written, `AM3104` warns and the run goes on.
- bfcb86e7c: feat(cli): add `autometa list`, a machine-readable listing of groups and modules for CI job matrices

  - `autometa list [--groups] [--modules] [--json]` lists what `autometa run -g/-m` would run. It loads the project through `@autometa/project`, and honours `-c`, `-e`, `-g`, `-m` and `-t`.
  - `--json` prints a stable, versioned document (`autometa.list/v1`) with counts, an `empty` flag and the exact `autometa run` arguments for each group and module.
  - `--format github-matrix [--by group|module]` prints a ready-made `strategy.matrix`, leaving out anything the tag expression leaves with no scenarios.
  - An unknown group or module is AM1201, AM1202 or AM1203 and exits 2, as is an invalid tag expression (AM1206).

- e27c175cd: feat(cli): `autometa list --by feature` and `--shards N`, to split a suite into CI jobs by feature file

  - `--features` (or `--by feature` with `text` or `json`) lists the feature files with something to run, each with its scenario count, weight and exact `autometa run` arguments.
  - `--format github-matrix --by feature` makes one job per feature file.
  - `--shards N` splits the feature files into at most `N` jobs of about the same weight (scenarios, with an outline counting one per example row), deterministically: the same project and flags always give the same shards. In a matrix each job runs `autometa run <flags> <paths>`; in JSON the listing gains `features` and `shards`.
  - An invalid `--shards` value, or `--shards` with `--by group` or `--by module`, is a usage error and exits 2.

- 35658de9c: `autometa run` now checks the project before it starts a service or a runner (the preflight). It loads the project with its step files, plans it, and prints the findings to standard error, grouped by kind and file. A project with nothing to report prints nothing. Config, selection and load errors (a step file that throws, `AM1109`; a guard violation, `AM1108`) stop the run with exit code `2` or `3`, and `3` outranks `2`. Undefined, ambiguous and out-of-scope steps and the warnings `AM1101` to `AM1105` are printed and the run continues; `--strict` stops with the new exit code `4`. Skip it with `--no-preflight` or `AUTOMETA_PREFLIGHT=0` (for one minor release). It does not run under `--dry-run` and runs once at startup under `--watch`. Step files are now imported in the CLI process for Vitest, Jest and Playwright runs too, which adds roughly 150 to 230 milliseconds to a small project.
- ea5256e1d: feat(cli): `autometa run` writes a project manifest and hands it to Vitest, Jest and Playwright

  Before it starts a native runner, `autometa run` loads the project once, writes a static manifest (`autometa.project/v1`) to `<cache folder>/manifests/<rev>.json`, and starts the runner with `AUTOMETA_MANIFEST` set to it. Every worker reads the same project instead of resolving it again. The manifest records the profile (`-e`), the tag filter (`--tags` over `AUTOMETA_TAGS` over the config) and the selection (`-g`, `-m`, paths), so each combination gets its own file.

  - An `AUTOMETA_MANIFEST` you set yourself is left alone.
  - No manifest is written for `--standalone`, when no native runner is found, or in `--watch` mode.
  - If the manifest cannot be written, `AM1013` is a warning and the runner resolves the project itself.
  - The CLI's own cache-folder code is gone: it uses `resolveProjectCacheDir` from `@autometa/project`, so the manifest lands where `getProject` and the docs expect. The folder is unchanged.

- 3efe7ec2d: feat(cli): the standalone runtime places features and picks step files through the project model

  `autometa run --standalone` (and `autometa run` when no native runner is found) now asks `featureEntry` from `@autometa/project/runtime`, the function the Vitest, Jest and Playwright adapters call, which node each feature runs on, which events, support and step files that node loads, and which steps environment it runs in. The visibility rules come from `@autometa/project/pure`; the CLI's own step-file discovery, group inference and scoping code is no longer on the default path. Step and support files are still bundled with esbuild, from your `builder` settings, but no file runs until a feature needs it.

  - Support roots (`roots.support`, `roots.hooks`, `roots.app`, `roots.parameterTypes`) and `events` still load, as they always have in the standalone runtime.
  - `AUTOMETA_MANIFEST` is read as the adapters read it: when it names a manifest, the profile and file lists come from that file. A manifest that lists every step is checked (AM1010) as in the adapters: the bundle's inline source map gives each step the file it was written in. With a custom cache folder or a `builder.sourcemap` other than `inline` the check is skipped for the run.
  - `-g` and `-m` still narrow the step roots when the config has `modules.relativeRoots`.
  - A step file no feature can see is no longer imported, so one that throws no longer stops the run with `AM1109`. The error now names the file that failed, not every file.
  - A group feature whose group exports no steps environment runs in the only environment loaded, instead of stopping with "No steps environment found for group". With several environments and none for the group, the error names the node and the groups that have one.
  - A project with features and no step files still runs and reports undefined steps.

- 87415d525: feat(cli): add `autometa steps`, which reports undefined, ambiguous, out-of-scope and unused steps across the project without running anything. It loads the project with its step definitions, resolves `-g`, `-m`, `-t`, `-e` and feature paths as `run` does, and plans it with `planProject`. Text or `--json` (schema `autometa.steps/v1`); exit `0` by default, `4` under `--strict` for an undefined, ambiguous or out-of-scope step or a warning, `2` for a config or selection error, `3` when a step file throws while it loads. Also exports `stepsProject` and `buildStepsReport`.
- 7fbd41886: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- d91497ee8: `autometa run` writes a definitions manifest whenever its preflight ran, and a static one under `--no-preflight`, `--dry-run` or a preflight that could not finish. The preflight's model is written as it is, so no step file is imported a second time. `runPreflight` returns that `model`, and `prepareRunManifest` takes it. A manifest is written even when the preflight left a file half-loaded, but then it is static, because that file's definitions are unknown. With `--format messages`, the standalone runtime names steps and hooks by the project model's ids, as the executor reports them (`buildCatalogue` takes an `ids` map).
- faa0ba0ff: `modules.discover` reads the groups and modules from folders. Name a folder relative to the config (`modules: { discover: "src/groups" }`): each folder under it that holds a feature or a step file (`node.ts`, `*.steps.ts`, `*.step.ts`) is a group named and rooted by its folder, each folder under a group is a module, and deeper folders are submodules. Folders that start with `.` or `_`, `node_modules`, and folders with no feature and no step file beneath them are left out. Written `modules.groups` entries still work beside it: a written group with the name or the root of a discovered group wins, written modules merge with the discovered ones of the same root (a written module replaces the discovered one of its name), and `modules: []` opts a group out of module discovery. A discovered group is a declared group everywhere: `-g`, `-m`, `list`, step scoping, feature placement and the report read the same groups as when they are written out. `Config.resolve()` takes a new `baseDir` option, the folder that holds the config, which `discover` is read relative to; the CLI and the project loader pass it. A `discover` folder that does not exist, is not a folder, or is resolved without `baseDir` is the new `AM1025` (exit code 2). The `AM2504` message for a group or module the tree declares and the config does not now names the folder of the node's steps and suggests `modules.discover`.
- f14a16091: `autometa env check` says, before a run, whether this machine in this profile has the env the selected scenarios need. It loads the project as `verify` does, reads the `.env` files and the process environment once for the profile, and reports each node a selected scenario runs on as `ok`, `skipped` (a `requires` that is not met, under `env.onMissing: "skip"`) or `failed` ([AM2524](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2524) or [AM2525](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2525), with the run's own message), using the same function the run asks when a feature's first scenario starts. It never prints a value. The exit code is `0` when every selected node is `ok`, `7` when some are and some are not, and `78` when none is; a project that does not load, an unknown profile, a missing path, a bad tag expression and a `.env` file that does not parse exit as `verify` does (`2`, or `3` for a file that threw). `--json` prints the `autometa.env-check/v1` document: the head every command's document has, then `status`, `files`, `notices`, `counts` and `nodes`. `-g`, `-m`, `-t`, `-e`, `-c` and feature paths select as they do for `verify`. `checkEnv`, `ENV_CHECK_SCHEMA`, `ENV_PARTIAL_EXIT_CODE` and `ENV_UNAVAILABLE_EXIT_CODE` are exported. Exit codes `7` and `78` in the reference's table are now returned. `verify` is unchanged and reads no env value.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- 0a982efbd: Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 5d31903a6: fix(project,cli): a diagnostic thrown while a project file loads is reported under its own code (D-137)

  A step, support or event file that throws a diagnostic while it loads (`AM2502`, a `defineHttpSteps` mapping with a mistyped key's `AM4501`, `AM2313`, a second root's `AM2533`) was reported by `autometa verify`, `steps`, the preflight of `autometa run` and the standalone runtime as `AM1109` ("a project file threw"), with the real code only inside the stack. It is now reported as that diagnostic: its own code, its text as the message, the file and the line, with no stack. The exit code is still `3`, because the finding is marked `loading`, and it is a load error whatever its code.

  - `@autometa/project`: `ProjectDiagnostic.code` widens from `ProjectDiagnosticCode` to `ProjectDiagnosticCode | AutometaCode` (any `` `AM${number}` ``, a new exported type), and `ProjectDiagnostic` gains `loading?: boolean`. `exitCodeOfDiagnostics` answers `3` for a finding with `loading: true`. `AM1109` narrows to a file that threw something that is not a diagnostic (a diagnostic one level down an error's `cause`, or the reason of an unhandled rejection, counts as a diagnostic). The `AM2533` special case folds into the rule: it is no longer one of the introspection codes (`INTROSPECTION_CODES` and `INTROSPECTION_RULES` lose it). New exports: `thrownDiagnosticOf` and `loadingDiagnostic`.
  - `@autometa/cli`: the headline code of these findings changes in `verify`, `steps` and the preflight's text, and a `loading` finding carries `"details": { "loading": true }` in a command document. A script that counts `AM1109` sees fewer. The standalone runtime throws a `ProjectError` with that one finding (exit code `3`) where it threw `StepLoadError`; `StepLoadError` (`AM1109`) remains for other causes. The preflight softens a `loading` finding for a file no selected feature can see to a warning, as it does `AM1109`.

  See [a diagnostic thrown while a file loads](https://bendat.github.io/autometa/docs/reference/error-codes#a-diagnostic-thrown-while-a-file-loads).

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 68e4c4abb: Two `autometa run` processes in one project no longer clash on the module cache. Each run now bundles into a folder of its own (`modules/<format>/<host>-<pid>-<random>/`, which holds the aggregate entry too), so a second run no longer removes the bundle the first is importing (AM1109 "Cannot find module .../**modules**.cjs"). A run removes its own folder when the process exits and clears the folders of runs that are gone. The compiled config is now written to a temporary file and renamed, so a run never loads half of it. `builder.outDir` still works, with the run folder inside it, and the `outDir` that `builder.hooks` receive is now that run folder, not `<outDir>/<format>`. A cache folder outside the project (`AUTOMETA_CACHE_DIR` in the OS temp folder) now works: when the folder a bundle or the compiled config is written to cannot reach the project's `node_modules`, that folder gets a `node_modules` link to it (the nearest one at or above the project root, as the default cache uses), so `@autometa/autometa` and the other packages the bundle imports by name are found by Node at run time, exactly as from the project, instead of failing with AM1002. If the folder already holds a different `node_modules`, the run stops with the new AM1023. The compiled config is now `configs/<hash>/config.cjs` in the cache folder.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- d3ebfbd98: The `autometa` command has one entry point. `@autometa/cli` exports `runCli`, the function its bin runs, and the bin in `@autometa/autometa` calls it, so the two no longer differ. A usage error (an unknown option, a missing argument) run through `@autometa/autometa` now exits with code 2 and prints its message once; it exited 1 and printed the message twice.
- f20e35063: Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

  `@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).

- 4402c7a3b: feat(cli): add `autometa generate openapi`

  - `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
  - `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
  - `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
  - `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
  - New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.

- 292611ecc: `autometa run`'s preflight now names a node whose env would fail, before a host starts. For each selected node that a scenario runs on and whose env would fail when its feature starts (a required key no layer sets or a value that does not parse, [AM2524](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2524), or a `requires` that is not met under `env.onMissing: "fail"`, [AM2525](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/error-codes.md#am2525)) it prints an `Env` section with the node, the number of selected scenarios that will fail on it and the run's own message, and never a value. The run goes on and those scenarios fail as they did, so the exit code without `--strict` is unchanged; `--strict` now stops on it with exit code `4`. A node the run would skip prints nothing, and neither does `--no-preflight`. A `.env` file that does not parse is an AM1014 warning, and the run goes on. The preflight shares `autometa env check`'s per-node step on the project it already loaded.
- da5065e59: feat(project): shared config discovery, the project root rule, and unknown-key checks

  - New package `@autometa/project` with `findConfig`, `requireConfig` and `resolveProjectRoot`. Config is found with `-c/--config`, then `AUTOMETA_CONFIG`, then an upward search of at most 50 folders (`autometa.config.<ext>`, then the shortest `autometa.<name>.config.<ext>`). A missing explicit file is `AM1001` and exits with code 2.
  - The folder holding the config is the project root. The CLI now resolves `roots`, group roots, `events` and globs from the config against it, not against the folder you run from. Patterns typed on the command line stay relative to the folder you run from. Native runners still start where you ran the command and receive absolute feature patterns when the two differ.
  - `AM1006` is a temporary warning, printed once per run, when a config path exists under the working folder but now resolves elsewhere. It names the entry and both locations, and is removed in a later minor release.
  - `autometa run -c <file>` now reaches Vitest, Jest and Playwright: the CLI sets the absolute path of the loaded config as `AUTOMETA_CONFIG` for the runner it starts.
  - Unknown config keys are reported as `AM1004`: a key close to a known one is an error with a "did you mean" hint, any other is a warning, and the new `--strict` flag makes every unknown key an error (exit code 2). `@autometa/config` adds `Config.source` (the raw `defineConfig` input) and `findUnknownConfigKeys`.
  - The CLI cache is now `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root, so bundled modules resolve the project's dependencies from a subfolder or a monorepo package.

- 5fac76852: Introspection mode and the preflight, after review. A step file that Autometa's own loader cannot import but the test runner may (a bare module name that only a Vite alias, tsconfig `paths` or Jest `moduleNameMapper` entry maps, a package that refuses to be required such as `vitest`, a `jest` or `vi` global) is now `AM1110`, a warning, instead of an `AM1109` error that stopped `autometa run` with exit 3. The file is reported under "Not checked", and `--strict` does not count it. A relative import that does not exist is still `AM1109`. A timer or handle a project file leaves running during the preflight is reported (`AM1105`) and then cleared or closed, so the CLI can exit. The detectors are switched off when a load ends, so a `child_process` or `fs` function a dependency captured during the load works as the original afterwards. The `@autometa/events` bus is swapped for an empty one during a load, so a listener an events file registers at the top level no longer runs twice. `copyFile` checks only its destination. An unrelated error thrown after a caught blocked call is reported as `AM1109`. A function a dependency captured during one load is checked again by the next load in the same process, instead of staying switched off for good. The preflight never reports or closes the process's own stdin, stdout or stderr, even when a step file's `console.log` is what created a piped stdout. A timer or handle one file leaves running is reported for that file but cleared only after every file has loaded, so a later file that awaits it (a support file's `ready` promise) no longer stalls the preflight. A timer a `node_modules` dependency starts is still reported (AM1105, a warning) but is no longer cleared, because the cached dependency cannot start it again. The loader-limit text in AM1110 shows paths with forward slashes.
- 8e66873a4: Add the quarantine file, `autometa.quarantine.json` in the project root: the place for a scenario that fails for a known reason, with a `reason`, an `owner`, a `since` day, and optionally `expires`, `issue` and `$schema`. An entry names a scenario by `feature` and `scenario` (and `rule`), or by an `@id:<value>` tag with `id`; `example` narrows an outline to the rows whose named cells equal the given strings. `@autometa/project` reads and matches the file (`parseQuarantine`, `matchQuarantine`, `quarantineFindings` and `holdsFor` from `@autometa/project/pure`; `ProjectModel.quarantine`; `FeatureEntry.quarantine`; a `now` option on `loadProject` and `loadProjectSync`) and reports `AM7001` (the file is invalid: an error, exit `2` from every command that loads the project), `AM7002` (an entry has expired: an error), `AM7003` (an entry matches no scenario: a warning) and `AM7004` (an entry matches more than one scenario, or two entries match one: an error). `autometa verify` fails with exit `4` for `AM7002` and `AM7004`; the preflight of `autometa run` prints them and the run goes on, and `--strict` stops it with `4`. `AM2402` is now the plan warning for a leftover `@failing` or `@fails` tag, with the quarantine entry to write in its place (a warning, `4` under `--strict`), reported by `verify`, `steps` and the preflight; the findings carry `details.entry` in the command documents. A run does not hold a quarantined scenario yet. In `@autometa/executor` the run-time `DeprecationWarning` for those tags is gone.
- 358fde4db: A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
- 7b7a19866: `autometa run` writes the plan's recorded bindings into the definitions manifest it writes after its preflight, so every Vitest, Jest and Playwright worker runs the definition the plan bound each step to instead of matching it again. The standalone runtime is handed the preflight's model, bindings included, and runs them too. `--no-preflight`, `--dry-run` and a preflight that left a file half-loaded still write a static manifest with no bindings, and workers match as before.
- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 043b3f58a: Two scenarios of one feature with the same name in different Rules no longer share a history: the rule's name joins the history key when another scenario of the feature has the name, which is when a quarantine entry needs `rule`. Every other key is unchanged. For the scenarios in a Rule that did share a name, the old points are given to neither.

  `autometa verify` and the preflight of `autometa run` warn with AM2114 when two scenarios cannot be told apart (the same Rule and name, and no `@id:` tag). It is not an error: `verify` still exits `0`, and `--strict` exits `4`. One `@id:` value on two or more scenarios of the project is an error, AM2115, naming each of them: `verify` exits `4`, `run` prints it and goes on, and `--strict` stops it. A tag on a feature or a rule that has several scenarios counts. An `@id:` with no value is no longer read as an id by the report.

  `@autometa/project/pure` exports `isNamedBy`, `namingRule` and `rowCellsKey`.

- c0fda9e8b: A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

  `autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.

- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 443b009ac: The config's `runner` key is optional, and `"standalone"` is a valid value for it. With no `runner`, or with `runner: "standalone"`, `autometa run` uses the built-in runtime, as `--standalone` does; a config that names `"vitest"`, `"jest"` or `"playwright"` runs on that host exactly as before. `--standalone` still forces the built-in runtime whatever the config names. `autometa run` no longer picks a host from a `vitest.config.*`, `jest.config.*` or `playwright.config.*` file in the project: no valid config could reach that fallback before, because `runner` was required, so no existing project changes. Documented in the configuration and CLI references.
- 1b12183df: Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

  In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

  `FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.

- f2a58eef6: Keep feature files apart in a run with workers, show how the run goes, and reserve the `@perf` tags. A feature file with a `@serial` tag (on the feature, a rule, a scenario, an outline or an Examples block) or one that the new `test.serial` list names (paths or globs relative to the project root, files or folders) runs last and alone: the files that are not serial run first on the workers, and when the last of them is done every worker but one is ended (`AfterAll` and worker fixtures close) and the serial files run one after another, in file order, on the one that is left. The terminal report follows that order. With one worker nothing changes. The worker that is left starts the serial files only after every worker that was ended has finished its teardown (or has gone), so nothing a teardown holds is still in use. A run never starts more workers than it has files that are not serial, and the summary's `| Workers: n` shows the number that was started.

  An entry of `test.serial` is matched against the feature files the run has, not against the disk, so `"."`, a folder or a glob covers a feature under a hidden folder (`roots.features: [".specs/features"]`) as it does any other. A feature outside the project root (a feature root or a group root such as `../shared/features`) is covered the same way, by an entry that starts with `../`; such a feature is no longer left out of the match, so its entry no longer gives `AM1027` and the file runs alone.

  `AM1027` (warning, exit `4` under `--strict`) is a `test.serial` entry that matches no feature file, found by `autometa verify` and the preflight of `autometa run`.

  On a terminal, a run with workers draws one status line below its output, redrawn in place: `Running 3 of 18 features on 4 workers · 31 passed · 1 failed · a.feature, b.feature`. It is cleared before anything else is written, and is not drawn on CI, a pipe or a file. A worker now masks its own stdout and stderr with the secrets it registered before it sends them, and the main process masks them again with its own.

  The tag `@perf` and every tag that starts with `@perf:` are reserved for the performance mode and do nothing: `AM1028` (warning, exit `4` under `--strict`) names the tag and asks for a rename, from `autometa verify`, `autometa steps` and the preflight. The CLI reference gains a "Reserved tags" section, and there is a how-to page, "Run feature files in parallel".

  `AM1029` (error, exit `2`) is an entry of `test.serial` that names no path: empty, blank or only slashes. `"."` or `"./"` is the project root, so every file runs alone. `@autometa/config` exports `SERIAL_BLANK_CODE` and `serialEntryPath`.

  `@autometa/project` exports `AM1027`, `AM1028` and the type `ReservedTagUse`; a feature of the model carries `reservedTags`.

- dea0b0df3: feat(cli): `autometa run --watch` reruns the features a saved file reaches on the standalone runtime (D-152, D-153)

  `--watch` on the standalone runtime starts a supervisor that watches the project and the keyboard and never loads the project's code. Every run, the first and each rerun, is an ordinary `autometa run` in a fresh process, told which files changed. The run decides what they reach with the plan its preflight built: a feature file is itself, a step file reaches the features bound to its definitions, a support, event, config, quarantine or `.env` file reaches every feature in the selection, and any other code file is placed by the import graph of the bundle (esbuild, in memory). A change during a run is queued, not cancelled; a rerun starts 100 ms after the last change. Keys on a terminal: `a` all, `f` failed, Enter again, `q` quit; Ctrl-C ends the watch with exit code 130. `AM3510` is the new error for a project folder that cannot be watched. Under Vitest, Jest and Playwright `--watch` keeps handing over to the runner.

  `autometa verify --changed` uses the same import graph: a changed helper counts as a change to each step, support or event file that imports it, directly or through other files, and a helper nothing imports reaches no feature (it was named and left out before).

  A step file that registers no definition itself (a shared suite or a helper listed in `roots.steps`) is placed by the files that import it, in watch mode and in `verify --changed`, instead of reaching nothing. The config is an entry of the import graph, so a file it imports reaches every feature.

  Every run the watch starts repeats every option of `autometa run`, including `--no-exclude` and `--workers`; a spec lists the command's options and fails when one is neither repeated nor named as not repeated.

  A step file that registers hooks and no steps (`hooks.steps.ts`) reruns the features its hooks apply to instead of "Nothing to rerun": every feature its node feeds for a hook with no `tags` or a run-level hook, and the features a `tags` expression selects for a tag-limited hook (every feature when the expression cannot be read). `autometa verify --changed` places such a file the same way.

  With `--watch --workers n`, the features that failed in a worker are kept for the `f` key: the run reads each worker's scenario views, so a feature that failed to load in the main process (AM2108) no longer hides the ones that failed in workers, and a worker that ended on a feature file puts that file on the list.

  A step file that registers a definition and also exports a value another step file imports reaches the features of both, in watch mode and in `verify --changed`: the files that import it are followed whatever it registers. A rerun also covers what a changed file affected in the run before, which the watch keeps in the cache folder (`watch/<session>/consumers.json`, one record for each watch: the supervisor makes a session id when the watch starts and gives it to every run in `AUTOMETA_WATCH_SESSION`, so two watches of one project do not overwrite each other; the watch removes its folder when it ends, and the next watch removes the ones a killed watch left more than a day ago), so removing the last hook of a file or narrowing a hook's `tags` reruns the features it used to apply to. Where there is no earlier load (`autometa verify --changed`, or the first run of a watch), a changed step file that registers nothing and that nothing imports reaches the whole selection, and the note says so.

  The watcher never looks into `node_modules`, `.git`, `.autometa`, the cache folder, `builder.outDir` or what `--format messages` writes. On macOS and Windows it makes one native recursive watch on the project root (FSEvents, ReadDirectoryChangesW), so no folder of the project is held open and a running watch does not stop you renaming or moving one (Windows refuses to rename a folder that has its own watcher). On Linux, where Node's recursive mode is written in JavaScript and fails the whole watch when a folder it is about to list is removed, the watcher lists the project itself and keeps one `fs.watch` for each folder: a folder that is removed while the watch reads the project is skipped, and a folder that another one replaced at the same path (moved away, another moved in) is watched again and its files reported. `AM3510` stays for a project folder that cannot be read. The consumers record is written to a temporary file and renamed into place.

  A hook with several `tags` entries reruns the features any one of them selects, as the run applies the hook (the entries are joined with `or`, by the executor's own `hookMatchesTags`, which `@autometa/executor` now exports), and not only those every entry selects.

  A folder that is removed, moved out of the project or moved into an ignored folder while a watch runs is reported with every file the watcher had seen in it and below it (the system reports the folder alone, which no rerun reacts to), so removing a folder of step files reruns what their definitions served.

  One rule places a code file that is reached through the import graph, in watch mode and in `autometa verify --changed`: a save reruns every feature that used anything defined in the saved file or in any file that imports it, as of now or as of the last run. Each module in the file's reverse-import closure (the file included) contributes the features that use a step definition or a hook whose registration source is that module (the module that called `Given` or `Before`, a helper as well as an entry; hooks by their tags), and the features the record of the run before holds for that module. The record is keyed by that module, so a helper that registers steps or hooks has its own previous consumers, and a hook a helper no longer registers (`if (enabled) Before(...)`, now disabled) reruns what it applied to. Nothing is filtered by the kind of module, and "Reaches no feature" is said only when the whole closure contributes nothing. An unreadable import graph or tag expression still reruns everything.

  A save that removes an import still reaches what the import led to: the watch keeps, beside the consumers, what each module imported at the last run (`watch/<session>/imports.json`, written the same way and removed with the session), and a changed file also reruns what the modules it reached at the last run and no longer reaches affected then. `bills.steps.ts` that drops its import of a helper registering a global `Before` reruns the features the helper applied to, not only the ones `bills.steps.ts` and its importers reach. `autometa verify --changed` has no earlier run and is unchanged.

- c99cae97b: `autometa run --standalone --workers <n> --format messages` writes the Messages stream (D-149). Until now it was a usage error with more than one worker.

  The CLI's own process writes the head of `run.ndjson` (`meta`, every feature's source, document and pickles, the definitions, `testRunStarted`) and its end (`testRunFinished`), once. Each worker runs a mapper in worker mode, is handed the feature file's pickles as the main process wrote them so that its `testCase` messages point at pickles that are in the file, and sends each scenario as one batch when it finishes; the main process appends the batches as they arrive. Every `testCaseStarted`, and every `testRunHookStarted` of a hook a worker ran, carries the worker's number as `workerId`. The file is in arrival order, not file order; apart from ids, worker ids and order it is the stream of a run with one worker, and `@cucumber/query`, Cucumber's HTML formatter and the Autometa Report read it the same. A hook or step definition that two workers each found is written once. When a worker ends while it had a feature file, the scenarios it finished are in the file as they were, and the main process writes what the worker could not: the scenario that was running is a test case whose last step is a failed hook step carrying the AM3501 failure, each scenario of the file that had not started is a skipped test case with the outcome record reason `worker-ended`, and a run hook the worker left open ends as failed. A scenario the worker was retrying ends with the attempt it was waiting for, failed with the same error, so no attempt is left saying it will be retried, and a repeated scenario whose worker ended during a later repetition gets that repetition as a failed test case of the same pickle. The end of the stream is `success: false` with the worker and its file in `message`.

  `@autometa/messages` (additive): `MessagesMapper` gets `workerContext()`, `featureEnvelopes(uri)`, `startWorker(context)`, `adoptFeature(uri, envelopes)` and `finishWorker({ timestamp })`; `MessagesMapper` also gets `noteWorkerBatch` and `lostWorkerEnvelopes`; `MessagesFormatter` gets `workerContext()`, `featureEnvelopes(uri)`, `append(envelopes)` (which writes a worker's batch whole and drops a `hook` or `stepDefinition` the file already has) and `workerEnded(...)` (what a worker that ended left out); `startWorkerMessages` is the worker's half (a mapper listening to the process's events that sends each scenario's envelopes as a batch); `loadedFeatureOf`, and the types `WorkerContext`, `LostScenario`, `HookRole`, `WorkerMessages`, `WorkerMessagesOptions` and `Envelope`. The failure hook of a scenario that failed outside every step is allocated once for the run, so workers that each need it share one `hook` message. A write that fails while appending a worker's batch is one AM3106 warning, and the file takes nothing more from the workers.

  `@autometa/cli`: the worker protocol's `hello` carries the stream's context, `run` carries the feature file's envelopes and workers send `envelopes` messages. Internal, as the protocol was; the protocol version is unchanged.

- 539341a9c: Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

  `worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

  `@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.

- 8584f0baf: Standard (TC39) decorators and `accessor` fields now compile under the standalone runtime. `@autometa/cli` moves its runtime esbuild from 0.18 to 0.28: esbuild lowers decorators from 0.21, and 0.18 refused them ("Transforming JavaScript decorators to the configured target environment is not supported yet"). The compile options the CLI passes are unchanged and nothing else in them needed adapting: the default `builder.target` of `node20` lowers decorators and `accessor` for Node 20 and 22, and a `tsconfig.json` with `experimentalDecorators: true` still gives legacy decorators. A `builder.target` of `esnext` leaves decorators in the bundle, which Node cannot parse.

  The check before a run read step files with jiti, whose compiler fails on `accessor` and silently compiles standard decorators as legacy ones, so `autometa run`, `steps`, `verify` and `env check` stopped on a decorated file (AM1109) or ran it differently from the run. The CLI now hands a file that has decorators or `accessor` fields to esbuild first, through a new `transformSource` option of `loadProject` in `@autometa/project` (the CLI sets it; jiti still turns the result into modules). While a `transformSource` is set, jiti's disk cache is off, because what a hook does can depend on the `tsconfig.json` and a file it leaves alone today it may rewrite later; the checks compile each step file on every run as a result.

  A rewritten file keeps its line numbers: esbuild's inline source map is composed with jiti's own and kept by file path, and `@autometa/scopes` and the preflight's detectors read a position in the rewritten code back to the line the author wrote it on, so `autometa steps` and the preflight name a step registered below a decorated class on its own line, for standard and for legacy decorators.

- 7a3849cc2: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

- b4c11870f: The Messages stream now masks with the redactor of `@autometa/env`, so one run has one redactor and one mask. A value declared `.secret()` in any env the run read is masked in `run.ndjson` (as written, URL-encoded, base64 and in a query string) with its key's mask, `‹CAFE_TOKEN›`, as errors, `log` and the HTTP capture already did. Before, the stream knew only environment variables with secret-looking names, and masked them with `***`.

  `--format messages` registers those named variables with the env redactor under their own names (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`), as the fallback D-55 item 5 keeps. A base64 attachment is masked too, searched as bytes with `redactBytes`.

  `@autometa/messages` drops `createLiteralRedactor`, `REDACTION_MASK`, the `Redactor` type and the `redact` option of the mapper and the formatter. A tool that writes the stream from code calls `registerSecrets({ NAME: value })` from `@autometa/env`. A value shorter than six characters is no longer masked (the floor was three).

  The removals are a public API change, which would be a major bump. The bump is `minor` because `@autometa/messages` is unreleased (0.0.0): nothing published changes.

- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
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

- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- bf305b87a: A block of a feature file that holds nothing to run is a warning, AM2113: a scenario or an outline with no steps, an outline with no example rows, a `Rule:` with no scenarios, a feature with no scenarios, or a Background with no steps. `autometa verify`, `autometa steps` and the preflight of `autometa run` print it with the file and line of the block. It is not an error: `verify` still exits `0`, and `--strict` exits `4`. The project model gains `emptyBlocks` on each feature, and the CLI prints the file and line of a located preflight warning.
- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 3c7dc2cb9: `autometa steps` and `autometa verify` now refuse a feature path typed on the command line that does not exist, as `autometa run` already does: AM1207, exit code 2, naming every missing path. `steps` checks it before the config loads, and under `--json` prints it in `diagnostics`; `verify` reports it as an error of the `parse` stage, which blocks the later stages. A glob that matches no file is still a pattern, not a path, and keeps AM1205.
- 3327f48d7: Step files load from folders whose path contains `~`, such as a Windows short-name temp folder (`C:\Users\RUNNER~1\...`). The CLI imported them by a `file:` URL that wrote `~` as `%7E`, which Vite's module runner did not decode, so a run inside Vitest failed with AM1109 ("Does the file exist?").
- da9e1d4d7: The module loader that compiles TypeScript config and step files now keeps `@autometa/*` and `@cucumber/*` external, as the standalone module compiler already does. A tsconfig `paths` alias to package sources no longer makes esbuild bundle the ESM-only `@cucumber/gherkin`.
- 0df4fa86b: `--format messages` leaves out definitions that lie outside the project root on Windows too: backslash separators and absolute paths on another drive are recognised, and a definition kept inside the project is written with forward slashes.
- b6538bcf7: `autometa run` now stops when a feature path typed on the command line does not exist. The error names the path, and the run exits with code `2`, the usage-error code, so a typo in a path is no longer reported as a failed test. Before, `autometa run --standalone features/nope.feature` printed `AM1205` as a warning and exited `1`. The check runs before the config loads, so the standalone runtime, Vitest, Jest and Playwright all give the same answer, and one error names every missing path. The new code is `AM1207`. A glob that matches no file is unchanged: it still reports `AM1205` (or `AM1019` under Playwright). `@autometa/project` exports the `AM1207` diagnostic code.
- 01885b12a: The standalone runtime now places features and filters steps with the shared rules in `@autometa/project/pure` instead of its own copy. Behaviour is unchanged for valid projects: the same node per feature and the same visible steps in the same order, which a differential test over thirteen fixture projects checks against the old code. Equal-rank step definitions keep registration order, as in the earlier fix; where two definitions of the same rank match one step, the earlier-registered one wins.

  One visible change: a directory-scoped feature (`hoistedFeatures.scope: "directory"`) under a folder that names a group or module the config does not declare, with `hoistedFeatures.strict` on (the default), now stops the run with `AM2108` and exit code 2, printed on one line without a stack trace. It stopped the run before, with a plain error and exit code 1; the message now names the feature relative to the project root.

- 91e218894: Two layouts where files sit outside the project folder now run. With `AUTOMETA_CACHE_DIR` (or `--cache-dir`) outside the project, the compiled config and step files find the packages of every `node_modules` the project sees, not only the nearest one, so a project whose Autometa is installed in a workspace folder above it no longer stops with AM1002 "Cannot find module". And the standalone runtime names step files correctly when the bundle is written through a link (a `node_modules` that is a symlink, or a temp folder on macOS): it no longer stops with AM1010 "the manifest is stale", and a failed step points at your file.
- 5e7df2e26: fix(cli): give each project its own cache folder under a shared `node_modules`. Sibling packages in a monorepo that resolve the same `node_modules/.cache/autometa` no longer share one cache, so concurrent runs cannot clobber each other's compiled output. The cache is now `node_modules/.cache/autometa/<hash of project root>` in that case; `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` are unchanged.
- 90da97dfd: The standalone runtime checks a definitions manifest (AM1010) and reports step locations in a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` as it does in the default cache folder; it only skips the check when `builder.sourcemap` is not `inline`.
- 9cecf3a62: The standalone runtime (`autometa run --standalone`) now runs `beforeAll` and `afterAll` around the tests of their suite, and only when a test beneath the suite runs, like Vitest, Jest and Playwright. They used to run immediately when the feature was registered, so `feature.started` and `feature.completed` fired back to back before any scenario, and feature-level and rule-level persistent scope hooks ran before the scenarios they belong to. The runtime also waits for the events of a feature where every scenario is skipped before it starts the run, one feature at a time in registration order. If reporting a feature at that point throws, the run continues and a warning with the code `AM3103` names the feature and its file.
- 7b863ac9b: Fixes the ES module build of `@autometa/autometa` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/autometa"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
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

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 5eb7f5b3e: One rule now decides which stack frames belong to Autometa, and the executor and the CLI both use it. It lives in the Node-only subpath `@autometa/errors/node` as `isFrameworkStackFile`, with the `PackageManifest` and `PackageNameReader` types it reads folders through. The main `@autometa/errors` entry no longer imports Node built-ins, so `@autometa/project/pure` stays browser-safe. A package whose `package.json` says `"private": true` is never the framework, so a step file in a private `@autometa/*` example or conformance project is the project's own code: a failed `ensure` there now points its code frame at the line that threw, not at the step definition. The CLI's failure output drops the frames of `packages/assertions` and of other workspace packages that the old rule missed, and it no longer keeps the first frame of a stack whatever it is. It cuts to the project's frames before it limits their number.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- 1b8169786: fix(cli): `autometa list` fixes from review

  - A tag on an `Examples` block now keeps its outline in `-t` selections (and so in the listing and matrix), as a run does. `@autometa/project` gives `ScenarioInput` an optional `exampleTags`, one list per Examples block, and `resolveProject` uses it.
  - `-m` on a nested module (`-m api/orders/items`) no longer reports its group as empty or drops its job from a `--by module` matrix.
  - A group's `args` repeat the `-m` the listing was narrowed with, so the job runs only what was counted.
  - An invalid `list` option now has a code, AM1016, and still exits 2.
  - Shard weight counts only the example rows of the Examples blocks a tag expression keeps (`ScenarioInput.exampleRows`, `ScenarioModel.selectedExamples`).
  - Feature paths with glob characters are escaped in the arguments `list` gives to `run`.
  - Under Jest and Playwright, `autometa run` expands each feature argument (glob, relative to the working folder) and passes every file as an anchored, regex-escaped expression for exactly that file, so `case+1.feature` and the glob-escaped `case[[]1[]].feature` match only themselves. An argument that matches no file passes unchanged.
  - `autometa run` starts Jest, Playwright and Vitest with Node from the runner's own JavaScript entry file, with the arguments as an array and no shell, so a regular-expression feature filter is not rewritten by `sh` or `cmd.exe`. Without a resolvable entry it falls back to the `.bin` command (through a shell on Windows only).
  - `autometa list` also escapes `+` in a feature path (`case[+]1.feature`), which the glob expansion reads as a quantifier.

- 545d248db: `autometa list` leaves out the scenarios `test.skipTag` skips (`@skip` by default) from its counts, matrices and shards,
  and says how many once: a line in the text listing, `skipped` in the JSON, stderr with `--format github-matrix`.
- 974cb1bfa: `autometa run --standalone --format messages` now describes a suite-tree project's definitions. Each `stepDefinition` and `hook` message carries a `sourceReference` with the project-relative file and line (it was empty for steps and absolute for hooks), under the id the executor reports, so `stepDefinitionIds` and `hookId` in the test cases resolve. Each definition is written once instead of once per feature. The hooks the tree's executor registers for itself (scenario cleanups, the feature's store and cleanups) keep one id each across features and are written as named hooks (`Autometa: scenario cleanups`, `Autometa: feature store`, `Autometa: feature cleanups`) with an empty `sourceReference`, so a cleanup that throws shows as a failed hook step. Builder projects are unchanged.
- e4553c6e4: `@autometa/messages/terminal`: what a host that draws scenarios needs beyond the view.

  - `TerminalReport.scenario(view, place?)` takes a `ScenarioPlace`: `project` is written dim after the scenario's name (`[chromium]`), for a host that runs the same features in several projects, and `attemptsAllowed` says how many attempts this scenario may make, so a flaky pass reads `passed on attempt 2 of 3` for a host whose retries are set per test.
  - A heading or a scenario with an empty `keyword` is drawn as its name alone, for a test that has no Gherkin.
  - `formatSummaryLine(counts, { environment?, color? })` is the line that ends a run, which the standalone runtime and the Playwright reporter both write. `@autometa/cli` writes its summary line through it; its output is unchanged. `held` counts the scenarios a quarantine entry holds (`Held: 1`, after the failures and before `Skipped`).
  - `@autometa/messages/view` exports `fileUrlToPath`, which reads a `file://` URL as a path (`file:///C:/repo/a.ts` is `C:/repo/a.ts`, `%20` is a space), on any platform.

- 31f8873a8: Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
- 9248b0ddb: fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

  - `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi` when the project has `@autometa/autometa` installed (so a project with only that and a host package can compile and run it), and from `@autometa/openapi` otherwise, so a project that installs `@autometa/cli` and `@autometa/openapi` keeps working. `--check` makes the same choice. `generateOpenapi` and `runGenerateOpenapi` take a `runtimeImport` option for the package the files import from; with none they write `@autometa/openapi`, so standalone use is unchanged. Only folders generated in a project that has `@autometa/autometa` change: regenerate with `autometa generate openapi`, which rewrites the two import lines (`--check` reports the files as changed until you do).
  - `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
  - `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.

- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 7b91bf026: `autometa verify`'s bind stage takes the rows that run from the plan's kept Examples blocks (`rowsThatRun`) instead of working out the tag expression again from the parsed feature. It still reads the parsed feature for a step with more distinct texts than the model keeps, so every kept row of such a step is checked.
- c55005fae: `@autometa/autometa`, `@autometa/cli` and `@autometa/types` now ship a README. The package page on npm shows what each package is, how to install it, a minimal feature, step and config taken from the Quick start, the commands of the `autometa` command, and links to the docs site.
- 669adeacb: `autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
- 0a8b76869: `autometa run` registers the secret-looking `process.env` variables with the redactor when the run starts, not only when `--format messages` is on, so errors on the console are masked in every run. `--format messages` no longer registers them itself.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- 35e32a93c: The standalone reporter shows a step's location with forward slashes on every platform (`src/features/a.feature:3:5`), as
  every other displayed path does. On Windows it showed backslashes.
- 52ebafc0b: `reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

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

- ef4b3973f: refactor(cli): split the standalone run into a plan and an execution (D-144)

  `autometa run --standalone` now builds a plan first (the feature files, the project model, the compiled bundle with esbuild's metafile, the catalogue of definitions, and every feature registered) and then executes it in the same process. Nothing a run prints or returns changes. The module compiler's result carries the bundle's `metafile`, so a later slice can read the import graph.

- 76de2ab2d: `autometa run --standalone` files every scenario under its own feature (and its rule or outline), instead of under the first feature's header, and keeps scenarios that share a name in different features apart. Before, `Apples › count` failing and `Pears › count` passing printed one `✓ Scenario: count` with no error text and exit code 1; now the failure and its error show under `Feature: Apples`. A feature, rule or outline with no name prints as `Feature: (unnamed)`, and two of them stay apart.
- d9b5cd372: `autometa run --standalone` reports every scenario that ended pending as skipped, with its reason, instead of passed. That covers a scenario with a `Pending(...)` or `ToDo(...)` step, a step that calls `skip(reason)`, and a scenario whose node `requires` a variable the profile does not set. It prints `○ Scenario: ...` with `Reason: ...` under it and counts it under `Skipped`, not `Passed`. The exit code stays `0` when nothing failed, as Vitest and Playwright already show it. Before, a CI job with a missing secret printed `✓` and `Passed: 2` for both scenarios of a gated group. The `Pending:` count is now only for scenarios declared pending in their scope and for dry runs. A skipped scenario no longer prints its hook output, which is shown for failed scenarios only. The standalone runtime now implements `skipCurrentTest`, the call the executor makes at the end of such a scenario.
- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- 96e00ad0a: An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [d0dda18f2]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [3142b5a80]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [b6538bcf7]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [640904e0e]
- Updated dependencies [8b7d92250]
- Updated dependencies [38e95ae63]
- Updated dependencies [1c51467a0]
- Updated dependencies [72786509d]
- Updated dependencies [0c0625c9c]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [051d8e0bb]
- Updated dependencies [8782b3eba]
- Updated dependencies [3e1d421eb]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [b0c03b209]
- Updated dependencies [1dde2163b]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [635f00897]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [f89d6e706]
- Updated dependencies [3fa9189a2]
- Updated dependencies [feb820939]
- Updated dependencies [6c0c368a1]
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
- Updated dependencies [d118451fe]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [834e85810]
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
- Updated dependencies [a8c9ffff6]
- Updated dependencies [51411ed5f]
- Updated dependencies [10efd1bcd]
- Updated dependencies [1d0133ea7]
- Updated dependencies [8c3da4753]
- Updated dependencies [84c7df10f]
- Updated dependencies [c6ea7e490]
- Updated dependencies [0bc2dcc7c]
- Updated dependencies [976247563]
- Updated dependencies [fc546dd78]
- Updated dependencies [7b6311518]
- Updated dependencies [6748714df]
- Updated dependencies [3011f3c48]
- Updated dependencies [453a5449e]
- Updated dependencies [1f406f786]
- Updated dependencies [5b804345e]
- Updated dependencies [9e0a2ed72]
- Updated dependencies [6df2d461b]
- Updated dependencies [212793aa2]
- Updated dependencies [99d2eaabc]
- Updated dependencies [115dbd20a]
- Updated dependencies [73bc0adbe]
- Updated dependencies [4ea88795e]
- Updated dependencies [28c6f7ae8]
- Updated dependencies [5c7b69c54]
- Updated dependencies [a7c662117]
- Updated dependencies [a0c588380]
- Updated dependencies [c2340f7cc]
- Updated dependencies [98dde2613]
- Updated dependencies [86550968d]
- Updated dependencies [366cd9f79]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [15f6f1e5c]
- Updated dependencies [d6408eab9]
- Updated dependencies [fdcdb4c57]
- Updated dependencies [a7cb693f1]
- Updated dependencies [4de963837]
- Updated dependencies [109c32fec]
- Updated dependencies [a053b01e1]
- Updated dependencies [b124a885e]
- Updated dependencies [5b29db86f]
- Updated dependencies [8a036353b]
- Updated dependencies [05e97b012]
- Updated dependencies [5c55049a3]
- Updated dependencies [19ea2eb19]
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
- Updated dependencies [68e4c4abb]
- Updated dependencies [e33352c35]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [d5f63bf24]
- Updated dependencies [a717edd15]
- Updated dependencies [6956ac7e2]
- Updated dependencies [e6f5e895e]
- Updated dependencies [f20e35063]
- Updated dependencies [4402c7a3b]
- Updated dependencies [bcf76a3f1]
- Updated dependencies [31f8873a8]
- Updated dependencies [7fe229953]
- Updated dependencies [9248b0ddb]
- Updated dependencies [4c2efd592]
- Updated dependencies [1688317d4]
- Updated dependencies [0c7157b45]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [8044e6ac5]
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
- Updated dependencies [bce4f5bbe]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [9b68b80e0]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [443b009ac]
- Updated dependencies [dc81f1cfa]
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
- Updated dependencies [72c70b867]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [f6a6af76b]
- Updated dependencies [7a3849cc2]
- Updated dependencies [202ccae63]
- Updated dependencies [b4c11870f]
- Updated dependencies [5c402dae9]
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
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [96e00ad0a]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0-rc.6
  - @autometa/messages@1.0.0-rc.0
  - @autometa/config@1.0.0-rc.5
  - @autometa/project@1.0.0-rc.0
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/env@1.0.0-rc.0
  - @autometa/http@2.0.0-rc.7
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/openapi@1.0.0-rc.0

## 1.0.0-rc.8

### Minor Changes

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

### Patch Changes

- e1eadf54: Fix ESM entry points that failed to load in plain Node: `@autometa/core` re-exported executor types as runtime values, and `@autometa/cli` imported `source-map-support/register` without the `.js` extension.
- Updated dependencies [c49c8c8c]
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [915b66fb]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [1548c0c6]
- Updated dependencies [1548c0c6]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/test-builder@1.0.0-rc.4
  - @autometa/config@1.0.0-rc.4
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/http@2.0.0-rc.6
  - @autometa/runner@1.0.0-rc.6
  - @autometa/coordinator@1.0.0-rc.5

## 1.0.0-rc.7

### Patch Changes

- fa33083c: Fix `@scope(<group>)` so it does not downgrade module-inferred feature scope when the feature file lives under a configured module directory.
  - @autometa/http@2.0.0-rc.5
  - @autometa/runner@1.0.0-rc.5

## 1.0.0-rc.6

### Patch Changes

- e5c286b0: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- Updated dependencies [e5c286b0]
- Updated dependencies [7358725f]
  - @autometa/config@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.3
  - @autometa/coordinator@1.0.0-rc.4
  - @autometa/executor@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.4
  - @autometa/http@2.0.0-rc.4

## 1.0.0-rc.5

### Patch Changes

- @autometa/executor@1.0.0-rc.3
- @autometa/coordinator@1.0.0-rc.3
- @autometa/runner@1.0.0-rc.3
- @autometa/http@2.0.0-rc.3

## 1.0.0-rc.4

### Minor Changes

- 1a0eebfa: feat(cli): add --config flag and enhance config discovery

  - New `--config` / `-c` flag to point the CLI at a specific Autometa config file.
  - Broader default discovery: searches upward from the current directory for:
    - `autometa.config.{ts,mts,cts,js,mjs,cjs}`
    - `autometa.<name>.config.{ts,mts,cts,js,mjs,cjs}` (e.g. `autometa.e2e.config.ts`)
  - This improves "global install" usage and aligns config ergonomics with tools like Vitest/Jest.

### Patch Changes

- Updated dependencies [680641ec]
- Updated dependencies [1bd3dbe5]
- Updated dependencies [194871e0]
- Updated dependencies [14eebacf]
- Updated dependencies [1bd3dbe5]
  - @autometa/runner@1.0.0-rc.2
  - @autometa/http@2.0.0-rc.2
  - @autometa/errors@1.0.0-rc.2
  - @autometa/executor@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/coordinator@1.0.0-rc.2
  - @autometa/test-builder@1.0.0-rc.2

## 1.0.0-rc.3

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/config@1.0.0-rc.1
  - @autometa/coordinator@1.0.0-rc.1
  - @autometa/errors@1.0.0-rc.1
  - @autometa/executor@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/http@2.0.0-rc.1
  - @autometa/runner@1.0.0-rc.1
  - @autometa/scopes@1.0.0-rc.1
  - @autometa/test-builder@1.0.0-rc.1

## 1.0.0-rc.2

### Patch Changes

- d00f39be: Fix publish workflow to trigger correctly on releases

## 1.0.0-rc.1

### Patch Changes

- a63c4734: Publish 1.0.0-rc.0 packages and fix CI workflows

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
  - @autometa/coordinator@1.0.0-rc.0
  - @autometa/errors@1.0.0-rc.0
  - @autometa/executor@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/http@2.0.0-rc.0
  - @autometa/runner@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0
  - @autometa/test-builder@1.0.0-rc.0

> Changelog initialized during the Autometa v1 rewrite. Earlier CLI builds were experimental and undocumented.
