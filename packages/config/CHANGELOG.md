# @autometa/config

## 1.2.0

### Minor Changes

- 75a7b0c4e: Performance mode: an environment can declare a load under `perf`, which `autometa perf` runs. Only an environment
  has one: `defineConfig` refuses `perf` in `default`, which every environment would inherit.

  - `targets` (required): the origins the load may send to, as `scheme://host[:port]`. A leading `*.` takes in a host
    name's subdomains. A port over 65535, a `*.` on an IP address and a host no URL can hold are refused as config
    errors.
  - `model`: a closed model (`vus`, with `duration` or `iterations`, and an optional `pacing`) or an open one (arrivals
    a second in `stages`, with `maxVus`). `groups` runs several models side by side instead, each over the scenarios
    its tag expression selects, with its own `startAt` and `warmUp`. A scenario that no group or two groups select is
    refused (AM3610), and `limits` apply to the peak of the groups together.
  - `warmUp`, run unmeasured after the smoke gate and counted toward `limits.duration`; `transport` (`"undici"`, the
    default, or `"fetch"`); `workers`; `assertionRecords` (`"smoke"`, the default, or `"all"`); `grace`; and `limits`,
    the ceilings the command's flags cannot pass. A warm-up longer than `limits.duration` is refused (AM3602).
  - `periods`: named windows on the load's clock (`{ from, to, baseline? }`), each with figures of its own. Periods that
    overlap, run backwards, name two baselines or pass the load's planned end are refused (AM3611).
  - `thresholds`, on the `run`, `scenarios`, `steps` (by their definition's expression) and `operations`, and per
    period under `thresholds.periods.<name>`. A figure in the wrong unit for its metric is refused. `stopOnFail: true`
    stops a load whose bound keeps failing, with a 30 s `delay` and a 10 s `hold`; `stopOnFail: { delay, hold }` sets
    them.
  - Every duration under `perf` is read the same way: milliseconds, one number and unit (`"30s"`, `"1.5h"`), or hours,
    minutes and seconds together (`"1m30s"`). Anything else is refused with AM1007.
  - `@autometa/config` exports `parsePerfDuration`, `perfDurationMs` and `notADuration` for durations, and
    `readPerfBound` and `keepsWithin` for bounds.

- ef52d3a64: Performance mode: `perf.grace` (a duration, default `"30s"`) says how long a load waits for the iterations still
  running when it is stopped, fails or reaches its end, and for its tear-down. The load-summary record keeps it as
  `graceMs`, and lists the workers the grace ended in `endedWorkers`, each with whether it was ended `during` the load,
  its last figures missing, or its tear-down. A worker the grace ended fails the load: `autometa perf` exits with 1, or 8
  when a threshold failed, and the report's verdict says Failed and names it.
- e84a8f2b9: - A module that `modules.discover` finds in a folder with no `node.*` file needs no empty node: it runs on its
  parent's node with no AM2532 warning. `Config.resolve` names such modules in `implicitModules`.
  - `autometa verify` checks the arguments of a step on a group or module with no node, with the parameter types of the
    node it runs on.
  - `autometa --version --verbose` lists the installed version of each Autometa package.
  - `autometaVersion` in the `--json` documents of `list`, `steps`, `verify` and `env check` is the installed
    `@autometa/autometa`'s version, as `--version` prints it.
  - `@autometa/autometa` exports the `Cleanup` type.

### Patch Changes

- d6abd7fce: Trimming slashes from module paths and `--module` selectors now takes linear time. A long run of slashes inside one
  could stall config resolution for minutes.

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

- 3e1d421eb: feat(errors)!: one printer, and the errors the CLI stops on are `DiagnosticError`s (D-115)

  Breaking, per package:

  - `@autometa/project`: `ProjectError`, `TagExpressionError`, `IntrospectionGuardError` and the loader's detector errors extend `DiagnosticError`. A message that had no code gains it (`IntrospectionGuardError`: `AM1108: ...`, the detectors' errors: `AM1101: ...`), and `TagExpressionError`'s is `AM1206: ...` where it was `AM1206 error: ...`. `ProjectError.isProjectError` answers by shape (a coded error with `diagnostics`), so it also holds for an error from another copy of the package and for the CLI's `PreflightError`. `ProjectDiagnostic` extends the shared `Diagnostic`, and `formatDiagnostic` and `DiagnosticSeverity` are re-exported from `@autometa/errors`.
  - `@autometa/config`: an environment the config does not define (AM1005) is a `DiagnosticError` with exit code 2: its message is `AM1005: Unknown environment ...` where it was `AM1005 Unknown environment ...`, and the CLI prints `AM1005 error: ...`. `unknownEnvironmentError` returns a `DiagnosticError`.
  - `@autometa/cli`: every command prints an error that stops it through one function, so the same error reads the same under `run`, `steps`, `list`, `verify`, `coverage openapi` and `generate openapi`: the line a listed finding has (`AM1206 error: text`), the cause's stack for a load error (exit code 3), and a new line, `See <the code's section in the error-code reference>`. `ChangedError` (AM1017), `FormatOptionError` (AM1012), `StepLoadError` (AM1109), `PreflightError`, and the errors for AM1016, AM1019 and AM4412 are `DiagnosticError`s whose message is `AM1017: text` where it was `AM1017 error: text` (AM4412's had no `error`, and the CLI now prints `AM4412 error: ...`). A stopped command's `--json` document carries the error's `detail` and `diagnostics`, as before.
  - `@autometa/playwright-loader`: AM1020 (a selection file that cannot be used) is a `DiagnosticError` with exit code 2, and its message is `AM1020: ...` where it was `AM1020 error: ...`. The package depends on `@autometa/errors`.

  See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries) and [Errors with a code](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#errors-with-a-code).

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 68db3062d: Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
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

- 3e86a3ca6: feat(cli): add runtime tag filtering with `--tags` and environment overrides

  - New `autometa run -t, --tags <expression>` option.
  - `AUTOMETA_TAGS` (and `CUCUMBER_FILTER_TAGS` for parity with v0) override `test.tagFilter`.
  - Precedence: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`.
  - `@autometa/config` applies the override in `Config.resolve()` (new `tags` resolve option and `resolveTagFilterOverride` helper), so the standalone runtime and the Vitest, Jest and Playwright integrations all honour it. The CLI forwards `--tags` to spawned native runners via `AUTOMETA_TAGS`.
  - The Jest transformer now has a cache key that includes the tag override environment variables, so changing them no longer reuses stale compiled features.
  - The Playwright bridge applies the same tag override to its runtime config.

