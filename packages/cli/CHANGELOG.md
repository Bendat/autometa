# @autometa/cli

## 1.0.0-rc.9

### Major Changes

- 606deadc: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 4bfdbb6b: A feature that cannot be placed (`AM2108`: a directory or `@scope` tag names a group the config does not declare) now fails that feature alone under `autometa run --standalone`, as it does under Vitest, Jest and Playwright (D-63), instead of stopping the whole run with exit code 2. The other features run, the console report lists the feature as a failed scenario, the exit code is 1, and `--format messages` writes it as a failed test-run hook (see the feature-failure record). The preflight of `autometa run` still prints the error but no longer stops the run for it, under any runner; `--strict` stops it with exit code 4. `autometa steps` and `autometa verify` still report it with exit code 2. `AUTOMETA_STANDALONE_LEGACY=1` keeps the earlier behaviour for this release.
- ba4f51f1: A config file that throws while it is loading is now reported as `AM1002`, names the config file, prints the cause's stack, and exits 3 (was an unlabelled stack trace and exit 1). A config that loads but fails schema validation is unchanged: the validation error, exit 1. `@autometa/project` exports `AM1002`, `configLoadFailure` and `isConfigValidationError`. The signal-to-exit-code mapping for native runners (128 plus the signal number) is now the tested function `runnerExitCode`. The error-code registry gains the `AM1002` section and a planned `AM3303` section.
- 35770547: Diagnostics and exit codes. These are behaviour changes on the RC line, which is why the bump is minor and not patch.

  - **Invalid `--tags` expression (AM1206).** An expression that does not parse used to let the raw `@cucumber/tag-expressions` error escape (for `"@a and"` or `"not"`, only `empty stack`) and the CLI exited 1. It is now a coded `AM1206` error that quotes the expression, names where it came from (`--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, `test.tagFilter` or a hook's `tags`), and hints at a dangling operator. The CLI checks the expression before starting any runner and exits 2. `@autometa/project` and `@autometa/executor` throw the new `TagExpressionError`, so the Vitest plugin, Jest transformer and Playwright loader print the same message. `@autometa/executor` now depends on `@autometa/project`.
  - **Exit codes.** A usage error from the argument parser (an unknown option, a missing argument) now exits 2 (was 1). A step or support file that throws or fails to compile while loading in the standalone runtime now exits 3 (was 1), reported as `AM1109` with the files being loaded. Failed scenarios still exit 1. When a native runner (Vitest, Jest, Playwright) exits non-zero, `autometa run` now exits with the runner's own code, and a runner killed by a signal gives 128 plus the signal number (130 for Ctrl+C); before, the signal case reported success. Scripts that test for exactly `1` should test for non-zero. The error-code registry's exit-code table says which codes are returned now.
  - **After-step hook errors.** When a step handler and an `AfterStep` hook both fail, the handler's error stays the primary failure and the hook's error is attached, with both messages in the message text. The hook's error used to replace the handler's.

- 6a86815e: `autometa run --standalone --format messages` now writes a feature that fails before any scenario runs (no steps environment for its group, `AM2112`) to `run.ndjson`. It is a failed `BEFORE_TEST_RUN` hook after `testRunStarted` (`testRunHookStarted`, then a `FAILED` `testRunHookFinished` with the exception) plus an `application/vnd.autometa.feature-failure+json` attachment with the code, the feature and the node, so Cucumber's HTML, pretty and JUnit formatters show it. Before, only the console report and the exit code showed it. The console report and the exit code are unchanged, and no test case is invented for the feature.
- 02eb3598: Add `autometa run --format messages[:path]` (short `-f`): the standalone runtime writes the run as Cucumber Messages (NDJSON), by default to `reports/run.ndjson`, with environment variables that look like secrets masked. An unsupported or empty `--format` stops the run with `AM1012` and exit code 2; under a native runner, in a dry run, or when the file cannot be written, `AM3104` warns and the run goes on.
- 3a2d744f: Under `stepScoping: "scoped"`, `autometa run --standalone` no longer stops the whole run when a group's feature finds no steps environment for its group (D-63). That feature fails, naming the node and the groups that have an environment, and the other features run, as under Vitest, Jest and Playwright. A feature that cannot be placed (`AM2108`) still stops the run with exit code 2.
- bfcb86e7: feat(cli): add `autometa list`, a machine-readable listing of groups and modules for CI job matrices

  - `autometa list [--groups] [--modules] [--json]` lists what `autometa run -g/-m` would run. It loads the project through `@autometa/project`, and honours `-c`, `-e`, `-g`, `-m` and `-t`.
  - `--json` prints a stable, versioned document (`autometa.list/v1`) with counts, an `empty` flag and the exact `autometa run` arguments for each group and module.
  - `--format github-matrix [--by group|module]` prints a ready-made `strategy.matrix`, leaving out anything the tag expression leaves with no scenarios.
  - An unknown group or module is AM1201, AM1202 or AM1203 and exits 2, as is an invalid tag expression (AM1206).

- e27c175c: feat(cli): `autometa list --by feature` and `--shards N`, to split a suite into CI jobs by feature file

  - `--features` (or `--by feature` with `text` or `json`) lists the feature files with something to run, each with its scenario count, weight and exact `autometa run` arguments.
  - `--format github-matrix --by feature` makes one job per feature file.
  - `--shards N` splits the feature files into at most `N` jobs of about the same weight (scenarios, with an outline counting one per example row), deterministically: the same project and flags always give the same shards. In a matrix each job runs `autometa run <flags> <paths>`; in JSON the listing gains `features` and `shards`.
  - An invalid `--shards` value, or `--shards` with `--by group` or `--by module`, is a usage error and exits 2.

- 35658de9: `autometa run` now checks the project before it starts a service or a runner (the preflight). It loads the project with its step files, plans it, and prints the findings to standard error, grouped by kind and file. A project with nothing to report prints nothing. Config, selection and load errors (a step file that throws, `AM1109`; a guard violation, `AM1108`) stop the run with exit code `2` or `3`, and `3` outranks `2`. Undefined, ambiguous and out-of-scope steps and the warnings `AM1101` to `AM1105` are printed and the run continues; `--strict` stops with the new exit code `4`. Skip it with `--no-preflight` or `AUTOMETA_PREFLIGHT=0` (for one minor release). It does not run under `--dry-run` and runs once at startup under `--watch`. Step files are now imported in the CLI process for Vitest, Jest and Playwright runs too, which adds roughly 150 to 230 milliseconds to a small project.
- ea5256e1: feat(cli): `autometa run` writes a project manifest and hands it to Vitest, Jest and Playwright

  Before it starts a native runner, `autometa run` loads the project once, writes a static manifest (`autometa.project/v1`) to `<cache folder>/manifests/<rev>.json`, and starts the runner with `AUTOMETA_MANIFEST` set to it. Every worker reads the same project instead of resolving it again. The manifest records the profile (`-e`), the tag filter (`--tags` over `AUTOMETA_TAGS` over the config) and the selection (`-g`, `-m`, paths), so each combination gets its own file.

  - An `AUTOMETA_MANIFEST` you set yourself is left alone.
  - No manifest is written for `--standalone`, when no native runner is found, or in `--watch` mode.
  - If the manifest cannot be written, `AM1013` is a warning and the runner resolves the project itself.
  - The CLI's own cache-folder code is gone: it uses `resolveProjectCacheDir` from `@autometa/project`, so the manifest lands where `getProject` and the docs expect. The folder is unchanged.

- 3efe7ec2: feat(cli): the standalone runtime places features and picks step files through the project model

  `autometa run --standalone` (and `autometa run` when no native runner is found) now asks `featureEntry` from `@autometa/project/runtime`, the function the Vitest, Jest and Playwright adapters call, which node each feature runs on, which events, support and step files that node loads, and which steps environment it runs in. The visibility rules come from `@autometa/project/pure`; the CLI's own step-file discovery, group inference and scoping code is no longer on the default path. Step and support files are still bundled with esbuild, from your `builder` settings, but no file runs until a feature needs it.

  - Support roots (`roots.support`, `roots.hooks`, `roots.app`, `roots.parameterTypes`) and `events` still load, as they always have in the standalone runtime.
  - `AUTOMETA_MANIFEST` is read as the adapters read it: when it names a manifest, the profile and file lists come from that file. A manifest that lists every step is checked (AM1010) as in the adapters: the bundle's inline source map gives each step the file it was written in. With a custom cache folder or a `builder.sourcemap` other than `inline` the check is skipped for the run.
  - `-g` and `-m` still narrow the step roots when the config has `modules.relativeRoots`.
  - A step file no feature can see is no longer imported, so one that throws no longer stops the run with `AM1109`. The error now names the file that failed, not every file.
  - A group feature whose group exports no steps environment runs in the only environment loaded, instead of stopping with "No steps environment found for group". With several environments and none for the group, the error names the node and the groups that have one.
  - A project with features and no step files still runs and reports undefined steps.
  - Temporary, for one minor release: `AUTOMETA_STANDALONE_LEGACY=1` goes back to the earlier code.

- 87415d52: feat(cli): add `autometa steps`, which reports undefined, ambiguous, out-of-scope and unused steps across the project without running anything. It loads the project with its step definitions, resolves `-g`, `-m`, `-t`, `-e` and feature paths as `run` does, and plans it with `planProject`. Text or `--json` (schema `autometa.steps/v1`); exit `0` by default, `4` under `--strict` for an undefined, ambiguous or out-of-scope step or a warning, `2` for a config or selection error, `3` when a step file throws while it loads. Also exports `stepsProject` and `buildStepsReport`.
- 7fbd4188: Add `autometa verify`, one staged command for "is this project right yet?". It loads the project in introspection mode and checks it in stages, stopping at the first that fails (or running all with `--all-stages`): `parse` (config, step and support files, features, selection), `resolve` (every step has exactly one definition its feature can see: AM2101 to AM2104, with AM2105 to AM2107 as warnings) and `bind` (the parameter types convert the arguments the features give, for every row of an outline: AM2110). No handler, hook or fixture runs. Paths, `-g`, `-m`, `-t`, `-e` and `-c` select as for `autometa steps`; `--changed` (against git `HEAD`) and `--since <ref>` verify only the features the changed files reach (AM1017 when git cannot answer). A feature that does not parse is AM2111. `--json` prints `autometa.verify/v1` (`rev`, `stages` with timings, `summary`, `diagnostics`, `next`). Exit codes: 0, 4 for an error (or a warning under `--strict`), 2 for a config, selection or usage error, 3 for a load error. The `types`, `lint`, `guard` and `run` stages and machine-readable fixes are not part of this release.

  `@autometa/project`: `loadProject` takes `parseErrors: "collect"`, which leaves a feature file that does not parse out of the model and lists it, with the parser's lines, in `LoadedProject.unparsed`; the default still throws. `@autometa/executor` adds `createStepArgumentMatcher`, the argument conversion a run applies before it calls a handler, under the internal subpath `@autometa/executor/internal` (not public API).

- d91497ee: `autometa run` writes a definitions manifest whenever its preflight ran, and a static one under `--no-preflight`, `--dry-run` or a preflight that could not finish. The preflight's model is written as it is, so no step file is imported a second time. `runPreflight` returns that `model`, and `prepareRunManifest` takes it. A manifest is written even when the preflight left a file half-loaded, but then it is static, because that file's definitions are unknown. With `--format messages`, the standalone runtime names steps and hooks by the project model's ids, as the executor reports them (`buildCatalogue` takes an `ids` map).
- f89d6e70: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- f20e3506: Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

  `@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).

