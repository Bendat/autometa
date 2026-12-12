# @autometa/cli

## 1.0.0-rc.9

### Major Changes

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 8044e6ac5: `autometa verify`, `autometa steps` and the plan now check each bound step's table and doc string against the definition it binds to, on a suite-tree project, before a run: a feature that gives a step a table its definition does not declare is `AM2302`, a doc string it does not declare is `AM2309`, and a table or doc string the definition declares (not `.optional()`) that the feature does not give is `AM2301` or `AM2309`. Each is an error at the feature file's line, with the code and message the step's start gives, and it names the definition's file and line. Breaking: a project that passed `verify` and has such a step now fails the `resolve` stage (exit 4). A run without `verify` is unchanged: the preflight prints the finding and the scenario fails with the same code when the step starts. The steps report (`autometa.steps/v1`) gains `stepData` and `counts.stepData`. `@autometa/project` exports `AM2301`, `AM2302` and `AM2309`, records `table` and `docString` on a model's `ScenarioStep`, and reads `stepDataProblems` from a live table.

  `verify`'s `bind` stage now converts a suite-tree project's arguments with the parameter types of the feature's own node. It found no registry for a tree before, counted every step as unreachable and checked nothing; a transformer that throws is now `AM2110` at the feature line, and one that reads the scenario's world is left for the run. A tree parameter type's transformer is called with the world a match gives it.

- 0454d5ee0: The standalone runtime no longer supports builder projects (D-67). `AUTOMETA_STANDALONE_LEGACY` and the code it chose are gone: every run goes through the project model, and a project with features and no suite tree runs on an empty tree, so each step is reported as undefined. A group the tree gives no node is an empty node (`AM2532`) and no longer fails its feature (`AM2112` is retired). `autometa verify` and `autometa steps` no longer read builder environments, and `@autometa/runner` is no longer a dependency; `@autometa/suite-tree` is, because the runtime builds environments with it. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").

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
- f89d6e706: feat(cli): pass `-e/--environment` through to spawned native runners

  - The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
  - `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
  - Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
  - The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
  - `-c/--config` is not forwarded yet; runners still discover the config themselves.

- f20e35063: Add API coverage of an OpenAPI spec from the exchange ledger. `autometa coverage openapi --messages <run.ndjson...>` reads one or more run streams (shards and runs merge), measures each spec in `openapi.specs` against the calls recorded with its hash, and writes `<spec>.coverage.json` (complete, `version: 1`) and `<spec>.coverage.md` to `--out` (default `reports`). It counts operations (full, partial or not hit) and declared statuses (`4XX` once, covered by any 4xx; `default` is not a target), and reports undocumented calls, ambiguous matches and undeclared statuses. `--threshold operations=80 statuses=50` and `--fail-on undocumented-operation|undeclared-status|ambiguous-match` gate the report: a failed gate exits 8, and the files are still written. Calls recorded against another version of a spec, or by a client with no spec, are listed as not counted instead of mixed in.

  `@autometa/openapi` exports `computeCoverage`, `renderCoverageMarkdown` and the coverage types (pure), and `@autometa/openapi/runner` exports `runCoverageOpenapi`, `readExchanges` and `parseGate`. New error codes `AM4418` (a run stream that cannot be read) and `AM4419` (an option that cannot be used).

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

- 5fac76852: Introspection mode and the preflight, after review. A step file that Autometa's own loader cannot import but the test runner may (a bare module name that only a Vite alias, tsconfig `paths` or Jest `moduleNameMapper` entry maps, a package that refuses to be required such as `vitest`, a `jest` or `vi` global) is now `AM1110`, a warning, instead of an `AM1109` error that stopped `autometa run` with exit 3. The file is reported under "Not checked", and `--strict` does not count it. A relative import that does not exist is still `AM1109`. A timer or handle a project file leaves running during the preflight is reported (`AM1105`) and then cleared or closed, so the CLI can exit. The detectors are switched off when a load ends, so a `child_process` or `fs` function a dependency captured during the load works as the original afterwards. The `@autometa/events` bus is swapped for an empty one during a load, so a listener an events file registers at the top level no longer runs twice. `copyFile` checks only its destination. An unrelated error thrown after a caught blocked call is reported as `AM1109`. A function a dependency captured during one load is checked again by the next load in the same process, instead of staying switched off for good. The preflight never reports or closes the process's own stdin, stdout or stderr, even when a step file's `console.log` is what created a piped stdout. A timer or handle one file leaves running is reported for that file but cleared only after every file has loaded, so a later file that awaits it (a support file's `ready` promise) no longer stalls the preflight. A timer a `node_modules` dependency starts is still reported (AM1105, a warning) but is no longer cleared, because the cached dependency cannot start it again. The loader-limit text in AM1110 shows paths with forward slashes.
- 7b7a19866: `autometa run` writes the plan's recorded bindings into the definitions manifest it writes after its preflight, so every Vitest, Jest and Playwright worker runs the definition the plan bound each step to instead of matching it again. The standalone runtime is handed the preflight's model, bindings included, and runs them too. `--no-preflight`, `--dry-run` and a preflight that left a file half-loaded still write a static manifest with no bindings, and workers match as before.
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

- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/core`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 3327f48d7: Step files load from folders whose path contains `~`, such as a Windows short-name temp folder (`C:\Users\RUNNER~1\...`). The CLI imported them by a `file:` URL that wrote `~` as `%7E`, which Vite's module runner did not decode, so a run inside Vitest failed with AM1109 ("Does the file exist?").
- da9e1d4d7: The module loader that compiles TypeScript config and step files now keeps `@autometa/*` and `@cucumber/*` external, as the standalone module compiler already does. A tsconfig `paths` alias to package sources no longer makes esbuild bundle the ESM-only `@cucumber/gherkin`.
- 0df4fa86b: `--format messages` leaves out definitions that lie outside the project root on Windows too: backslash separators and absolute paths on another drive are recognised, and a definition kept inside the project is written with forward slashes.
- 01885b12a: The standalone runtime now places features and filters steps with the shared rules in `@autometa/project/pure` instead of its own copy. Behaviour is unchanged for valid projects: the same node per feature and the same visible steps in the same order, which a differential test over thirteen fixture projects checks against the old code. Equal-rank step definitions keep registration order, as in the earlier fix; where two definitions of the same rank match one step, the earlier-registered one wins.

  One visible change: a directory-scoped feature (`hoistedFeatures.scope: "directory"`) under a folder that names a group or module the config does not declare, with `hoistedFeatures.strict` on (the default), now stops the run with `AM2108` and exit code 2, printed on one line without a stack trace. It stopped the run before, with a plain error and exit code 1; the message now names the feature relative to the project root.

