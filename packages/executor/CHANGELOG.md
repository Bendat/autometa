# @autometa/executor

## 1.0.0-rc.6

### Major Changes

- 0e8b4e84f: Add the `@autometa/executor/internal` subpath, which is not public API and carries no semver promise. `createStepArgumentMatcher` and the `StepArgumentMatcher` type moved there from the package root, so the public API does not grow just for the CLI's `verify`. Import them from `@autometa/executor/internal` if you must; they may change in any release.
- 3a2d744f7: **Breaking** (D-63): hooks of equal `order` and equal scope depth break the tie by registration order for `Before*` hooks and by the reverse of it for `After*` hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`), so teardown unwinds setup under the standalone runtime, Vitest, Jest and Playwright. An explicit `order` is unchanged: lower first for `Before*`, higher first for `After*`. To keep the old sequence, give the hooks explicit `order` values.
- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 7c36d9be7: `getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.

### Minor Changes

- 357705477: Diagnostics and exit codes. These are behaviour changes on the RC line, which is why the bump is minor and not patch.

  - **Invalid `--tags` expression (AM1206).** An expression that does not parse used to let the raw `@cucumber/tag-expressions` error escape (for `"@a and"` or `"not"`, only `empty stack`) and the CLI exited 1. It is now a coded `AM1206` error that quotes the expression, names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or a hook's `tags`), and hints at a dangling operator. The CLI checks the expression before starting any runner and exits 2. `@autometa/project` and `@autometa/executor` throw the new `TagExpressionError`, so the Vitest plugin, Jest transformer and Playwright loader print the same message. `@autometa/executor` now depends on `@autometa/project`.
  - **Exit codes.** A usage error from the argument parser (an unknown option, a missing argument) now exits 2 (was 1). A step or support file that throws or fails to compile while loading in the standalone runtime now exits 3 (was 1), reported as `AM1109` with the files being loaded. Failed scenarios still exit 1. When a native runner (Vitest, Jest, Playwright) exits non-zero, `autometa run` now exits with the runner's own code, and a runner killed by a signal gives 128 plus the signal number (130 for Ctrl+C); before, the signal case reported success. Scripts that test for exactly `1` should test for non-zero. The error-code registry's exit-code table says which codes are returned now.
  - **After-step hook errors.** When a step handler and an `AfterStep` hook both fail, the handler's error stays the primary failure and the hook's error is attached, with both messages in the message text. The hook's error used to replace the handler's.