- 4402c7a3: feat(cli): add `autometa generate openapi`

  - `@autometa/config` gets an `openapi.specs` section: each spec has a name, a `source` file and an optional `validate: "warn"`. Environments merge by spec name, and a misspelt key is reported like any unknown key.
  - `autometa generate openapi [specs...]` reads the section and writes typed code for each spec into `src/generated/openapi/<name>/`. `--check` writes nothing and exits with 1 when a generated file is missing, out of date or left over (`AM4410`). `-c` and `-e` work as for `run`.
  - `@autometa/openapi/runner` is what the command calls: `runGenerateOpenapi` takes the project root and the specs and returns what was written, the warnings and the findings.
  - `@autometa/openapi` is an optional peer dependency of `@autometa/cli`. Without it the command stops with `AM4412`.
  - New codes `AM4411` (no spec to generate, or a name that is not configured) and `AM4412`.

- da5065e5: feat(project): shared config discovery, the project root rule, and unknown-key checks

  - New package `@autometa/project` with `findConfig`, `requireConfig` and `resolveProjectRoot`. Config is found with `-c/--config`, then `AUTOMETA_CONFIG`, then an upward search of at most 50 folders (`autometa.config.<ext>`, then the shortest `autometa.<name>.config.<ext>`). A missing explicit file is `AM1001` and exits with code 2.
  - The folder holding the config is the project root. The CLI now resolves `roots`, group roots, `events` and globs from the config against it, not against the folder you run from. Patterns typed on the command line stay relative to the folder you run from. Native runners still start where you ran the command and receive absolute feature patterns when the two differ.
  - `AM1006` is a temporary warning, printed once per run, when a config path exists under the working folder but now resolves elsewhere. It names the entry and both locations, and is removed in a later minor release.
  - `autometa run -c <file>` now reaches Vitest, Jest and Playwright: the CLI sets the absolute path of the loaded config as `AUTOMETA_CONFIG` for the runner it starts.
  - Unknown config keys are reported as `AM1004`: a key close to a known one is an error with a "did you mean" hint, any other is a warning, and the new `--strict` flag makes every unknown key an error (exit code 2). `@autometa/config` adds `Config.source` (the raw `defineConfig` input) and `findUnknownConfigKeys`.
  - The CLI cache is now `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root, so bundled modules resolve the project's dependencies from a subfolder or a monorepo package.

- 5fac7685: Introspection mode and the preflight, after review. A step file that Autometa's own loader cannot import but the test runner may (a bare module name that only a Vite alias, tsconfig `paths` or Jest `moduleNameMapper` entry maps, a package that refuses to be required such as `vitest`, a `jest` or `vi` global) is now `AM1110`, a warning, instead of an `AM1109` error that stopped `autometa run` with exit 3. The file is reported under "Not checked", and `--strict` does not count it. A relative import that does not exist is still `AM1109`. A timer or handle a project file leaves running during the preflight is reported (`AM1105`) and then cleared or closed, so the CLI can exit. The detectors are switched off when a load ends, so a `child_process` or `fs` function a dependency captured during the load works as the original afterwards. The `@autometa/events` bus is swapped for an empty one during a load, so a listener an events file registers at the top level no longer runs twice. `copyFile` checks only its destination. An unrelated error thrown after a caught blocked call is reported as `AM1109`. A function a dependency captured during one load is checked again by the next load in the same process, instead of staying switched off for good. The preflight never reports or closes the process's own stdin, stdout or stderr, even when a step file's `console.log` is what created a piped stdout. A timer or handle one file leaves running is reported for that file but cleared only after every file has loaded, so a later file that awaits it (a support file's `ready` promise) no longer stalls the preflight. A timer a `node_modules` dependency starts is still reported (AM1105, a warning) but is no longer cleared, because the cached dependency cannot start it again. The loader-limit text in AM1110 shows paths with forward slashes.
- 7b7a1986: `autometa run` writes the plan's recorded bindings into the definitions manifest it writes after its preflight, so every Vitest, Jest and Playwright worker runs the definition the plan bound each step to instead of matching it again. The standalone runtime is handed the preflight's model, bindings included, and runs them too. `--no-preflight`, `--dry-run` and a preflight that left a file half-loaded still write a static manifest with no bindings, and workers match as before.
- 7a3849cc: feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

  - `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
  - `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
  - A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
  - A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
  - Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
  - The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 3327f48d: Step files load from folders whose path contains `~`, such as a Windows short-name temp folder (`C:\Users\RUNNER~1\...`). The CLI imported them by a `file:` URL that wrote `~` as `%7E`, which Vite's module runner did not decode, so a run inside Vitest failed with AM1109 ("Does the file exist?").
- da9e1d4d: The module loader that compiles TypeScript config and step files now keeps `@autometa/*` and `@cucumber/*` external, as the standalone module compiler already does. A tsconfig `paths` alias to package sources no longer makes esbuild bundle the ESM-only `@cucumber/gherkin`.
- 0df4fa86: `--format messages` leaves out definitions that lie outside the project root on Windows too: backslash separators and absolute paths on another drive are recognised, and a definition kept inside the project is written with forward slashes.
- 01885b12: The standalone runtime now places features and filters steps with the shared rules in `@autometa/project/pure` instead of its own copy. Behaviour is unchanged for valid projects: the same node per feature and the same visible steps in the same order, which a differential test over thirteen fixture projects checks against the old code. Equal-rank step definitions keep registration order, as in the earlier fix; where two definitions of the same rank match one step, the earlier-registered one wins.

  One visible change: a directory-scoped feature (`hoistedFeatures.scope: "directory"`) under a folder that names a group or module the config does not declare, with `hoistedFeatures.strict` on (the default), now stops the run with `AM2108` and exit code 2, printed on one line without a stack trace. It stopped the run before, with a plain error and exit code 1; the message now names the feature relative to the project root.

- 5e7df2e2: fix(cli): give each project its own cache folder under a shared `node_modules`. Sibling packages in a monorepo that resolve the same `node_modules/.cache/autometa` no longer share one cache, so concurrent runs cannot clobber each other's compiled output. The cache is now `node_modules/.cache/autometa/<hash of project root>` in that case; `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` are unchanged.
- 90da97df: The standalone runtime checks a definitions manifest (AM1010) and reports step locations in a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` as it does in the default cache folder; it only skips the check when `builder.sourcemap` is not `inline`.
- 9cecf3a6: The standalone runtime (`autometa run --standalone`) now runs `beforeAll` and `afterAll` around the tests of their suite, and only when a test beneath the suite runs, like Vitest, Jest and Playwright. They used to run immediately when the feature was registered, so `feature.started` and `feature.completed` fired back to back before any scenario, and feature-level and rule-level persistent scope hooks ran before the scenarios they belong to. The runtime also waits for the events of a feature where every scenario is skipped before it starts the run, one feature at a time in registration order. If reporting a feature at that point throws, the run continues and a warning with the code `AUTOMETA_COLLECTION_REPORT_FAILED` names the feature and its file.
- 1b816978: fix(cli): `autometa list` fixes from review

  - A tag on an `Examples` block now keeps its outline in `-t` selections (and so in the listing and matrix), as a run does. `@autometa/project` gives `ScenarioInput` an optional `exampleTags`, one list per Examples block, and `resolveProject` uses it.
  - `-m` on a nested module (`-m api/cities/districts`) no longer reports its group as empty or drops its job from a `--by module` matrix.
  - A group's `args` repeat the `-m` the listing was narrowed with, so the job runs only what was counted.
  - An invalid `list` option now has a code, AM1016, and still exits 2.
  - Shard weight counts only the example rows of the Examples blocks a tag expression keeps (`ScenarioInput.exampleRows`, `ScenarioModel.selectedExamples`).
  - Feature paths with glob characters are escaped in the arguments `list` gives to `run`.
  - Under Jest and Playwright, `autometa run` expands each feature argument (glob, relative to the working folder) and passes every file as an anchored, regex-escaped expression for exactly that file, so `case+1.feature` and the glob-escaped `case[[]1[]].feature` match only themselves. An argument that matches no file passes unchanged.
  - `autometa run` starts Jest, Playwright and Vitest with Node from the runner's own JavaScript entry file, with the arguments as an array and no shell, so a regular-expression feature filter is not rewritten by `sh` or `cmd.exe`. Without a resolvable entry it falls back to the `.bin` command (through a shell on Windows only).
  - `autometa list` also escapes `+` in a feature path (`case[+]1.feature`), which the glob expansion reads as a quantifier.

- 31f8873a: Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
- 4c2efd59: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 7b91bf02: `autometa verify`'s bind stage takes the rows that run from the plan's kept Examples blocks (`rowsThatRun`) instead of working out the tag expression again from the parsed feature. It still reads the parsed feature for a step with more distinct texts than the model keeps, so every kept row of such a step is checked.
- 0066796c: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- Updated dependencies [8c26bb0f]
- Updated dependencies [ba4f51f1]
- Updated dependencies [35770547]
- Updated dependencies [7fbd4188]
- Updated dependencies [72786509]
- Updated dependencies [af891810]
- Updated dependencies [f89d6e70]
- Updated dependencies [6c0c368a]
- Updated dependencies [92575f13]
- Updated dependencies [53fa9cae]
- Updated dependencies [5b1e84a0]
- Updated dependencies [db39610b]
- Updated dependencies [98d48189]
- Updated dependencies [018f686e]
- Updated dependencies [0e8b4e84]
- Updated dependencies [b21db10d]
- Updated dependencies [9cecf3a6]
- Updated dependencies [18421bca]
- Updated dependencies [b745c6a6]
- Updated dependencies [3a2d744f]
- Updated dependencies [dfe3519a]
- Updated dependencies [b2f8347f]
- Updated dependencies [77b6b516]
- Updated dependencies [5b1e84a0]
- Updated dependencies [018f686e]
- Updated dependencies [2c356adf]
- Updated dependencies [5462ca51]
- Updated dependencies [39a36a48]
- Updated dependencies [88baf72c]
- Updated dependencies [1f406f78]
- Updated dependencies [5b804345]
- Updated dependencies [98dde261]
- Updated dependencies [1b816978]
- Updated dependencies [cb678d44]
- Updated dependencies [281bef1c]
- Updated dependencies [f8d81a08]
- Updated dependencies [e7479cd7]
- Updated dependencies [31755914]
- Updated dependencies [606deadc]
- Updated dependencies [6956ac7e]
- Updated dependencies [f20e3506]
- Updated dependencies [4402c7a3]
- Updated dependencies [bcf76a3f]
- Updated dependencies [31f8873a]
- Updated dependencies [7fe22995]
- Updated dependencies [4c2efd59]
- Updated dependencies [1688317d]
- Updated dependencies [0c7157b4]
- Updated dependencies [0d23fe30]
- Updated dependencies [465813ec]
- Updated dependencies [89b30e4d]
- Updated dependencies [330a1c92]
- Updated dependencies [4bfdbb6b]
- Updated dependencies [fef7596a]
- Updated dependencies [c6c4ec13]
- Updated dependencies [da5065e5]
- Updated dependencies [d4e9ca1b]
- Updated dependencies [a04ea04e]
- Updated dependencies [5fac7685]
- Updated dependencies [43a46b6b]
- Updated dependencies [2d2a5b90]
- Updated dependencies [fbba4338]
- Updated dependencies [4335b204]
- Updated dependencies [70a150f8]
- Updated dependencies [a00c10cb]
- Updated dependencies [7d5f126a]
- Updated dependencies [01885b12]
- Updated dependencies [99bced0c]
- Updated dependencies [383ee2eb]
- Updated dependencies [3748eaa4]
- Updated dependencies [3a2d744f]
- Updated dependencies [7b7a1986]
- Updated dependencies [7b7a1986]
- Updated dependencies [98dde261]
- Updated dependencies [18421bca]
- Updated dependencies [b2c6c082]
- Updated dependencies [ae247cbe]
- Updated dependencies [ac376fad]
- Updated dependencies [1a59ea2e]
- Updated dependencies [f545199e]
- Updated dependencies [0066796c]
- Updated dependencies [7a3849cc]
- Updated dependencies [09aae0fa]
  - @autometa/config@1.0.0-rc.5
  - @autometa/coordinator@1.0.0-rc.6
  - @autometa/errors@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.6
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/http@2.0.0-rc.7
  - @autometa/messages@0.1.0-rc.0
  - @autometa/openapi@0.1.0-rc.0
  - @autometa/project@1.0.0-rc.0
  - @autometa/runner@1.0.0-rc.7
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/test-builder@1.0.0-rc.5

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
