# @autometa/test-builder

## 1.0.2

### Patch Changes

- Updated dependencies [ef52d3a64]
  - @autometa/scopes@1.1.0

## 1.0.1

### Patch Changes

- 6b275fbba: A parameter type's RegExp keeps its `u` flag: `/\p{Lu}[\p{L} ]*/u` now matches accented names. An expression that names
  such a type is compiled with `u`. `i`, `m`, `g` and `y` were already refused by Cucumber, and the error now names the
  type. `s` and `v` are still ignored, now with the warning AM2541; 2.0 will refuse them.
  A pattern that an expression cannot use is the diagnostic AM2542, which says which step was being matched.
- Updated dependencies [6b275fbba]
  - @autometa/cucumber-expressions@1.0.1

## 1.0.0

### Major Changes

- 15e4d84f5: refactor(errors)!: `RecordedBindingError` extends `DiagnosticError` (D-115)

  Breaking:

  - `RecordedBindingError` extends `DiagnosticError`. Its message is `AM1010: ...` or `AM1018: ...` where it was `AM1010 error: ...` or `AM1018 error: ...`: one form for every diagnostic. `detail` is the text after the code.
  - `exitCode` is `3` for AM1010 (a load error, as before) and absent for AM1018. A failure of a step has no exit code (it was `1`).
  - The package depends on `@autometa/errors`.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 95f00d073: An undefined step now fails at run time with a code, on every host (the standalone runtime, Vitest, Jest and Playwright), as a `DiagnosticError` whose message starts with the code. A step no definition matches is `AM2101`. A step whose definition exists on a node the feature cannot see is `AM2103` (`AM2104` for a sibling module), with the plan's own text: it names the definition, its node and its file and line, as the preflight and `autometa steps` print it. The plan records the finding in the manifest's bindings (`outOfScope`, an optional field on a recorded step; a manifest without it still reads, and reports the step as `AM2101`).

  The run-time message text changes, so anything that matches it should be updated: it now starts with `AM2101: No step definition matched:` instead of `No step definition matched:`, and the error's class is `DiagnosticError` rather than `Error`. The "Closest step (weak match)" suggestion is gone from the run-time error, because a definition that only shares the keyword with the step pointed at something unrelated; a near match is still listed. The dry-run report keeps its weak-match hint.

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