- 8b7d92250: An `env` block in a profile: `env.requirements` names sets of keys (`"KEY"`, `{ allOf }` or `{ anyOf }`) that a suite tree's `requires` can refer to, and `env.onMissing` (`"skip"` or `"fail"`) says what a scenario does when they are not met. Requirements merge by name across profiles. The unknown-key check reads either object form (`{ allOf }` or `{ anyOf }`), nested, instead of reporting `anyOf` as an unknown key.
- 38e95ae63: New config key `reporting.report.accent`: the accent colour of Autometa Report, one of `indigo` (the default), `blue`, `cyan`, `ink`, `plum`, `magenta` and `orange`. It is an enum validated when the config loads, so an unknown name fails with the usual error that lists the valid ones. An environment can override it, and one that says nothing keeps the default's. `REPORT_ACCENTS`, `ReportAccentSchema` and the `ReportAccent` type are exported.
- 1c51467a0: Add `reporting.report.panels`: a list of modules, relative to the config's folder, that add tabs to Autometa Report (`@autometa/report`). An environment that lists panels replaces the default's list. It is validated as a list of non-empty strings, and a misspelling of the key is reported as an unknown key.
- faa0ba0ff: `modules.discover` reads the groups and modules from folders. Name a folder relative to the config (`modules: { discover: "src/groups" }`): each folder under it that holds a feature or a step file (`node.ts`, `*.steps.ts`, `*.step.ts`) is a group named and rooted by its folder, each folder under a group is a module, and deeper folders are submodules. Folders that start with `.` or `_`, `node_modules`, and folders with no feature and no step file beneath them are left out. Written `modules.groups` entries still work beside it: a written group with the name or the root of a discovered group wins, written modules merge with the discovered ones of the same root (a written module replaces the discovered one of its name), and `modules: []` opts a group out of module discovery. A discovered group is a declared group everywhere: `-g`, `-m`, `list`, step scoping, feature placement and the report read the same groups as when they are written out. `Config.resolve()` takes a new `baseDir` option, the folder that holds the config, which `discover` is read relative to; the CLI and the project loader pass it. A `discover` folder that does not exist, is not a folder, or is resolved without `baseDir` is the new `AM1025` (exit code 2). The `AM2504` message for a group or module the tree declares and the config does not now names the folder of the node's steps and suggests `modules.discover`.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 0a982efbd: Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 9bdf2b6b4: Add the `logging.groupSteps` option (boolean) to the executor config schema and environment merging. When enabled, the executor wraps each step's console output in `console.group`.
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

- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 52ebafc0b: `reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 443b009ac: The config's `runner` key is optional, and `"standalone"` is a valid value for it. With no `runner`, or with `runner: "standalone"`, `autometa run` uses the built-in runtime, as `--standalone` does; a config that names `"vitest"`, `"jest"` or `"playwright"` runs on that host exactly as before. `--standalone` still forces the built-in runtime whatever the config names. `autometa run` no longer picks a host from a `vitest.config.*`, `jest.config.*` or `playwright.config.*` file in the project: no valid config could reach that fallback before, because `runner` was required, so no existing project changes. Documented in the configuration and CLI references.
- f2a58eef6: Keep feature files apart in a run with workers, show how the run goes, and reserve the `@perf` tags. A feature file with a `@serial` tag (on the feature, a rule, a scenario, an outline or an Examples block) or one that the new `test.serial` list names (paths or globs relative to the project root, files or folders) runs last and alone: the files that are not serial run first on the workers, and when the last of them is done every worker but one is ended (`AfterAll` and worker fixtures close) and the serial files run one after another, in file order, on the one that is left. The terminal report follows that order. With one worker nothing changes. The worker that is left starts the serial files only after every worker that was ended has finished its teardown (or has gone), so nothing a teardown holds is still in use. A run never starts more workers than it has files that are not serial, and the summary's `| Workers: n` shows the number that was started.

  An entry of `test.serial` is matched against the feature files the run has, not against the disk, so `"."`, a folder or a glob covers a feature under a hidden folder (`roots.features: [".specs/features"]`) as it does any other. A feature outside the project root (a feature root or a group root such as `../shared/features`) is covered the same way, by an entry that starts with `../`; such a feature is no longer left out of the match, so its entry no longer gives `AM1027` and the file runs alone.

  `AM1027` (warning, exit `4` under `--strict`) is a `test.serial` entry that matches no feature file, found by `autometa verify` and the preflight of `autometa run`.

  On a terminal, a run with workers draws one status line below its output, redrawn in place: `Running 3 of 18 features on 4 workers · 31 passed · 1 failed · a.feature, b.feature`. It is cleared before anything else is written, and is not drawn on CI, a pipe or a file. A worker now masks its own stdout and stderr with the secrets it registered before it sends them, and the main process masks them again with its own.

  The tag `@perf` and every tag that starts with `@perf:` are reserved for the performance mode and do nothing: `AM1028` (warning, exit `4` under `--strict`) names the tag and asks for a rename, from `autometa verify`, `autometa steps` and the preflight. The CLI reference gains a "Reserved tags" section, and there is a how-to page, "Run feature files in parallel".

  `AM1029` (error, exit `2`) is an entry of `test.serial` that names no path: empty, blank or only slashes. `"."` or `"./"` is the project root, so every file runs alone. `@autometa/config` exports `SERIAL_BLANK_CODE` and `serialEntryPath`.

  `@autometa/project` exports `AM1027`, `AM1028` and the type `ReservedTagUse`; a feature of the model carries `reservedTags`.

- 539341a9c: Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

  `worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

  `@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.

- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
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

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 640904e0e: Every part of `defineConfig` now has a doc comment your editor shows on hover: the function, the environment selector,
  `Config.resolve` and its options, and what the build hooks are given. Comments that said the selector's detectors run in
  a fixed order, and that `resolve({ env })` keeps `process.env` out altogether, are corrected.
- 72786509d: Trim trailing slashes from group roots and module paths without a regular expression that backtracks quadratically on a long run of slashes. No change in the result.
- 051d8e0bb: Every key `defineConfig` takes now explains itself in the editor: what it does, what it defaults to, a short example and a link to its section of the configuration reference. The comments sit on written-out input types (`ExecutorConfigInput` and the types under it), because TypeScript leaves a property's comment out of the declaration file for a type inferred from a schema, so a project that installs the package never saw them. A compile-time check keeps those types and the schemas accepting the same configs, and the configuration reference lists every key under a heading of its own group. Nothing about how a config is read or resolved changes.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- e5c286b09: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- 68e4c4abb: Two `autometa run` processes in one project no longer clash on the module cache. Each run now bundles into a folder of its own (`modules/<format>/<host>-<pid>-<random>/`, which holds the aggregate entry too), so a second run no longer removes the bundle the first is importing (AM1109 "Cannot find module .../**modules**.cjs"). A run removes its own folder when the process exits and clears the folders of runs that are gone. The compiled config is now written to a temporary file and renamed, so a run never loads half of it. `builder.outDir` still works, with the run folder inside it, and the `outDir` that `builder.hooks` receive is now that run folder, not `<outDir>/<format>`. A cache folder outside the project (`AUTOMETA_CACHE_DIR` in the OS temp folder) now works: when the folder a bundle or the compiled config is written to cannot reach the project's `node_modules`, that folder gets a `node_modules` link to it (the nearest one at or above the project root, as the default cache uses), so `@autometa/autometa` and the other packages the bundle imports by name are found by Node at run time, exactly as from the project, instead of failing with AM1002. If the folder already holds a different `node_modules`, the run stops with the new AM1023. The compiled config is now `configs/<hash>/config.cjs` in the cache folder.
- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 96e00ad0a: An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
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

- 3e1d421eb: feat(errors)!: one printer, and the errors the CLI stops on are `DiagnosticError`s (D-115)

  Breaking, per package:

  - `@autometa/project`: `ProjectError`, `TagExpressionError`, `IntrospectionGuardError` and the loader's detector errors extend `DiagnosticError`. A message that had no code gains it (`IntrospectionGuardError`: `AM1108: ...`, the detectors' errors: `AM1101: ...`), and `TagExpressionError`'s is `AM1206: ...` where it was `AM1206 error: ...`. `ProjectError.isProjectError` answers by shape (a coded error with `diagnostics`), so it also holds for an error from another copy of the package and for the CLI's `PreflightError`. `ProjectDiagnostic` extends the shared `Diagnostic`, and `formatDiagnostic` and `DiagnosticSeverity` are re-exported from `@autometa/errors`.
  - `@autometa/config`: an environment the config does not define (AM1005) is a `DiagnosticError` with exit code 2: its message is `AM1005: Unknown environment ...` where it was `AM1005 Unknown environment ...`, and the CLI prints `AM1005 error: ...`. `unknownEnvironmentError` returns a `DiagnosticError`.
  - `@autometa/cli`: every command prints an error that stops it through one function, so the same error reads the same under `run`, `steps`, `list`, `verify`, `coverage openapi` and `generate openapi`: the line a listed finding has (`AM1206 error: text`), the cause's stack for a load error (exit code 3), and a new line, `See <the code's section in the error-code reference>`. `ChangedError` (AM1017), `FormatOptionError` (AM1012), `StepLoadError` (AM1109), `PreflightError`, and the errors for AM1016, AM1019 and AM4412 are `DiagnosticError`s whose message is `AM1017: text` where it was `AM1017 error: text` (AM4412's had no `error`, and the CLI now prints `AM4412 error: ...`). A stopped command's `--json` document carries the error's `detail` and `diagnostics`, as before.
  - `@autometa/playwright-loader`: AM1020 (a selection file that cannot be used) is a `DiagnosticError` with exit code 2, and its message is `AM1020: ...` where it was `AM1020 error: ...`. The package depends on `@autometa/errors`.

  See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries) and [Errors with a code](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#errors-with-a-code).

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 68db3062d: Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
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

- 8b7d92250: An `env` block in a profile: `env.requirements` names sets of keys (`"KEY"`, `{ allOf }` or `{ anyOf }`) that a suite tree's `requires` can refer to, and `env.onMissing` (`"skip"` or `"fail"`) says what a scenario does when they are not met. Requirements merge by name across profiles. The unknown-key check reads either object form (`{ allOf }` or `{ anyOf }`), nested, instead of reporting `anyOf` as an unknown key.
- 38e95ae63: New config key `reporting.report.accent`: the accent colour of Autometa Report, one of `indigo` (the default), `blue`, `cyan`, `ink`, `plum`, `magenta` and `orange`. It is an enum validated when the config loads, so an unknown name fails with the usual error that lists the valid ones. An environment can override it, and one that says nothing keeps the default's. `REPORT_ACCENTS`, `ReportAccentSchema` and the `ReportAccent` type are exported.
- 1c51467a0: Add `reporting.report.panels`: a list of modules, relative to the config's folder, that add tabs to Autometa Report (`@autometa/report`). An environment that lists panels replaces the default's list. It is validated as a list of non-empty strings, and a misspelling of the key is reported as an unknown key.
- faa0ba0ff: `modules.discover` reads the groups and modules from folders. Name a folder relative to the config (`modules: { discover: "src/groups" }`): each folder under it that holds a feature or a step file (`node.ts`, `*.steps.ts`, `*.step.ts`) is a group named and rooted by its folder, each folder under a group is a module, and deeper folders are submodules. Folders that start with `.` or `_`, `node_modules`, and folders with no feature and no step file beneath them are left out. Written `modules.groups` entries still work beside it: a written group with the name or the root of a discovered group wins, written modules merge with the discovered ones of the same root (a written module replaces the discovered one of its name), and `modules: []` opts a group out of module discovery. A discovered group is a declared group everywhere: `-g`, `-m`, `list`, step scoping, feature placement and the report read the same groups as when they are written out. `Config.resolve()` takes a new `baseDir` option, the folder that holds the config, which `discover` is read relative to; the CLI and the project loader pass it. A `discover` folder that does not exist, is not a folder, or is resolved without `baseDir` is the new `AM1025` (exit code 2). The `AM2504` message for a group or module the tree declares and the config does not now names the folder of the node's steps and suggests `modules.discover`.
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 0a982efbd: Groups and modules can have a display title (D-183). A group written under `modules.groups` takes `title`, and so does a module written as `{ name, title }`. `modules.titles` titles any group or module by its id, discovered ones included: `titles: { "pos-orders": "POS Orders", "pos-orders/receipts": "Receipts" }`. The report, the text of `autometa list` and `autometa steps` show the title. Ids, tags, `-g`, `-m` and history keys keep the name, and a node with no title shows its name as written. A `modules.titles` key that names no group or module is the new config error AM1026.
- 08bc1c0aa: feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

  `mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.

- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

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

- 49bd2d10d: Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

  - `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
  - `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
  - `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
  - `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
  - `@autometa/project`: a `behaviour/repeat` conformance project.
  - `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a _3 of 20 failed_ mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.

- 52ebafc0b: `reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
- 2421ce209: Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

  **Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

  - `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
  - `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
  - `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
  - `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
  - `@autometa/project`: a `behaviour/retries` conformance project.

- 443b009ac: The config's `runner` key is optional, and `"standalone"` is a valid value for it. With no `runner`, or with `runner: "standalone"`, `autometa run` uses the built-in runtime, as `--standalone` does; a config that names `"vitest"`, `"jest"` or `"playwright"` runs on that host exactly as before. `--standalone` still forces the built-in runtime whatever the config names. `autometa run` no longer picks a host from a `vitest.config.*`, `jest.config.*` or `playwright.config.*` file in the project: no valid config could reach that fallback before, because `runner` was required, so no existing project changes. Documented in the configuration and CLI references.
- f2a58eef6: Keep feature files apart in a run with workers, show how the run goes, and reserve the `@perf` tags. A feature file with a `@serial` tag (on the feature, a rule, a scenario, an outline or an Examples block) or one that the new `test.serial` list names (paths or globs relative to the project root, files or folders) runs last and alone: the files that are not serial run first on the workers, and when the last of them is done every worker but one is ended (`AfterAll` and worker fixtures close) and the serial files run one after another, in file order, on the one that is left. The terminal report follows that order. With one worker nothing changes. The worker that is left starts the serial files only after every worker that was ended has finished its teardown (or has gone), so nothing a teardown holds is still in use. A run never starts more workers than it has files that are not serial, and the summary's `| Workers: n` shows the number that was started.

  An entry of `test.serial` is matched against the feature files the run has, not against the disk, so `"."`, a folder or a glob covers a feature under a hidden folder (`roots.features: [".specs/features"]`) as it does any other. A feature outside the project root (a feature root or a group root such as `../shared/features`) is covered the same way, by an entry that starts with `../`; such a feature is no longer left out of the match, so its entry no longer gives `AM1027` and the file runs alone.

  `AM1027` (warning, exit `4` under `--strict`) is a `test.serial` entry that matches no feature file, found by `autometa verify` and the preflight of `autometa run`.

  On a terminal, a run with workers draws one status line below its output, redrawn in place: `Running 3 of 18 features on 4 workers · 31 passed · 1 failed · a.feature, b.feature`. It is cleared before anything else is written, and is not drawn on CI, a pipe or a file. A worker now masks its own stdout and stderr with the secrets it registered before it sends them, and the main process masks them again with its own.

  The tag `@perf` and every tag that starts with `@perf:` are reserved for the performance mode and do nothing: `AM1028` (warning, exit `4` under `--strict`) names the tag and asks for a rename, from `autometa verify`, `autometa steps` and the preflight. The CLI reference gains a "Reserved tags" section, and there is a how-to page, "Run feature files in parallel".

  `AM1029` (error, exit `2`) is an entry of `test.serial` that names no path: empty, blank or only slashes. `"."` or `"./"` is the project root, so every file runs alone. `@autometa/config` exports `SERIAL_BLANK_CODE` and `serialEntryPath`.

  `@autometa/project` exports `AM1027`, `AM1028` and the type `ReservedTagUse`; a feature of the model carries `reservedTags`.

- 539341a9c: Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

  `worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

  `@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.

- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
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

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 640904e0e: Every part of `defineConfig` now has a doc comment your editor shows on hover: the function, the environment selector,
  `Config.resolve` and its options, and what the build hooks are given. Comments that said the selector's detectors run in
  a fixed order, and that `resolve({ env })` keeps `process.env` out altogether, are corrected.
- 72786509d: Trim trailing slashes from group roots and module paths without a regular expression that backtracks quadratically on a long run of slashes. No change in the result.
- 051d8e0bb: Every key `defineConfig` takes now explains itself in the editor: what it does, what it defaults to, a short example and a link to its section of the configuration reference. The comments sit on written-out input types (`ExecutorConfigInput` and the types under it), because TypeScript leaves a property's comment out of the declaration file for a type inferred from a schema, so a project that installs the package never saw them. A compile-time check keeps those types and the schemas accepting the same configs, and the configuration reference lists every key under a heading of its own group. Nothing about how a config is read or resolved changes.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 68e4c4abb: Two `autometa run` processes in one project no longer clash on the module cache. Each run now bundles into a folder of its own (`modules/<format>/<host>-<pid>-<random>/`, which holds the aggregate entry too), so a second run no longer removes the bundle the first is importing (AM1109 "Cannot find module .../**modules**.cjs"). A run removes its own folder when the process exits and clears the folders of runs that are gone. The compiled config is now written to a temporary file and renamed, so a run never loads half of it. `builder.outDir` still works, with the run folder inside it, and the `outDir` that `builder.hooks` receive is now that run folder, not `<outDir>/<format>`. A cache folder outside the project (`AUTOMETA_CACHE_DIR` in the OS temp folder) now works: when the folder a bundle or the compiled config is written to cannot reach the project's `node_modules`, that folder gets a `node_modules` link to it (the nearest one at or above the project root, as the default cache uses), so `@autometa/autometa` and the other packages the bundle imports by name are found by Node at run time, exactly as from the project, instead of failing with AM1002. If the folder already holds a different `node_modules`, the run stops with the new AM1023. The compiled config is now `configs/<hash>/config.cjs` in the cache folder.
- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 96e00ad0a: An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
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