- 7fbd41886: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- af8918108: Deprecate the `@failing` and `@fails` mode tags, which report a failing scenario as passed. Behaviour is unchanged. The first use of each tag in a run now emits one Node `DeprecationWarning` (code `AUTOMETA_DEPRECATED_TAG_FAILING` or `AUTOMETA_DEPRECATED_TAG_FAILS`) naming the feature file, feature and scenario, and saying the tag will be removed in a future major release. Replace known failures with an ordinary tag excluded through `test.tagFilter` (for example `not @known-failure`), or a `Pending(...)` step. `resolveModeFromTags` takes an optional third `origin` argument used only to name the first use in the warning; the new `ModeTagOrigin` type is exported.
- 6c0c368a1: Add the `attachment` event and `attach(data, mediaType, options)` (exported from `@autometa/executor`): a step or hook can attach text or binary data, and listeners receive it through `onAttachment` with the step or hook it belongs to. `hook.completed` now carries `status`, `durationMs` and `error` in its metadata, and `step.started` / `step.completed` carry the matched step definition's `definitionId`. All additions; existing events and payload keys are unchanged.
- 5b1e84a01: Add `world.runtime.getDataTable(options?)` and `world.runtime.requireDataTable(options?)`, which return the current step's table as a `DataTable` from `@autometa/gherkin` (strings, no coercion). `requireDataTable` throws a clear error when the step has no table; neither one clears the table. Pass `{ transpose: true }` to read a vertical key/value table. A standalone `getDataTable(world, options?)` is exported too. The `"matrix"` overloads of `getTable`, `consumeTable` and `requireTable` are marked `@deprecated` in favour of `DataTable#hashesBy()`; they keep working.
- db39610bf: A step whose options declare `table` and/or `docString` now receives them typed, on the world as `world.table` and `world.docString`. The executor reads the feature step's table through its `tableOf(...)`, `tableOf.schema(...)` or `defineTableType(...)` declaration (transposed first when the step sets `transpose: true`), reads the doc string through `docStringOf(...)`, `docStringOf.json(...)` or `defineDocStringType(...)`, and fails the step before its handler runs when either does not fit, with a `StepDataError` (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that names the cell. Cells are parsed by the runner's parameter types, matched as a whole; `string`, `word` and the anonymous type take the text as it is. The table and doc string are removed from the world when the step ends, and a world property of the same name is restored.

  A step that declares nothing is unchanged: `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers work as before. Exports `createCellTypeResolver`, `resolveDeclaredStepData`, `attachDeclaredStepData` and `detachDeclaredStepData`.

- 0ec77ab44: `onHostEnd(handler)` asks for work that has to wait for the end of what the host runs, not the end of one feature: a root-level `afterAll` that every feature registration adds when a handler is waiting, so a Vitest or Jest test file, a Playwright worker's spec file or the standalone run runs it after its last test. The suite tree uses it to end the worker and run scopes of its fixtures.
- b21db10d2: `ExecutorRuntime` gains an optional `loadFailure(title, error)`, which reports a feature that could not be loaded as a failure that focus, skip and mode do not apply to. The standalone runtime offers it.
- 65d17ec4a: A scenario that ends pending (a `requires` its environment does not meet, or a pending step) is reported as skipped on Vitest and Playwright, with the reason, where it showed as passed. `ExecutorRuntime` gains an optional `skipCurrentTest`, which the executor calls once the scenario's events are out. Jest has no way to skip a running test and still shows the scenario as passed; the scenario events report it as skipped.
- 9cecf3a62: Scenarios that will not run now emit events. A scenario excluded by the tag filter, excluded while tagged `@skip`, or in skip mode (its own, or its Feature, Rule or Scenario Outline's) emits `scenario.started`, `status.changed` and `scenario.completed` (plus `example.started` and `example.completed` for an outline row) with `metadata.status: "skipped"`, `durationMs: 0` and a `metadata.reason`: `"tag-filter"`, `"skip-tag"` (excluded by the filter and tagged `@skip`) or `"skip-mode"`. No step or hook events are emitted. The host runner still reports these tests as skipped. `feature.started` and `feature.completed` now fire even when every scenario of the feature is skipped. Skipped scenarios are reported by the scenario that runs nearest to them, inside its test, in the order the host runs the tests, once each even when Playwright spreads a feature over workers. A feature where nothing runs is reported while the feature file is collected, because no host runner runs the hooks of a fully skipped suite. `ExecutorRuntime` gains three optional members: `focusRequiresRunnableTest`, which is `true` for a host (Jest) where a `.only` suite of skipped tests focuses nothing, and otherwise lets the executor treat a focused suite whose scenarios are all excluded as focus that makes the host skip the rest, `reportsSkippedFeatures()`, so a host that collects files in several processes reports such a feature once, and `onCollected(callback)`, so a runtime that registers every feature before running any (the standalone runtime) can wait for the events of features where nothing runs, which it reports one feature at a time in registration order, and can report a feature that another feature's `.only` skips entirely. `onCollected` takes an optional second argument naming the feature (`CollectionSource`), so a runtime can say which feature a failed callback belonged to. A skipped scenario counts as reported only once every listener has handled it, so a strict listener that throws while it is reported fails the reporting test again on every retry. Focus (`.only`) is taken into account when choosing which scenario reports a skipped one. A strict listener that throws while a feature where nothing runs is reported produces a warning with the code `AUTOMETA_SKIPPED_EVENTS_FAILED`, since no test can fail.
- 18421bcad: Run each step handler in a step scope. `runInStepScope`, `tryGetStepScope` and the `StepScope` type are exported: code running inside a step can register an end-of-step finalizer that decides the step's outcome, which is how `ensure.soft` failures fail the step with one aggregated error listing all of them. Steps that register nothing behave exactly as before.
- dfe3519a1: Timeouts accept duration strings such as `'500ms'`, `'30s'`, `'2m'` and `'1.5h'`, the same forms `@autometa/assertions` takes for `ensure.eventually`. This works for the config `test.timeout`, and for feature, rule, scenario, step and hook timeouts. Numbers (milliseconds), `[value, unit]` tuples and `{ duration, unit }` objects keep working. A malformed string such as `'30sec'` fails with an error that lists the accepted forms (config validation rejects it at load time).
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/core` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- e7ac67526: The suite tree's world says where it is and how things went. Every world of feature scope or narrower (steps, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, and the factory of a feature- or scenario-scoped fixture) has `feature: { name, tags, uri }`, read-only, with `uri` relative to the project root and `/` between folders. `scenario.example` is `{ index, values }` for a row of a scenario outline (`index` counts from 0 in its `Examples` table, `values` are the cells by header as written) and is absent otherwise. `step` is `{ text, keyword, line }`: the word as written in the feature file, trimmed (`"And"`, `"*"`, or the language's own), and the 1-based line (for an outline row, the step's line in the outline); step packs have them too. `AfterStep` is told `step.status` (`'passed' | 'failed' | 'skipped' | 'pending'`; a step that called `skip` is `'pending'`) and `step.error`, the value the step threw as it was thrown, and `After` is told `scenario.status` and `scenario.error`: the outcome of the `Before` hooks and the steps, fixed before the first `After` hook runs. `status` and `error` exist only there, in the types and at run time: the union will grow, so compare with `'passed'` and do not list the others. `error` is not redacted in process, even when the step threw a secret: the tree masks a copy of the error for the report, and `log`, `attach` and an error a hook throws still go through the redactor. `AfterStep` already ran after a failed step; a test now covers it. `feature` is a built-in name of the world, so a fixture called `feature` is `AM2511`, as `scenario` and `step` are.

  `@autometa/executor` adds the same facts to the context of a hook: `metadata.step` gains `line` and, in an after-step hook, `error`; `metadata.scenario` gains `example` and, in an after-scenario hook, `status` and `error` (the thrown value, not the report's wrapper). `@autometa/executor` also exports `reportThrown(thrown, reported)` for a host that masks what a step or a hook throws: it tells the executor the value as thrown, so the hooks that run afterwards are given it, while the error that leaves the step stays the masked one. `@autometa/env`'s `redactError(error, { copy: true })` masks copies of the errors in the value and leaves the ones it was given as they were (without it an error is masked in place, as before). `@autometa/project` passes the feature's name, tags and uri to the tree's executor when it builds a feature's environment, and `feature` is required on the request: the world reads the feature from nowhere else.

  **Breaking:** `feature` is now required on `EnvironmentRequest` (`@autometa/suite-tree`) and `TreeEnvironmentRequest` (`@autometa/project`). Code that builds a tree environment request itself must pass `feature: { name, tags, uri }`.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 92575f131: Publish `attach` and `tryGetAttachmentContext` on `globalThis` (`__AUTOMETA_EXECUTOR_ATTACH_API__`), next to the attachment context storage that was already there. A package that must not depend on the executor, such as the HTTP ledger in `@autometa/http`, uses it to attach a record to the running step. No change to the executor's exports.
- 53fa9cae8: `attach()` records nothing once its step or hook has ended, even from a handler that kept running after a timeout. A failing hook's `durationMs` is measured when the handler settles, before `onError` listeners run. New export: `createAttachmentScope`.

  A failing step's `durationMs` is likewise measured before `onError` listeners run.

- 98d48189e: A step whose parameter transforms include an async one that rejects, followed by one that throws, now fails with the thrown error and nothing else. Before, the async transform's rejection went unhandled and Node 22 ended the whole run.
- 018f686e4: `feature.started` and `feature.completed` events (and everything else carrying the feature ref) now include the feature file `uri`.
- 8b7d92250: A pending scenario is recognised across two copies of the package. The marker of `ScenarioPendingError` is a registered symbol, so a scenario a suite tree skips is reported as skipped under Playwright's loader, which holds an ES module and a CommonJS copy.
- b745c6a63: A step that times out now runs its step-end finalizers before it fails. Previously the handler was simply abandoned, so an awaited `ensure.eventually` kept polling to its own budget after the step had already failed, and soft failures and un-awaited assertion checks from that step were never reported. The step still fails with the timeout error as the primary error; an error from the finalizers is attached as its `cause`.
- 936a7b32b: The deprecation warning for `@failing` and `@fails` names `skip(reason)` from the world for an unfinished scenario, not a `Pending(...)` step, which a suite-tree project does not use.
- e6b5f88c7: A secret no longer reaches the runner, a reporter, the Messages stream or the console through an error that left a step by a road the redaction did not cover. Before, `ensure.soft(...)` in a hard node, a step's `AM5001` and a step that timed out with failures collected were thrown by the step's end-of-step finalizers, after the executor's masking had finished with the handler, so the aggregate (its message, each failure's message, `actual`, `expected`) held the secret as written. Now every error that leaves a step, a hook or a cleanup goes through one rule, `redactError` of `@autometa/env`, at two doors: `redacting(...)` around what the tree runs, and a new step-scope error mapper (`StepScope.mapStepError`, `@autometa/executor`) around what the step ends with, the finalizers' errors included. A mapper that throws fails closed: the step leaves with an error that keeps the original's name and code, a fixed message and nothing else of it.

  `redactError` now walks every field of an error, not a list of them (`message`, `stack`, `cause`, `errors`, `failures` and the `error` each failure keeps, `actual`, `expected`, `label`, the `unawaited` of `AM5001`, the headers of an HTTP client's error, any field an error class adds). A value in a field is copied with the secret masked when it holds one (arrays, plain objects, instances of your own classes, maps, sets and bytes), so what a test still holds is never changed; a value that cannot be copied is replaced by its masked text; anything nested deeper than 64 levels becomes a note. An error is still masked in place, so its identity, class, `name` and `code` stay, and an error that holds a secret where it cannot be written (a frozen one) comes back as a copy with the same prototype; a sealed error is masked in place. A thrown string is masked, and so are the strings in a thrown object. The function does not throw: an error it cannot walk is replaced by one that names the class and the code and holds no message.

  A `message`, `cause` or other reporting field that is a getter (on the error or on its class) is read through the getter and masked; a value in a cycle that holds a secret is copied with the cycle kept, and the original is never returned once a secret was found in it. The same holds for a field read from the error's class or from the error it was made from.

- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- f545199e5: Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.
- 444d3d531: A step or an executor hook whose handler never awaits now times out when it finishes over its `timeout`. Before, a synchronous loop that ran past the limit and then returned still passed, because its promise settles in a microtask, before the timer can fire. The handler's outcome is now checked against the clock when it settles, and a step or hook that finished over its limit fails with the same `ExecutionTimeoutError` an async one gets, naming it and its limit. Steps and hooks that finish inside their limit, and those without a limit, are unchanged.
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [8b7d92250]
- Updated dependencies [72786509d]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [f89d6e706]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
- Updated dependencies [dfe3519a1]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [018f686e4]
- Updated dependencies [4705c95d1]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [ad763bd5f]
- Updated dependencies [51411ed5f]
- Updated dependencies [1b8169786]
- Updated dependencies [cb678d447]
- Updated dependencies [974cb1bfa]
- Updated dependencies [606deadc7]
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
- Updated dependencies [99bced0c2]
- Updated dependencies [383ee2ebb]
- Updated dependencies [3748eaa44]
- Updated dependencies [3a2d744f7]
- Updated dependencies [31af565a4]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [0a8b76869]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [0454d5ee0]
- Updated dependencies [52ebafc0b]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [f545199e5]
- Updated dependencies [0066796c6]
- Updated dependencies [7a3849cc2]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [46ffc2386]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [3e5950326]
- Updated dependencies [9e97ffafa]
- Updated dependencies [7fbf2772e]
- Updated dependencies [09aae0fa0]
- Updated dependencies [96e00ad0a]
- Updated dependencies [e7ac67526]
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/config@1.0.0-rc.5
  - @autometa/errors@1.0.0-rc.3
  - @autometa/events@1.0.0-rc.5
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/project@1.0.0-rc.0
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