- 5e7df2e26: fix(cli): give each project its own cache folder under a shared `node_modules`. Sibling packages in a monorepo that resolve the same `node_modules/.cache/autometa` no longer share one cache, so concurrent runs cannot clobber each other's compiled output. The cache is now `node_modules/.cache/autometa/<hash of project root>` in that case; `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` are unchanged.
- 90da97dfd: The standalone runtime checks a definitions manifest (AM1010) and reports step locations in a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` as it does in the default cache folder; it only skips the check when `builder.sourcemap` is not `inline`.
- 9cecf3a62: The standalone runtime (`autometa run --standalone`) now runs `beforeAll` and `afterAll` around the tests of their suite, and only when a test beneath the suite runs, like Vitest, Jest and Playwright. They used to run immediately when the feature was registered, so `feature.started` and `feature.completed` fired back to back before any scenario, and feature-level and rule-level persistent scope hooks ran before the scenarios they belong to. The runtime also waits for the events of a feature where every scenario is skipped before it starts the run, one feature at a time in registration order. If reporting a feature at that point throws, the run continues and a warning with the code `AUTOMETA_COLLECTION_REPORT_FAILED` names the feature and its file.
- 7b863ac9b: Fixes the ES module build of `@autometa/core` failing to load under Playwright's loader with "Named export 'getPath' not found. The requested module '@jest/expect-utils' is a CommonJS module". These packages imported names from CommonJS dependencies (`@jest/expect-utils`, `jest-diff`, `jest-matcher-utils`, `closest-match`, `@babel/code-frame`, `esbuild`, `cli-highlight`, `yaml`), which Node resolves only for the names it can detect statically. They now read the names off the module namespace, which works under every loader and in the CommonJS build. `import { defineSuite } from "@autometa/core"` now works on every runner, Playwright included. `pnpm run verify:entrypoints` fails when a built ES module file imports a named export from a CommonJS-only dependency.
- 1b8169786: fix(cli): `autometa list` fixes from review

  - A tag on an `Examples` block now keeps its outline in `-t` selections (and so in the listing and matrix), as a run does. `@autometa/project` gives `ScenarioInput` an optional `exampleTags`, one list per Examples block, and `resolveProject` uses it.
  - `-m` on a nested module (`-m api/cities/districts`) no longer reports its group as empty or drops its job from a `--by module` matrix.
  - A group's `args` repeat the `-m` the listing was narrowed with, so the job runs only what was counted.
  - An invalid `list` option now has a code, AM1016, and still exits 2.
  - Shard weight counts only the example rows of the Examples blocks a tag expression keeps (`ScenarioInput.exampleRows`, `ScenarioModel.selectedExamples`).
  - Feature paths with glob characters are escaped in the arguments `list` gives to `run`.
  - Under Jest and Playwright, `autometa run` expands each feature argument (glob, relative to the working folder) and passes every file as an anchored, regex-escaped expression for exactly that file, so `case+1.feature` and the glob-escaped `case[[]1[]].feature` match only themselves. An argument that matches no file passes unchanged.
  - `autometa run` starts Jest, Playwright and Vitest with Node from the runner's own JavaScript entry file, with the arguments as an array and no shell, so a regular-expression feature filter is not rewritten by `sh` or `cmd.exe`. Without a resolvable entry it falls back to the `.bin` command (through a shell on Windows only).
  - `autometa list` also escapes `+` in a feature path (`case[+]1.feature`), which the glob expansion reads as a quantifier.

- 974cb1bfa: `autometa run --standalone --format messages` now describes a suite-tree project's definitions. Each `stepDefinition` and `hook` message carries a `sourceReference` with the project-relative file and line (it was empty for steps and absolute for hooks), under the id the executor reports, so `stepDefinitionIds` and `hookId` in the test cases resolve. Each definition is written once instead of once per feature. The hooks the tree's executor registers for itself (scenario cleanups, the feature's store and cleanups) keep one id each across features and are written as named hooks (`Autometa: scenario cleanups`, `Autometa: feature store`, `Autometa: feature cleanups`) with an empty `sourceReference`, so a cleanup that throws shows as a failed hook step. Builder projects are unchanged.
- 31f8873a8: Bundle `$ref`s with `@scalar/json-magic` and check against the maintained `@readme/openapi-schemas`, instead of an in-house loader and vendored schemas. `loadSpec` and `runGenerateOpenapi` now return promises. Findings keep their AM44xx codes, files and lines. An anchor reference into another file is reported as AM4405 with a hint, and a relocated `$defs` reference is percent-encoded in `standaloneSchema`.
- 4c2efd592: fix(openapi): generating no longer overwrites hand-written files, and config mistakes carry codes

  - `autometa generate openapi` stops with `AM4415` when a file it would write (`types.ts`, `index.ts`, `schemas.ts`, `spec.ts`) exists without the `@generated by autometa` line. Nothing is written for any spec in the run; `--check` reports the file too. `writeGenerated` throws the same `SpecError`, and `Drift` has a new `foreign` list.
  - Spec names that differ only by case (or trailing dots) are rejected with `AM4417`, in the config schema, after an environment merges, and in `runGenerateOpenapi`.
  - An environment that adds a spec without `source` fails with `AM4416`, naming the config file, exit code 2.
  - `autometa generate openapi` prints config warnings (`AM1004`, an ignored key) on stderr.

- 7b91bf026: `autometa verify`'s bind stage takes the rows that run from the plan's kept Examples blocks (`rowsThatRun`) instead of working out the tag expression again from the parsed feature. It still reads the parsed feature for a step with more distinct texts than the model keeps, so every kept row of such a step is checked.
- 669adeacb: `autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
- 0a8b76869: `autometa run` registers the secret-looking `process.env` variables with the redactor when the run starts, not only when `--format messages` is on, so errors on the console are masked in every run. `--format messages` no longer registers them itself.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- 52ebafc0b: `reporting.redact` in the config lists the names of environment variables whose values are masked from the start of every run, in the main process and in every worker, as `‹NAME›`. It is for a value whose name does not look like a secret (`CAFE_RELAY_ADDRESS`). The config takes names only: an entry that is not a variable name fails config validation, so a literal value is never committed. A name is read from the run's env layers (the project's `.env`, `.env.<profile>`, `.env.local` and `.env.<profile>.local` files, then the process environment), and a name no layer sets is ignored. The 6-character floor and the AM2530 warning apply as they do to a declared secret. An environment's list is added to the default's, without duplicates. `@autometa/env` exports `registerNamedSecrets(names, env)` and `registerPoolSecrets(names, pool)` for this.
- c5b0b06fe: A feature or process hook that throws no longer leaves the standalone run green. Before this, `autometa run --standalone` printed the error but reported every scenario as passed and exited 0, whichever hook it was.

  - A failed `BeforeFeature`, `BeforeRun` or `BeforeAll` hook fails every scenario that needs it with the hook's error, and none of their own hooks or steps run (`BeforeFeature` affects only its own feature). The scenarios' `After` hooks still run, as they do after a failed `Before` hook. The run exits 1, and the Messages stream shows each scenario as a failed test case carrying the error. The executor (`@autometa/executor`) now keeps a failed feature, rule or outline Before hook on the scope, so every scenario beneath it fails with that error and the hook does not run again; under Vitest and Jest the host already did not run those scenarios, so nothing changes there.
  - A failed `AfterFeature`, `AfterAll` or `AfterRun` hook leaves the scenarios' results as they were but fails the run: exit code 1, a line under the summary naming the hook (kind, name if it has one, `file:line`) and its error, and `success: false` with a `message` on `testRunFinished`. `@autometa/suite-tree` reports a failed `AfterAll` or `AfterRun` as an `error` event of the `hook` phase, which is how the standalone runtime knows which hook it was; `@autometa/events` gains the `beforeRun`, `afterRun`, `beforeAll` and `afterAll` hook kinds for it.

  Nothing breaks for a project whose hooks pass. A project whose feature or process hook was throwing, and was reported green, now fails: that is the fix, and what `BeforeRun` and `BeforeAll` were documented to do. The public API only grows (four `HookKind` values, an optional `hookFailures` list on the standalone run result).