- 3e86a3ca6: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 465813ecc: A recorded binding of an outline step may list rows the selection skipped (`skipped`). Registering such a row is no longer AM1010 (a stale manifest): nothing is bound for it because it does not run. A row that does run anyway (the worker's selection is not the one the manifest was written for) fails with AM1018 instead of being matched.
- 7b7a19866: A feature scope that carries recorded bindings (`ScopeNode.bindings`) is built from them: each step runs the definition the plan bound it to and nothing is matched again, so every worker agrees with the plan about which definition a step runs. A step line the bindings do not cover is AM1010 (`RecordedBindingError`, thrown while the feature is registered). A recorded definition the scenario's steps environment does not have, whose keyword is not the step's (a Given edited into a Then; And, But and \* take any), or whose expression does not match the step's text, is AM1018: the step fails with that code when the scenario reaches it, and the rest of the file runs. A scope without bindings matches as before.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- f545199e5: Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 3bcffc028: A feature written in another Gherkin dialect (`# language: pt`, `de`, `fr` and the rest) now runs. Steps whose keyword is not English, such as `Dado`, `Quando` and `Então`, failed before any step ran with `Unsupported Gherkin step keyword`. A parsed step now carries a `keywordType` (`context`, `action`, `outcome`, `conjunction` or `unknown`) taken from the Gherkin parser, and the test plan reads it to pick a `Given`, `When` or `Then` definition. A conjunction or `*` in any language takes any definition, as `And`, `But` and `*` do.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 7358725fd: Allow the same step definition to be matched and executed multiple times within a scenario (e.g. when reused in a Background and later steps).
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [feb820939]
- Updated dependencies [dfe3519a1]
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
- Updated dependencies [51411ed5f]
- Updated dependencies [f46b07b90]
- Updated dependencies [194871e06]
- Updated dependencies [2c80e858e]
- Updated dependencies [8be7c3be0]
- Updated dependencies [606deadc7]
- Updated dependencies [0d23fe30e]
- Updated dependencies [c341ae79b]
- Updated dependencies [7b7a19866]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [d771b31ed]
- Updated dependencies [8584f0baf]
- Updated dependencies [0066796c6]
- Updated dependencies [202ccae63]
- Updated dependencies [3e5950326]
- Updated dependencies [7fbf2772e]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
  - @autometa/scopes@1.0.0
  - @autometa/cucumber-expressions@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0

## 1.0.0-rc.5

### Major Changes

- 15e4d84f5: refactor(errors)!: `RecordedBindingError` extends `DiagnosticError` (D-115)

  Breaking:

  - `RecordedBindingError` extends `DiagnosticError`. Its message is `AM1010: ...` or `AM1018: ...` where it was `AM1010 error: ...` or `AM1018 error: ...`: one form for every diagnostic. `detail` is the text after the code.
  - `exitCode` is `3` for AM1010 (a load error, as before) and absent for AM1018. A failure of a step has no exit code (it was `1`).
  - The package depends on `@autometa/errors`.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 95f00d073: An undefined step now fails at run time with a code, on every host (the standalone runtime, Vitest, Jest and Playwright), as a `DiagnosticError` whose message starts with the code. A step no definition matches is `AM2101`. A step whose definition exists on a node the feature cannot see is `AM2103` (`AM2104` for a sibling module), with the plan's own text: it names the definition, its node and its file and line, as the preflight and `autometa steps` print it. The plan records the finding in the manifest's bindings (`outOfScope`, an optional field on a recorded step; a manifest without it still reads, and reports the step as `AM2101`).

  The run-time message text changes, so anything that matches it should be updated: it now starts with `AM2101: No step definition matched:` instead of `No step definition matched:`, and the error's class is `DiagnosticError` rather than `Error`. The "Closest step (weak match)" suggestion is gone from the run-time error, because a definition that only shares the keyword with the step pointed at something unrelated; a near match is still listed. The dry-run report keeps its weak-match hint.

### Minor Changes

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 465813ecc: A recorded binding of an outline step may list rows the selection skipped (`skipped`). Registering such a row is no longer AM1010 (a stale manifest): nothing is bound for it because it does not run. A row that does run anyway (the worker's selection is not the one the manifest was written for) fails with AM1018 instead of being matched.
- 7b7a19866: A feature scope that carries recorded bindings (`ScopeNode.bindings`) is built from them: each step runs the definition the plan bound it to and nothing is matched again, so every worker agrees with the plan about which definition a step runs. A step line the bindings do not cover is AM1010 (`RecordedBindingError`, thrown while the feature is registered). A recorded definition the scenario's steps environment does not have, whose keyword is not the step's (a Given edited into a Then; And, But and \* take any), or whose expression does not match the step's text, is AM1018: the step fails with that code when the scenario reaches it, and the rest of the file runs. A scope without bindings matches as before.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- f545199e5: Closest-step suggestions for undefined steps are now placeholder-aware. Parameters (`{string}`, `{int}`, custom parameter types, regex groups), optional text and `a/b` alternatives no longer count as differences, so typos in steps with long strings or several numbers produce suggestions instead of none. When no same-keyword definition passes the similarity threshold, the best one is still shown as "Closest step (weak match)" in both the run-time error and the `--dry-run` report. `StepResolutionIssue.suggestions` gains an optional `weakMatch` flag.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 3bcffc028: A feature written in another Gherkin dialect (`# language: pt`, `de`, `fr` and the rest) now runs. Steps whose keyword is not English, such as `Dado`, `Quando` and `Então`, failed before any step ran with `Unsupported Gherkin step keyword`. A parsed step now carries a `keywordType` (`context`, `action`, `outcome`, `conjunction` or `unknown`) taken from the Gherkin parser, and the test plan reads it to pick a `Given`, `When` or `Then` definition. A conjunction or `*` in any language takes any definition, as `And`, `But` and `*` do.
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [feb820939]
- Updated dependencies [dfe3519a1]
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
- Updated dependencies [51411ed5f]
- Updated dependencies [8be7c3be0]
- Updated dependencies [606deadc7]
- Updated dependencies [0d23fe30e]
- Updated dependencies [7b7a19866]
- Updated dependencies [459a7f7b8]
- Updated dependencies [0454d5ee0]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [d771b31ed]
- Updated dependencies [8584f0baf]
- Updated dependencies [0066796c6]
- Updated dependencies [202ccae63]
- Updated dependencies [3e5950326]
- Updated dependencies [7fbf2772e]
- Updated dependencies [09aae0fa0]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/cucumber-expressions@1.0.0-rc.4
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3

## 1.0.0-rc.4

### Minor Changes

- 3e86a3ca: fix(cli): make `--dry-run` resolve steps without executing scenarios or hooks

  - Previously a dry run with a native runner still executed scenarios and hooks, and a standalone dry run never resolved steps, so undefined steps were not reported.
  - The executor now supports a dry-run mode (`dryRun` option on `registerFeaturePlan`, or `AUTOMETA_DRY_RUN=1`) that resolves every step without invoking step handlers, hooks, world creation or lifecycle events.
  - Undefined and ambiguous steps fail the scenario with `file:line` diagnostics and "did you mean" suggestions, so the run exits non-zero.
  - `@autometa/test-builder` exposes `ScenarioExecution.analyzeSteps()` and the `StepResolutionIssue` type.
  - The CLI sets `AUTOMETA_DRY_RUN` for spawned Vitest, Jest and Playwright runs (it no longer uses `--passWithNoTests`, `--listTests` or `--list`, which never resolved steps).
  - The Vitest, Jest and Playwright feature bridges set the feature `uri` (relative path) so diagnostics can point at the feature file.

### Patch Changes

- Updated dependencies [f46b07b9]
- Updated dependencies [2c80e858]
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.3

## 1.0.0-rc.3

### Patch Changes

- 7358725f: Allow the same step definition to be matched and executed multiple times within a scenario (e.g. when reused in a Background and later steps).

## 1.0.0-rc.2

### Patch Changes

- Updated dependencies [1bd3dbe5]
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.2

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- Updated dependencies
  - @autometa/cucumber-expressions@1.0.0-rc.1
  - @autometa/gherkin@1.0.0-rc.1
  - @autometa/scopes@1.0.0-rc.1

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
  - @autometa/cucumber-expressions@1.0.0-rc.0
  - @autometa/gherkin@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.0

## 0.4.2

### Patch Changes

- @autometa/dto-builder@0.13.11
- @autometa/app@0.4.2
- @autometa/gherkin@0.7.2
- @autometa/scopes@0.7.2
- @autometa/events@0.3.2

## 0.4.1

### Patch Changes

- Updated dependencies [da669a3]
  - @autometa/app@0.4.1
  - @autometa/dto-builder@0.13.10
  - @autometa/scopes@0.7.1
  - @autometa/gherkin@0.7.1
  - @autometa/events@0.3.1

## 0.4.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

### Patch Changes

- Updated dependencies [7440e9f]
  - @autometa/gherkin@0.7.0
  - @autometa/events@0.3.0
  - @autometa/scopes@0.7.0
  - @autometa/app@0.4.0

## 0.3.8

### Patch Changes

- Updated dependencies [205ee3b]
  - @autometa/gherkin@0.6.15
  - @autometa/events@0.2.27
  - @autometa/scopes@0.6.6

## 0.3.7

### Patch Changes

- bc46a37: fix: logging reported groups with skipped tests and failed

## 0.3.6

### Patch Changes

- 23dacf2: fix: non negative tag filters being skipped when group is untagged

## 0.3.5

### Patch Changes

- Updated dependencies [1d3f84e]
  - @autometa/app@0.3.5
  - @autometa/scopes@0.6.5

## 0.3.4

### Patch Changes

- Updated dependencies [6e2203c]
  - @autometa/gherkin@0.6.14
  - @autometa/events@0.2.26
  - @autometa/scopes@0.6.4

## 0.3.3

### Patch Changes

- Updated dependencies [bf6e5dd]
  - @autometa/gherkin@0.6.13
  - @autometa/events@0.2.25
  - @autometa/scopes@0.6.3

## 0.3.2

### Patch Changes

- c9cc41c: fix: additional example interpolation fixes
- Updated dependencies [c9cc41c]
  - @autometa/gherkin@0.6.12
  - @autometa/events@0.2.24
  - @autometa/scopes@0.6.2

## 0.3.1

### Patch Changes

- Updated dependencies [be770fc]
  - @autometa/gherkin@0.6.11
  - @autometa/events@0.2.23
  - @autometa/scopes@0.6.1

## 0.3.0

### Minor Changes

- 884c9dd: Add support to access App instance from cucumber expression transformer

### Patch Changes

- Updated dependencies [884c9dd]
  - @autometa/scopes@0.6.0

## 0.2.13

### Patch Changes

- Updated dependencies [51ad241]
  - @autometa/gherkin@0.6.10
  - @autometa/events@0.2.22
  - @autometa/scopes@0.5.12

## 0.2.12

### Patch Changes

- Updated dependencies [603d0d0]
  - @autometa/dto-builder@0.13.9
  - @autometa/gherkin@0.6.9
  - @autometa/scopes@0.5.11
  - @autometa/events@0.2.21

## 0.2.11

### Patch Changes

- Updated dependencies [4e78dc4]
  - @autometa/scopes@0.5.10

## 0.2.10

### Patch Changes

- Updated dependencies [7a10612]
  - @autometa/scopes@0.5.9

## 0.2.9

### Patch Changes

- @autometa/dto-builder@0.13.8
- @autometa/app@0.3.4
- @autometa/gherkin@0.6.8
- @autometa/scopes@0.5.8
- @autometa/events@0.2.20

## 0.2.8

### Patch Changes

- Updated dependencies [536004e]
- Updated dependencies [bac2661]
  - @autometa/dto-builder@0.13.7
  - @autometa/app@0.3.3
  - @autometa/gherkin@0.6.7
  - @autometa/scopes@0.5.7
  - @autometa/events@0.2.19

## 0.2.7

### Patch Changes

- Updated dependencies [cccedea]
  - @autometa/dto-builder@0.13.6
  - @autometa/gherkin@0.6.6
  - @autometa/scopes@0.5.6
  - @autometa/events@0.2.18

## 0.2.6

### Patch Changes

- Updated dependencies [db87a56]
  - @autometa/dto-builder@0.13.5
  - @autometa/gherkin@0.6.5
  - @autometa/scopes@0.5.5
  - @autometa/events@0.2.17

## 0.2.5

### Patch Changes

- Updated dependencies [ae7e34f]
  - @autometa/dto-builder@0.13.4
  - @autometa/gherkin@0.6.4
  - @autometa/scopes@0.5.4
  - @autometa/events@0.2.16

## 0.2.4

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.3
  - @autometa/gherkin@0.6.3
  - @autometa/scopes@0.5.3
  - @autometa/events@0.2.15

## 0.2.3

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.2
  - @autometa/gherkin@0.6.2
  - @autometa/scopes@0.5.2
  - @autometa/events@0.2.14

## 0.2.2

### Patch Changes

- Updated dependencies [95512a3]
  - @autometa/dto-builder@0.13.1
  - @autometa/gherkin@0.6.1
  - @autometa/scopes@0.5.1
  - @autometa/events@0.2.13

## 0.2.1

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/dto-builder@0.13.0
  - @autometa/gherkin@0.6.0
  - @autometa/scopes@0.5.0
  - @autometa/events@0.2.12

## 0.2.0

### Minor Changes

- d563916: feat: replace 'reflect-metadata' with custom solution

### Patch Changes

- Updated dependencies [d563916]
  - @autometa/dto-builder@0.12.0
  - @autometa/gherkin@0.5.8
  - @autometa/scopes@0.4.14
  - @autometa/app@0.3.2
  - @autometa/events@0.2.11

## 0.1.42

### Patch Changes

- Updated dependencies [6c4bb8d]
  - @autometa/app@0.3.1
  - @autometa/scopes@0.4.13

## 0.1.41

### Patch Changes

- Updated dependencies [98d911f]
  - @autometa/app@0.3.0
  - @autometa/scopes@0.4.12

## 0.1.40

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2
  - @autometa/app@0.2.4
  - @autometa/asserters@0.1.8
  - @autometa/events@0.2.10
  - @autometa/gherkin@0.5.7
  - @autometa/phrases@0.1.12
  - @autometa/scopes@0.4.11

## 0.1.39

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1
  - @autometa/app@0.2.3
  - @autometa/asserters@0.1.7
  - @autometa/events@0.2.9
  - @autometa/gherkin@0.5.6
  - @autometa/phrases@0.1.11
  - @autometa/scopes@0.4.10

## 0.1.38

### Patch Changes

- Updated dependencies [eeccd7d]
  - @autometa/scopes@0.4.9

## 0.1.37

### Patch Changes

- Updated dependencies [09ddb3c]
  - @autometa/scopes@0.4.8

## 0.1.36

### Patch Changes

- Updated dependencies [4f7d4d0]
  - @autometa/dto-builder@0.11.1
  - @autometa/gherkin@0.5.5
  - @autometa/scopes@0.4.7
  - @autometa/events@0.2.8

## 0.1.35

### Patch Changes

- Updated dependencies [edf1819]
  - @autometa/scopes@0.4.6

## 0.1.34

### Patch Changes

- Updated dependencies [8ec0cdc]
  - @autometa/app@0.2.2
  - @autometa/scopes@0.4.5

## 0.1.33

### Patch Changes

- Updated dependencies [0c070cb]
  - @autometa/asserters@0.1.6
  - @autometa/app@0.2.1
  - @autometa/phrases@0.1.10
  - @autometa/scopes@0.4.4

## 0.1.32

### Patch Changes

- Updated dependencies [6fe8f64]
  - @autometa/gherkin@0.5.4
  - @autometa/scopes@0.4.3
  - @autometa/events@0.2.7

## 0.1.31

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/errors@0.2.0
  - @autometa/dto-builder@0.11.0
  - @autometa/app@0.2.0
  - @autometa/asserters@0.1.5
  - @autometa/events@0.2.6
  - @autometa/gherkin@0.5.3
  - @autometa/phrases@0.1.9
  - @autometa/scopes@0.4.2

## 0.1.30

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/bind-decorator@0.5.1
  - @autometa/dto-builder@0.10.1
  - @autometa/asserters@0.1.4
  - @autometa/gherkin@0.5.2
  - @autometa/phrases@0.1.8
  - @autometa/errors@0.1.4
  - @autometa/events@0.2.5
  - @autometa/scopes@0.4.1
  - @autometa/app@0.1.13

## 0.1.29

### Patch Changes

- Updated dependencies [de6dad7]
  - @autometa/scopes@0.4.0

## 0.1.28

### Patch Changes

- @autometa/scopes@0.3.6

## 0.1.27

### Patch Changes

- @autometa/scopes@0.3.5

## 0.1.26

### Patch Changes

- @autometa/scopes@0.3.4

## 0.1.25

### Patch Changes

- @autometa/scopes@0.3.3

## 0.1.24

### Patch Changes

- Updated dependencies [4b796f8]
  - @autometa/gherkin@0.5.1
  - @autometa/events@0.2.4
  - @autometa/scopes@0.3.2

## 0.1.23

### Patch Changes

- Updated dependencies [4ee4e99]
  - @autometa/scopes@0.3.1
  - @autometa/app@0.1.12

## 0.1.22

### Patch Changes

- Updated dependencies [329c6b8]
  - @autometa/gherkin@0.5.0
  - @autometa/scopes@0.3.0
  - @autometa/events@0.2.3

## 0.1.21

### Patch Changes

- Release Bump
- Updated dependencies
  - @autometa/phrases@0.1.7
  - @autometa/scopes@0.2.20
  - @autometa/app@0.1.11

## 0.1.20

### Patch Changes

- Updated dependencies [85050386]
  - @autometa/phrases@0.1.6
  - @autometa/app@0.1.10
  - @autometa/scopes@0.2.19

## 0.1.19

### Patch Changes

- fix: exporting event types
- Updated dependencies
  - @autometa/events@0.2.2
  - @autometa/scopes@0.2.18

## 0.1.18

### Patch Changes

- Updated dependencies [3672161c]
  - @autometa/events@0.2.1
  - @autometa/scopes@0.2.17

## 0.1.17

### Patch Changes

- Updated dependencies [51d88780]
  - @autometa/events@0.2.0
  - @autometa/scopes@0.2.16

## 0.1.16

### Patch Changes

- 5b44aa88: Fix: miscalculated Levenshtein distance when comparing a gherkin step literal to a cucumber expression with a string expression
- Updated dependencies [5b44aa88]
  - @autometa/scopes@0.2.15

## 0.1.15

### Patch Changes

- 4af1139a: Fix: fuzzy search for step names prints malformed strings
- Updated dependencies [4af1139a]
  - @autometa/scopes@0.2.14

## 0.1.14

### Patch Changes

- Updated dependencies [4bbb87e4]
  - @autometa/scopes@0.2.13

## 0.1.13

### Patch Changes

- ddbdb401: Fix: World object not resolving correctly with DI
- Updated dependencies [ddbdb401]
  - @autometa/app@0.1.9
  - @autometa/scopes@0.2.12

## 0.1.12

### Patch Changes

- 2cbc095e: Fix: skipped hooks causing failure badge to appear in logs

## 0.1.11

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/scopes@0.2.11
  - @autometa/app@0.1.8
  - @autometa/asserters@0.1.3
  - @autometa/errors@0.1.3
  - @autometa/events@0.1.6
  - @autometa/gherkin@0.4.5
  - @autometa/phrases@0.1.5
  - @autometa/types@0.4.1

## 0.1.10

### Patch Changes

- Fix: bad dist published
- Updated dependencies
  - @autometa/scopes@0.2.10
  - @autometa/app@0.1.7

## 0.1.9

### Patch Changes

- f167963f: Fix: typo in AutometaWorld 'dfromPhrase' -> 'fromPhrase'
- Updated dependencies [f167963f]
  - @autometa/app@0.1.6
  - @autometa/scopes@0.2.9

## 0.1.8

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2
  - @autometa/scopes@0.2.8
  - @autometa/app@0.1.5
  - @autometa/asserters@0.1.2
  - @autometa/events@0.1.5
  - @autometa/gherkin@0.4.4
  - @autometa/phrases@0.1.4

## 0.1.7

### Patch Changes

- Updated dependencies [ff45dc43]
  - @autometa/events@0.1.4
  - @autometa/scopes@0.2.7

## 0.1.6

### Patch Changes

- 29ed7239: fix(test-builder): onStepStart event not firing
- Updated dependencies [29ed7239]
  - @autometa/gherkin@0.4.3
  - @autometa/events@0.1.3
  - @autometa/scopes@0.2.6

## 0.1.5

### Patch Changes

- 4a16497d: fix(scopes): hooks not executing without tag expressions
- Updated dependencies [4a16497d]
  - @autometa/scopes@0.2.5
  - @autometa/app@0.1.4

## 0.1.4

### Patch Changes

- e243e8b4: fix: globally scoped hooks not executing
- Updated dependencies [e243e8b4]
  - @autometa/scopes@0.2.4
  - @autometa/gherkin@0.4.2

## 0.1.3

### Patch Changes

- Updated dependencies [0cc7f6aa]
  - @autometa/phrases@0.1.3
  - @autometa/app@0.1.3
  - @autometa/scopes@0.2.3

## 0.1.2

### Patch Changes

- Updated dependencies [e8f02f3a]
  - @autometa/gherkin@0.4.1
  - @autometa/phrases@0.1.2
  - @autometa/errors@0.1.1
  - @autometa/scopes@0.2.2
  - @autometa/app@0.1.2
  - @autometa/asserters@0.1.1

## 0.1.1

### Patch Changes

- Updated dependencies [bf23fc4]
  - @autometa/phrases@0.1.1
  - @autometa/app@0.1.1
  - @autometa/scopes@0.2.1

## 0.1.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/bind-decorator@0.5.0
  - @autometa/dto-builder@0.10.0
  - @autometa/app@0.1.0
  - @autometa/asserters@0.1.0
  - @autometa/errors@0.1.0
  - @autometa/gherkin@0.4.0
  - @autometa/phrases@0.1.0
  - @autometa/scopes@0.2.0
  - @autometa/types@0.4.0