- 76de2ab2d: `autometa run --standalone` files every scenario under its own feature (and its rule or outline), instead of under the first feature's header, and keeps scenarios that share a name in different features apart. Before, `Apples › count` failing and `Pears › count` passing printed one `✓ Scenario: count` with no error text and exit code 1; now the failure and its error show under `Feature: Apples`. A feature, rule or outline with no name prints as `Feature: (unnamed)`, and two of them stay apart.
- d9b5cd372: `autometa run --standalone` reports every scenario that ended pending as skipped, with its reason, instead of passed. That covers a scenario with a `Pending(...)` or `ToDo(...)` step, a step that calls `skip(reason)`, and a scenario whose node `requires` a variable the profile does not set. It prints `○ Scenario: ...` with `Reason: ...` under it and counts it under `Skipped`, not `Passed`. The exit code stays `0` when nothing failed, as Vitest and Playwright already show it. Before, a CI job with a missing secret printed `✓` and `Passed: 2` for both scenarios of a gated group. The `Pending:` count is now only for scenarios declared pending in their scope and for dry runs. A skipped scenario no longer prints its hook output, which is shown for failed scenarios only. The standalone runtime now implements `skipCurrentTest`, the call the executor makes at the end of such a scenario.
- 0066796c6: Equal-rank step definitions now keep registration order when scoped steps are sorted. Previously the tie was broken by comparing the `step-<n>` ids as strings, so `step-10` sorted before `step-9` and the winning definition depended on how many steps had been registered before it. `@autometa/scopes` exports `orderByRankThenRegistration` for this.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/core` and `@autometa/suite-tree`.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/core` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/core` now builds with TypeScript 5.9.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- 96e00ad0a: An environment the config does not define (`-e staging` with no `environments.staging`) is now `AM1005`, the error the registry always named for it, and exits `2` for every command that loads the config. The message lists the defined environments and suggests the closest one for a typo: `AM1005 Unknown environment "stagin". Did you mean "staging"? Defined environments: default, staging.` `run` and `list` used to print a stack trace for it (`run` exited `1`), and `steps` and `verify` reported it as a load error (`AM1109`, exit `3`).
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [9cc83f46c]
- Updated dependencies [3142b5a80]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [805ddf77d]
- Updated dependencies [8b7d92250]
- Updated dependencies [72786509d]
- Updated dependencies [625c7537d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [8782b3eba]
- Updated dependencies [af8918108]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [f89d6e706]
- Updated dependencies [3fa9189a2]
- Updated dependencies [6c0c368a1]
- Updated dependencies [92575f131]
- Updated dependencies [53fa9cae8]
- Updated dependencies [5b1e84a01]
- Updated dependencies [db39610bf]
- Updated dependencies [98d48189e]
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
- Updated dependencies [936a7b32b]
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [834e85810]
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
- Updated dependencies [8c3da4753]
- Updated dependencies [7b6311518]
- Updated dependencies [1f406f786]
- Updated dependencies [5b804345e]
- Updated dependencies [99d2eaabc]
- Updated dependencies [115dbd20a]
- Updated dependencies [28c6f7ae8]
- Updated dependencies [a7c662117]
- Updated dependencies [98dde2613]
- Updated dependencies [366cd9f79]
- Updated dependencies [15f6f1e5c]
- Updated dependencies [d6408eab9]
- Updated dependencies [fdcdb4c57]
- Updated dependencies [b124a885e]
- Updated dependencies [8a036353b]
- Updated dependencies [05e97b012]
- Updated dependencies [5c55049a3]
- Updated dependencies [1b8169786]
- Updated dependencies [cb678d447]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [974cb1bfa]
- Updated dependencies [281bef1cd]
- Updated dependencies [f8d81a086]
- Updated dependencies [e7479cd7a]
- Updated dependencies [317559142]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [a717edd15]
- Updated dependencies [6956ac7e2]
- Updated dependencies [f20e35063]
- Updated dependencies [4402c7a3b]
- Updated dependencies [bcf76a3f1]
- Updated dependencies [31f8873a8]
- Updated dependencies [7fe229953]
- Updated dependencies [4c2efd592]
- Updated dependencies [1688317d4]
- Updated dependencies [0c7157b45]
- Updated dependencies [0d23fe30e]
- Updated dependencies [465813ecc]
- Updated dependencies [4824843dd]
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
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [9b68b80e0]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [52ebafc0b]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [72c70b867]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [7a3849cc2]
- Updated dependencies [b4c11870f]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
- Updated dependencies [ae7acb21a]
- Updated dependencies [8344526ba]
- Updated dependencies [933181947]
- Updated dependencies [46ffc2386]
- Updated dependencies [8b7d92250]
- Updated dependencies [01d1c0d5d]
- Updated dependencies [2e3f517a5]
- Updated dependencies [f4d60ecee]
- Updated dependencies [d7cdcd93c]
- Updated dependencies [bf773cb59]
- Updated dependencies [aac3390bd]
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
- Updated dependencies [09aae0fa0]
- Updated dependencies [96e00ad0a]
- Updated dependencies [62a17415d]
- Updated dependencies [e7ac67526]
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/env@0.1.0-rc.0
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/http@2.0.0-rc.7
  - @autometa/config@1.0.0-rc.5
  - @autometa/coordinator@1.0.0-rc.6
  - @autometa/errors@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.6
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/messages@1.0.0-rc.0
  - @autometa/openapi@0.1.0-rc.0
  - @autometa/project@1.0.0-rc.0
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
