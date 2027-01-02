# @autometa/suite-tree

## 1.1.0

### Minor Changes

- 4c055bf79: Assertion ergonomics:

  - A facet's `ensure` is typed with the domain matchers its context names:
    `FacetContext<Need, { toBeOnTheMenu: typeof toBeOnTheMenu }>`.
  - A facet's context hands it the world's built-ins (`log`, `attach`, `skip`, `unique`, `run`,
    `cleanup`, `scenario`, `feature`, `is`), so its need says only what the suite adds.
  - `scenario.startedAt` says when the scenario began.
  - A facet that uses `attach`, `skip`, `scenario`, `feature` or `unique` where the world has none
    fails with `AM2510`, naming the member and the scope.
  - A node matcher's failure names its subject in its first line, `ensure(cups).toBeEven()`, when the
    chain or the matcher names one.
  - A passing assertion record compares what the matcher read: `toHaveLength` keeps the length and
    `toHaveProperty` the property, not the whole received value.
  - A node's domain matchers are typed on the chains `each`, `toSatisfyAll` and `toSatisfyAny` give
    their callbacks, and after `as`, `map`, `pluck` and `prop`.

  `ScenarioInfo` gains `startedAt`, and `FacetContext` gains `is`, `log`, `attach`, `skip`, `unique`,
  `run`, `cleanup`, `scenario` and `feature`. Code that builds either object itself, such as a test
  double, has to add them.

- 457697bf1: An asynchronous custom matcher can be awaited. `await ensure(order).toBeStored()` waits for the verdict and fails
  at that line; before, it returned at once and the failure was reported when the step ended. One that is not awaited
  is still waited for by the step, as before, and an awaited failure is reported once.

  Nothing that compiled stops compiling: the chain is still chained on as before. Every link after an asynchronous
  matcher can also be awaited, and `await ensure(order).toBeStored().toBe(order)` waits for `toBeStored`. A chain of
  synchronous matchers is unchanged, and is not thenable.

  A matcher's definition also exposes `check` in its type, so one matcher can compose another.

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

### Patch Changes

- 51892816c: Two runs of one scenario open at once in one process each conclude with their own result: a run that ends pending
  while another run of the same scenario passes is reported pending, not passed. An error raised as a worker's scopes
  end says which fixture or hook failed, with its message unchanged. The suite tree's shared state moves to version 2,
  so a process that loads two copies of `@autometa/suite-tree` from different releases is refused with AM1021 rather
  than failing a fixture's cleanup.
- 7a6bde9db: A tear-down that `autometa perf` watches is followed as it runs, so a load whose tear-down is still running when its
  grace runs out can name the fixture or hook it was in.
- Updated dependencies [4c055bf79]
- Updated dependencies [457697bf1]
- Updated dependencies [a927bf181]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
  - @autometa/assertions@1.1.0
  - @autometa/executor@1.0.2
  - @autometa/scopes@1.1.0
  - @autometa/runner@1.0.2

## 1.0.1

### Patch Changes

- 6b275fbba: A parameter type's RegExp keeps its `u` flag: `/\p{Lu}[\p{L} ]*/u` now matches accented names. An expression that names
  such a type is compiled with `u`. `i`, `m`, `g` and `y` were already refused by Cucumber, and the error now names the
  type. `s` and `v` are still ignored, now with the warning AM2541; 2.0 will refuse them.
  A pattern that an expression cannot use is the diagnostic AM2542, which says which step was being matched.
- Updated dependencies [aeae55d5c]
- Updated dependencies [6b275fbba]
  - @autometa/assertions@1.0.1
  - @autometa/cucumber-expressions@1.0.1
  - @autometa/executor@1.0.1
  - @autometa/runner@1.0.1

## 1.0.0

### Major Changes

- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- 8782b3eba: `defineFacet`, `ensure.not.<facet>` and `ctx.world`: a facet is declared with `defineFacet((ctx) => ({ ...methods }))`, the only way to declare one, and `@autometa/autometa` exports `defineFacet` and the `FacetContext` type.

  - `ensure.<facet>` is the factory's result with `isNot: false` and `ensure.not.<facet>` its result with `isNot: true`. The context's `ensure` is this world's own (it follows the node's mode, so a soft node collects), and under `not` it is already negated (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own. `ensure.always` is never negated, for a precondition. The factory runs lazily, once for each world and polarity. `Ensure<M, Fa>` gains `not`.
  - `ctx.world` is the world `ensure` belongs to: the running step's or hook's. The facet types it by annotating the context with what it needs, `defineFacet(({ world }: FacetContext<{ app: { client: Client } }>) => ...)`, without naming the suite's own world (which would be a circular initializer for a facet declared on the root). The node that declares the facet is checked against the need, as a step pack's `need<T>()` is: where it does not provide it, using `ensure.<facet>` is a compile error that names the facet and what is missing. With no annotation `world` is `{}`.
  - `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` cannot be facet names (compile error, and AM2502).

  **Breaking:** a plain object in `assertions.facets` is refused with AM2502 and a message that says to wrap it in `defineFacet`. A facet's `...Not` method is replaced by `ensure.not.<facet>`, and a facet that read the running world through `node.current()` reads `ctx.world` instead. The refusal is marked `major` for `@autometa/suite-tree` as the repository does for a deliberate break of that package (its version is `0.0.0` and it is internal); `@autometa/autometa` gains exports and is `minor`.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/autometa`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- a717edd15: fix(suite-tree): the world's `ensure` and `is` are the `@autometa/assertions` engine, extended with the node's matchers and the node's assertion mode. The executor's second assertion engine (its own `toBe`/`toEqual` chain, equality, error class and failure text) is deleted, so there is one `ensure`.

  **What a step gains.** `ensure(x)` on the world is the full chain: `.not`, every built-in matcher (`toBeGreaterThan`, `toHaveLength`, `toStartWith`, `toMatchTable`, ...), `resolves` and `rejects`, with diffs. `ensure.soft(x)`, `ensure.all(() => ...)` and `ensure.eventually(...)` are there too. `is` carries the package's matcher values (`is.objectContaining`, `is.any`, `is.closeTo`, ...) beside the node's own. A matcher the node declared with `defineMatcher` is a method of every chain, `.not` included, and a value on `is`; `ensure.soft(x).toBeOnTheMenu()` and `ensure.all` collect it like a built-in. The types follow: `WorldOf<typeof node>['ensure']` shows the node's matchers, and an unknown matcher is a compile error. A node's `assertions: { mode: "soft" }` makes the world's `ensure` soft.

  **Behaviour changes, so this is a major bump of the package** (it is internal and reached through `@autometa/autometa`, but the failure shapes are visible in reports):

  - **Failure class and text.** A failed assertion on the world is an `EnsureError` of `@autometa/assertions` (name `EnsureError`, with `matcher`, `actual`, `expected`), not a private `AssertionError`, so `error instanceof EnsureError` works for the world's `ensure` and the imported one alike. The message is the assertions package's, with the matcher call, `Expected:`, `Received:` and a diff, instead of `expected 2 to be 3`. A node matcher's failure reads `expect(received).toBeEven()`, `Expected value to pass toBeEven()`, `Received: 3`, `Matcher: toBeEven`.
  - **Soft nodes.** A soft node's step or hook now fails with the package's `EnsureAggregateError` (`2 assertions failed`, each failure numbered, with its diff) instead of a plain error listing `expected ...` lines, and a failure of the step's own (a thrown error) is listed beside the collected ones as `ensure.all` does, where before it replaced them. Only the node's own `ensure` is soft: the imported `ensure` stays hard in a soft node.
  - **Key presence in `toEqual`.** `toEqual` follows the assertions package (Jest's rule): a property that is `undefined` equals a missing one, and a hole in a sparse array equals `undefined`. The old world `toEqual` compared key counts, so `{ a: 1 }` did not equal `{ a: 1, b: undefined }`. Use `toStrictEqual` for the strict comparison.
  - **`is.<matcher>` in a diff** prints as `is.toBeEven()`.
  - **Declarations.** A matcher cannot be named like a member of every chain (`not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then`) and a facet cannot be named like a member of `ensure` (`soft`, `all`, `eventually`, `not`): `AM2502` at declaration. A matcher that takes the name of a built-in matcher shadows it on that node.
  - `@autometa/assertions` moves from a dev dependency to a dependency of `@autometa/suite-tree`.

- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

- a9d0fde20: A key that a step's, hook's or fixture's options do not have, or that a `defineParameterType` or `defineMatcher` definition does not take, is refused with AM2502 where it is written, with the nearest known key and the list of the ones the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit. A hook's `tags` must be a string and its `order` a finite number. In TypeScript, a hook's options are checked key by key as a step's are, so an extra key in a variable or a spread is a compile error too (`CheckHookOptions`). The unknown-slot, unknown-key and unknown-option errors that existed now suggest the nearest name. **Breaking:** a project that passed a key the call does not take stops at load with exit code 3; remove the key or fix its spelling.
- 7947b8a49: A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, a `Proxy`, bytes that are not extensible, and bytes that do not own their whole buffer. Every `Date` in the value is frozen. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

  **Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

  `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

  `@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.

- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

- 8344526ba: `current()` is refused while a fixture's factory runs (AM2502), in the factory or in a helper it calls. It returned the world of whichever step read the fixture first, so a worker-scoped fixture could keep a scenario's fixture, register its cleanup on that scenario and take that step's `signal`, and a fixture could read past its own layer. **Breaking:** a factory that called `current()`, or a helper that does, now throws: use the world the factory is handed and pass it on (`db: (world) => openDb(world)`). A state handle (`cafe.state.order.get()`, a pack's handle) called in the factory of a worker, run or feature fixture is AM2510, as the factory's own `state` is; it read the running scenario's state. A method of a fixture's value that a step calls later is not affected.
- 933181947: A node's `current()` answers a step or hook of that node or of a node below it, while that step runs. **Breaking:** called while a step of another node runs (a sibling's, or an inherited step of the root in the node's own feature), it throws AM2502; it returned that step's world under the node's type, where the node's own fixtures read `undefined`. Call the `current()` of the node that declares the step, or the root's. Called after its step ended (a promise nobody awaited, a timer, a listener on something a fixture opened), it throws AM2502; it returned the ended step's world, which for a listener on a worker-scoped fixture was another scenario's. A cleanup a step registered is not affected.
- 78db7cef9: **Breaking:** the suite tree's and env's errors take the one message form, `AM2507: text`, and extend `DiagnosticError`.

  `SuiteTreeError` and `EnvError` were printed `AM2507  text`, with two spaces. They are now `AM2507: text`, one colon and one space, the same form every diagnostic has. A test or a log that matched the two spaces (`toContain("AM2502  …")`, `toThrow(/AM2521  …/)`) matches the colon form instead. `EnvError.detail` is the base class's `detail`, the text without the code, and both classes carry `code`, `name` and `exitCode` as before: `exitCode` is 3 for AM2533 and absent on the others. `isDiagnosticError` recognises both by shape.

- 31af565a4: A second `defineSuite()` from another file now throws AM2533 (a load error, exit code 3), naming both call sites. Before, the second call silently replaced the first, so a project with roots in two files loaded and ran with the first root's steps and hooks missing. It now fails to load.

  Breaking: a project has one root. Keep one `defineSuite()` per project, in the file the config's `roots.steps` lists first. Declare the rest of the tree from it with `root.group(...)` and `group.module(...)`, or share steps through a step pack (`defineStepPack`, attached with `use`). The same file evaluated again (a re-import, a watch reload) still replaces its root, and a host that loads a project again resets the registry first, as before.

- 62eb419f0: The world has `ready(name)`: the awaited read of a fixture, for code the step's own text does not show (a helper that calls `current()`, a page object, a handler behind a wrapper). It creates the fixture if nothing has, waits for an asynchronous factory and resolves with the value `app.name` reads. **Breaking:** `ready` is a built-in name of the world, so a fixture called `ready` is AM2511 and a compile error: rename it. AM2517's message names `ready`. What a step waits for is now stated as a rule (the fixtures its own text reads as a property or a destructured key); a fixture built because its name appeared in a string or a comment was never promised and is not.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- 424bd108a: **Breaking change (D-98).** A step takes no `tags`. `StepOptions` is `{ timeout }`, so `Given("...", { tags }, ...)` is a type error, and registering a step with a `tags` option from JavaScript throws `AM2502` with the message "Steps don't take tags. Put the step on the group or module it belongs to, or use a hook with `tags`." Before, a step's `tags` was recorded and never applied. Move a step onto the group or module whose features use it, or write a hook with `tags`. Hook `tags` are unchanged.
- b124a885e: A step declares the table and the doc string it reads, and `table` and `docString` on its world are typed by the declaration.

  `StepOptions` is now `{ timeout?, table?, docString?, transpose? }` (a step pack's steps take the same options). `table` takes `tableOf(...)`, a spec or a registered `defineTableType(...)` value; `docString` takes `docStringOf()`, `docStringOf.json(Schema)` or a registered `defineDocStringType(...)` value; each can be `.optional()`. `node.tableOf` and `node.docStringOf` are typed with the node's parameter types, so a column can name `"menuRegion"`. `tableTypes` and `docStringTypes` on a node are now read and inherited: a step names a registered type, and one the node and its ancestors do not list is a compile error (and `AM2502` where it is not type-checked).

  This is breaking:

  - **Undeclared means none.** A step that declares no table has no table. Its handler's `table` and `docString` are message types (`'This step declares no table: add { table: tableOf(...) } to its options'`), so `table.hashes()` is a compile error that says what to add. A feature that gives a table to such a step fails it when it starts with `AM2302`, and a doc string with `AM2309`, before its handler runs. A declared table or doc string the feature does not give is `AM2301` or `AM2309`, unless it is `.optional()`.
  - **`docString` is an object.** `content` is the text, `contentType` is what follows the opening quotes (or `undefined`), and `value` is there when the declaration converts it. It was a string.
  - **`table` is typed by the step's declaration.** `tableOf()` with no columns is a table of strings, as before; `tableOf({ shots: "int" })` converts the cells. A table the step may not get is `tableOf().optional()`.

  To port a step, add the option the message names: `{ table: tableOf() }`, or `{ docString: docStringOf() }` and `docString.content`. The node's `World` type has no `table` or `docString` (a step's handler gets them added), so a helper typed `World` takes the world of any step, whatever it declares. `tableOf` and `docStringOf` are also exported for a step pack written before it is attached to a node. The plan-time check of the same rules comes later; `undeclaredStepData` in the package is the pure check it will call.

- 2397a8d26: A world has the members its type has. `scenario`, `attach` and `skip` are on a scenario's worlds only, and no fixture's world has `step`, `table` or `docString`. A worker-scoped fixture's world had `scenario` and `step` of whichever step read it first, and its `skip` acted on that step's scenario. **Breaking** only for code that is not type-checked: a hook or fixture of feature scope or wider that read one of them, or a scenario fixture that read `step`, `table` or `docString`, now reads `undefined`. The types are unchanged.
- e7ac67526: The suite tree's world says where it is and how things went. Every world of feature scope or narrower (steps, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, and the factory of a feature- or scenario-scoped fixture) has `feature: { name, tags, uri }`, read-only, with `uri` relative to the project root and `/` between folders. `scenario.example` is `{ index, values }` for a row of a scenario outline (`index` counts from 0 in its `Examples` table, `values` are the cells by header as written) and is absent otherwise. `step` is `{ text, keyword, line }`: the word as written in the feature file, trimmed (`"And"`, `"*"`, or the language's own), and the 1-based line (for an outline row, the step's line in the outline); step packs have them too. `AfterStep` is told `step.status` (`'passed' | 'failed' | 'skipped' | 'pending'`; a step that called `skip` is `'pending'`) and `step.error`, the value the step threw as it was thrown, and `After` is told `scenario.status` and `scenario.error`: the outcome of the `Before` hooks and the steps, fixed before the first `After` hook runs. `status` and `error` exist only there, in the types and at run time: the union will grow, so compare with `'passed'` and do not list the others. `error` is not redacted in process, even when the step threw a secret: the tree masks a copy of the error for the report, and `log`, `attach` and an error a hook throws still go through the redactor. `AfterStep` already ran after a failed step; a test now covers it. `feature` is a built-in name of the world, so a fixture called `feature` is `AM2511`, as `scenario` and `step` are.

  `@autometa/executor` adds the same facts to the context of a hook: `metadata.step` gains `line` and, in an after-step hook, `error`; `metadata.scenario` gains `example` and, in an after-scenario hook, `status` and `error` (the thrown value, not the report's wrapper). `@autometa/executor` also exports `reportThrown(thrown, reported)` for a host that masks what a step or a hook throws: it tells the executor the value as thrown, so the hooks that run afterwards are given it, while the error that leaves the step stays the masked one. `@autometa/env`'s `redactError(error, { copy: true })` masks copies of the errors in the value and leaves the ones it was given as they were (without it an error is masked in place, as before). `@autometa/project` passes the feature's name, tags and uri to the tree's executor when it builds a feature's environment, and `feature` is required on the request: the world reads the feature from nowhere else.

  **Breaking:** `feature` is now required on `EnvironmentRequest` (`@autometa/suite-tree`) and `TreeEnvironmentRequest` (`@autometa/project`). Code that builds a tree environment request itself must pass `feature: { name, tags, uri }`.

### Minor Changes

- 0d5190b80: `ensure(value).as("the repair job")` names a check's subject (the `label` option, on the chain), and
  `defineMatcher({ subject: "the repair job", check })` gives a domain matcher a default name, so a record
  no longer says "value has outcome 'applied'". `extendEnsure` takes `subjects` for the same.
- 2400eb6a4: The world's `attach` takes an optional third argument, `attach(name, data, { mediaType?, fileName? })`. `mediaType` sets the media type the attachment is stored as, and `fileName` is the name a reporter saves it under.

  Without `mediaType`, a text or bytes attachment whose name ends in a known extension takes that extension's media type: `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.json`, `.html`, `.xml`, `.csv`, `.txt`/`.log` and `.zip`. So `attach("failure-12.png", screenshot)` is `image/png` where it was `application/octet-stream`; this is a fix. Objects are still JSON whatever the name says. `AttachOptions` is exported from `@autometa/autometa` as well.

- 9088798f6: Fixtures can be classes with declared dependencies. `provide(Class)` declares a class as a fixture, with its dependencies as `static deps = [Till, http] as const`: the compiler checks the list against the constructor's parameters, and the class is built when something reads it, after its dependencies are built and awaited. `init()` is awaited before the instance is readable, and `dispose()` or `[Symbol.asyncDispose]()` runs when the scope ends. A class may have a `static create(...deps)`, called instead of `new` and awaited, so an instance that needs an async step is built whole. `provide.factory(fn, { deps })` is the same for a function, `named(node, "http")` and `token<T>("name")` name a fixture or a world member as a dependency, `Provided<typeof token>` is the type a token stands for, and `@injectable({ deps, scope })` and `@inject(dep) accessor` are optional standard decorators. Scopes, laziness and teardown order are the fixture engine's own, and the closure forms (`fixture`, `override`, plain factories) are unchanged.

  `@autometa/project` reads the suite tree's registry at version 2, which the suite tree now keeps (a node that `provide` declares carries the fixtures its deps resolved to). A suite tree and a project from releases that were not published together are reported as AM1021.

- fad9ab442: `tableOf`'s `extraColumns` option takes a cell type as well as `"error"` and `"ignore"`: every column the spec does not name is read with it. A table whose columns are not known in advance, such as a `| field | value |` table of any fields, reads as typed values with the markers applied: `tableOf({}, { extraColumns: "json" })` gives rows of `Record<string, unknown>` (`#null` is `null`, and `#notpresent` leaves the key out), and with `{ transpose: true }` a vertical table is one record. The type is a built-in name, a runner's parameter-type name, a parameter type or a Standard Schema, as for a named column; a named column keeps its own type, and the row is `RowOf<S> & Record<string, T>`. An unnamed column's key is its header as written. A misspelt type name is a compile error. The plan's header check (`autometa verify`) reports no `AM2304` for an unnamed column of such a step, and still reports a missing declared column (`AM2303`) and a repeated key (`AM2312`). `@autometa/suite-tree` and `@autometa/runner` pass the new option through their `tableOf`. `defineTableType({ extraColumns })` takes exactly what `tableOf` takes: its `entry` converter is given the open row, `{ id: number } & Record<string, unknown>` for `columns: { id: "int" }` and `extraColumns: "json"`. `TableSpecInternals.extraColumns` is now `"error" | "ignore" | { type }`.
- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 84b0c3801: feat(suite-tree): a matcher's `check` may say why it failed (D-93). `defineMatcher`'s `check` returns `{ pass, message? }`, synchronously or as a promise. `message` is text, or a function of whether the check was negated (`ensure(x).not.<matcher>()`), and it replaces the generic `Expected value to pass <matcher>(...)` line of the failure; the received value and the matcher's name stay. Inside `toEqual` and `toMatchObject`, a failed `is.<matcher>()` keeps the diff and shows the message beside the matcher in it. Additive: a `check` that returns `{ pass }` fails as before. A `message` that is neither text nor a function is `AM2502`. The new `MatcherVerdict` type names what `check` returns.
- 5faaab289: A matcher's verdict may carry `actual` and `expected`. When a check returns them, a failure prints `Received:` and `Expected:` from those, instead of the whole subject, so a matcher on a large or sensitive subject (an HTTP response with its request's headers) never prints it. A check that returns neither fails as before. `defineMatcher` takes a third type parameter, `Narrowing` (default `never`, so existing matchers are unchanged), for a matcher that proves something about its subject: on a hard, positive chain the subject is narrowed after it passes, under `.not` and on a soft chain it is not, and the node's own matchers stay on the narrowed chain. `Narrowing` and `MatcherVerdict` are exported from `@autometa/autometa`. A matcher that names a `Narrowing` must have a synchronous `check`.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 7e0398b88: fix(suite-tree): a node's matchers work under every view of the world's `ensure`. They are handed to the assertions package with `extendEnsure`, so `each`, `map`, `pluck`, `prop`, `resolves`, `ensure.eventually` and `ensure.soft.eventually` run them as built-ins, and a node matcher that shadows a built-in (a case-insensitive `toEqual`, say) is the one `await ensure(promise).resolves.toEqual(...)` runs. (`rejects` has only `toThrow`, as before.)

  An `ensure.all` block inside a soft node is the innermost scope: it throws its own aggregate, which the step may catch, where before its checks went to the step's scope and the block returned. An asynchronous node matcher belongs to the block it started in: an async block waits for its verdict and lists a late failure with the others, so a failure no longer disappears when the block also fails synchronously. A block with a synchronous callback that started an asynchronous matcher returns a promise to await (a step that does not await it fails with `AM5001`).

- 51eddd9f1: A package fixture can bring assertions. `packageFixture(factory, { scope?, assertions: { from, matchers?, facets? } })` puts the matchers (`defineMatcher` values) and facets (`defineFacet` values) of a package on the chain of the node that declares the fixture, and of every node below it, as if each had declared them: `ensure(x).toBeOpen()`, `is.toBeOpen()` and `ensure.takings.today(...)` work with nothing to register in the project. `from` is the package's name and is required. The same fixture brought twice, by the same package or declared with the same value by the node, is one matcher; a different value under the name, or a second package bringing it, is `AM2502`, naming the fixtures. `fixture(...)` and `override(...)` take no `assertions` (a type error, and `AM2502` where types are not checked), and an `override` of a package fixture keeps what the fixture brought. The new type `BringingFixtureDef` is what such a fixture returns. A node's `own.matchers` and `own.facets` hold what it brought as well as what it declared, and `NodeDecl.own.brought` (and `NodeMeta.own.brought`, read by `@autometa/project`'s collector as `TreeNodeMeta.own.brought`) says which fixture brought which names, from which package. A brought facet's need of the node's world (`FacetContext<{ app: { clock: Clock } }>`) is checked where the fixture is declared, as a declared facet's is: a node without it gets a compile error naming the facet. `http` stays a facet name a node cannot declare, and a package fixture may bring it. No package brings anything yet.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- 1b12183df: Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

  In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

  `FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.

- 72c70b867: Export `StepHandlerWorld<W, O>`: the world a step's handler receives for the options `O` it declares, with `table` and `docString` typed by those options. A RegExp step's handler, whose overloads do not type its world, annotates it with this type instead of a hand-written `World & { readonly docString: ... }`, and the annotation then matches the table and doc string the step gets. `@autometa/autometa` re-exports it with the other suite-tree types. Additive: nothing changes at runtime.
- f6a6af76b: Add `world.step.type`: `"context"`, `"action"`, `"outcome"` or `"unknown"`, typed as `StepType`. `step.keyword` is the word
  as written, so it could not say whether an `And` was setup. `And` and `But`, and a language's own words for them, take the
  type of the step before them, counted over the Feature Background, the Rule Background and the scenario's steps; `*` is
  `"unknown"`. It is on the world of a step, `BeforeStep` and `AfterStep`, and on the step metadata the executor gives hooks.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
- 8b7d92250: Env and `requires` in the suite tree (slice 4). A node declares `env` (a schema, or a function of the parent's handle) and `requires` (a requirement set named in the config, or a list of keys of its env); `world.env` is typed per node, fixtures and hooks see it too, and a secret is not enumerable and is masked in errors, `log` and `attach`. A scenario that does not meet its node's `requires`, or an ancestor's, is skipped with the reason, or failed with AM2525 under `env.onMissing: "fail"`; the process hooks (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`) of a node whose `requires` are not met do not run, and errors in teardown and cleanup are masked too. `defineEnv` and `e` are exported from `@autometa/autometa`. New codes AM2522, AM2523 and AM2525; AM2501 now covers step packs only.
- 01d1c0d5d: Run a project written as a suite tree. `@autometa/suite-tree` installs an executor that builds, for each feature, a runner environment from the steps and hooks the feature's node can see, so the standalone runtime, Vitest, Jest, Playwright and the Messages stream run a tree with no adapter of their own. A step receives its parameters and then a world with `ensure` (`toBe`, `toEqual` and the node's matchers and facets, hard or soft), `is`, `log`, `attach`, `skip`, `signal`, `cleanup` (after the After hooks, last added first), `scenario`, `step`, `table` and `docString`; `node.current()` returns the world of the running step. `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature` and `AfterFeature` run; `BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` stop the feature with the new error `AM2505` until the scoped world arrives. `@autometa/project` binds a feature on a tree against its node's steps and stops with the new error `AM2506` when the process has no executor for the tree. Under global step scoping a node's own step is now offered before one it inherits.
- f4d60ecee: Fixtures for the suite tree, declaration and resolution (slice 3). A node declares `fixtures({ fixture, override, layers }) { return {...} }`; a plain factory is scenario-scoped, `fixture(factory, { scope })` names `run`, `worker`, `feature` or `scenario`, `override(factory)` keeps the inherited scope and may widen it with `{ scope }` (narrowing is a compile error), and `layers({...}, {...})` (up to four) lets a fixture read the ones in the layers above it. A fixture reads only fixtures of its own scope or a wider one: a type error where the types can see it, and AM2513 when it is read. Creation is lazy, one instance per scope, with teardown in reverse order through `cleanup.add` on the factory's world. `fixture`, `override` and `packageFixture` are exported from `@autometa/autometa`. New error codes AM2511 to AM2518. Steps, hooks and factories receive the fixtures: `app` holds a node's own, and package fixtures sit at the top of the world. A scenario's fixtures end after its After hooks, a feature's after its AfterFeature hooks, and the worker's and run's when the host ends. BeforeRun, AfterRun, BeforeAll and AfterAll now run, once per process, with a world that holds only the worker's and the run's fixtures (no `state`). AM2505 is retired: nothing emits it any more.
- 84d25521a: A module can declare submodules: `module.module(name, decl?)` returns a submodule node, at any depth the config's `submodules` declares. Its path is `<group>/<module>/<name>`, so `root.group("shop").module("billing").module("refunds")` is `shop/billing/refunds`. It takes the steps, fixtures and hooks of every node above it, the same as a module under its group. An undeclared submodule is still AM2504. The type of a module node now has `module`; a step's world does not.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- 9e97ffafa: State in the suite tree (slice 2). A node declares `state: { createJob: response<CreateJobResponse>("Create Refund"), terminalJob: slot<RefundJob>() }`, and a step or hook reads and writes the slots with property syntax on `world.state` (`state.createJob = ...`, `state.createJob`), typed by the slot. `state.has(name)` asks whether a slot was set. The node exports `state` as handles with `.get()`, `.set(value)` and `.has()`, so a helper that was not handed the world can use the running scenario's slots. Every scenario starts with empty slots on every host, and the world of `BeforeFeature` and `AfterFeature` has no `state`. A node sees its own slots and its ancestors'; a descendant may declare an inherited slot again as the same slot. New errors: `AM2507` (a slot read before anything set it; the message names the slot, a response's phrase, the node and the steps that assign it), `AM2508` (a slot named `has`), `AM2509` (an inherited slot redeclared as another kind of slot, or a response with another phrase) and `AM2510` (state used outside a scenario, or through the handle of a node that does not see the slot). `slot` and `response` no longer stop with `AM2501`, and `@autometa/autometa` re-exports them. A `response(...)` slot is a slot that carries its phrase; matching `{response}` in step text and naming ledger entries need later work. `@autometa/project`'s conformance project `behaviour/tree-world` gains two scenarios for state.
- 8044e6ac5: Add `stepDataProblems`, the check of a bound step's table and doc string without running it: what `undeclaredStepData` finds (`AM2302`, `AM2309`) and a declaration that is not `.optional()` while the feature gives nothing (`AM2301`, `AM2309`), with the message the step's start gives. The registry installs it, so `@autometa/project`'s plan reads it for `autometa verify` without importing this package. The step-start check is unchanged.
- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

- de7f60efe: `unique` is on every world from worker scope down, not only a scenario's: `BeforeAll`, `BeforeFeature`, `BeforeRule` and their `After` hooks, and worker- and feature-scoped fixtures, so a fixture that seeds data once per feature can mint collision-free ids.

  - A name is stable for the lifetime of the world it was asked on: `unique.int("order")` on a feature's world is one value all feature long, on a worker's all worker long.
  - Each scope has its own names; a scenario's `unique.id("order")` is not its feature's.
  - Values are unique across the run, scopes and workers. A run-scoped fixture and `BeforeRun` have no `unique`.

- a70fb8723: `autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.
- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

### Patch Changes

- d0dda18f2: A failed assertion's message says each thing once. The matcher call and its verdict are on two lines, then one blank line, then `Expected:` and `Received:` on consecutive lines. A diff is added for an object or an array, and for a value that prints on several lines, but not for two single-line scalars, so `ensure(201).toBe(200)` no longer repeats the values in a diff. The `Matcher:` line is added only when the first line does not already name the matcher, so it no longer repeats `toBe` or the `ensure.eventually` name. `EnsureError`'s `matcher`, `expected` and `actual` are unchanged. The layout changed, so a test that matches a whole failure message must be updated; a test that matches its parts is not affected.
- c97b071b9: `attach(name, bytes)` on the world now masks a `.secret()` value in the bytes, and in the attachment's name. Before, bytes went to the Messages stream as base64 with the secret in them. The bytes stay bytes: they are searched for the secret as the text it is written in (as written, URL-encoded, base64) and the match is replaced with the mask's bytes, whether or not the bytes are valid UTF-8. A byte order mark and every byte outside a match are kept. A secret stored in another encoding (UTF-16, compressed or encrypted data) is not found. `@autometa/env` exports `redactBytes` for this.
- 3f1edff89: `@autometa/events` is now a declared dependency of the cli and the suite tree, which load it at run time. Before,
  it was found only through another package's install, which a strict installer does not provide.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 635f00897: The run's decision about a node's env (run it, skip it with a reason, or fail it with AM2524 or AM2525) is now one pure function, `envOutcome`, which the executor asks at a feature's first scenario. It is exported from `@autometa/suite-tree/internal` (not public API) so that `autometa env check` can report what a run would do by the same code. No message, code or exit code changes.
- 834e85810: A fixture factory's `state` now includes the slots its own node declares, not only the ones it inherits. `defineSuite({ state: { n: slot<number>() }, fixtures: ({ layers }) => layers({ twice: ({ state }) => state.n * 2 }) })` type-checks without a cast; it already held the slot at run time.
- fc546dd78: **Breaking:** a key that a mapping does not take is refused when the mapping loads, and tier 1's pack exposes only its response.

  A key that `defineHttpSteps` or `httpSteps.with(...)` did not take was ignored: `suceeds: 201` ran the action with the default status and passed. It is now refused with `AM4501`, which names the nearest key and the keys the object takes, in a mapping's config, an action, a check, a table, `pack.with(...)` and `httpSteps.with(...)`. An action with `call` also refuses the request keys (`path`, `query`, `headers`, `withoutHeaders`, `body`, `returns`), since a call makes no request; a `steps` key is refused, as the mapping has no composite step.

  `httpSteps.state` exposes `response` only. The types `RequestDraft` and `SavedResponseRecord` are no longer exported from `@autometa/http/steps`, and `httpSteps.state.draft` and `httpSteps.state.saved` are gone from the types.

  The one-line fix: remove the ignored key, or correct its spelling to the one the message suggests (`suceeds` to `succeeds`). A hand-written step that read `httpSteps.state.saved` reads the saved response by its phrase through `And I save the response as` and the templates instead.

  `@autometa/suite-tree`: `@autometa/suite-tree/internal` exports the wording of the unknown-key refusal (`nearestKey`, `joinList`), so `@autometa/http` words its AM4501 the same way. Nothing public changes.

- 8be7c3be0: A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
- e33352c35: Use neutral example names in the examples quoted by two error messages.
- 4824843dd: A step pack's `need<T>()` is now met by the node's own method-form `fixtures({ fixture, packageFixture, layers })`, in the same declaration that lists the pack in `use`. Before, `use: [pack]` reported the need as missing even though the node provided it, because the check ran before the node's fixtures were inferred. A need that nothing provides still fails, and the message still names every missing piece. The compiler now reports an unmet need on the node's declaration instead of on its `use` entry.
- 348cccd34: Planning a suite tree warns (AM2531, a new diagnostic code, exported as a constant like AM2519) when a fixture's factory, or a process hook, names a fixture of a narrower scope. The run refuses that read with AM2513 when it happens, so the plan-time warning is the early form of it (D-99).

  `@autometa/suite-tree` finds those reads when a fixture or hook is declared (`readsNarrower` on the fixture record and on the hook registration), and the plan reads them from there. The process hook table moves to its own module.

- a17067b94: Two compile errors on a node now say what to do where TypeScript prints them. A `fixtures` entry that redeclares an inherited fixture without `override(...)` (or overrides one with another type, overrides a name nothing inherits, or takes a name the world already uses) is reported on the `fixtures` key, and the last line of the error is the advice (`fixture db is inherited: replace it with override(...), ...`) instead of a property the declaration is "missing". A group or module given an `env` of its own, `env: defineEnv({ ... })`, now carries the AM2521 advice (`write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend(...)`) in the compiler's message, where it used to end on `Type 'unknown' is not assignable to type '{ ... }'`. Types only: nothing changes at run time.
- e6b5f88c7: A secret no longer reaches the runner, a reporter, the Messages stream or the console through an error that left a step by a road the redaction did not cover. Before, `ensure.soft(...)` in a hard node, a step's `AM5001` and a step that timed out with failures collected were thrown by the step's end-of-step finalizers, after the executor's masking had finished with the handler, so the aggregate (its message, each failure's message, `actual`, `expected`) held the secret as written. Now every error that leaves a step, a hook or a cleanup goes through one rule, `redactError` of `@autometa/env`, at two doors: `redacting(...)` around what the tree runs, and a new step-scope error mapper (`StepScope.mapStepError`, `@autometa/executor`) around what the step ends with, the finalizers' errors included. A mapper that throws fails closed: the step leaves with an error that keeps the original's name and code, a fixed message and nothing else of it.

  `redactError` now walks every field of an error, not a list of them (`message`, `stack`, `cause`, `errors`, `failures` and the `error` each failure keeps, `actual`, `expected`, `label`, the `unawaited` of `AM5001`, the headers of an HTTP client's error, any field an error class adds). A value in a field is copied with the secret masked when it holds one (arrays, plain objects, instances of your own classes, maps, sets and bytes), so what a test still holds is never changed; a value that cannot be copied is replaced by its masked text; anything nested deeper than 64 levels becomes a note. An error is still masked in place, so its identity, class, `name` and `code` stay, and an error that holds a secret where it cannot be written (a frozen one) comes back as a copy with the same prototype; a sealed error is masked in place. A thrown string is masked, and so are the strings in a thrown object. The function does not throw: an error it cannot walk is replaced by one that names the class and the code and holds no message.

  A `message`, `cause` or other reporting field that is a getter (on the error or on its class) is read through the getter and masked; a value in a cycle that holds a secret is copied with the cycle kept, and the original is never returned once a secret was found in it. The same holds for a field read from the error's class or from the error it was made from.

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

- 539341a9c: Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

  `worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

  `@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.

- 1b016528f: An anchored step pack (`defineStepPack(node, name, register)`) no longer checks `ensure` and `is` in its need: the need is the anchor's world without them. A node below the anchor has every matcher and facet the anchor has, so a module that adds its own matchers or facets now takes the pack. A need the pack states with `requires` is still checked. Type-checking a large suite with anchored packs is about 60,000 instantiations cheaper.
- 9a4243fea: A cleanup registered with `cleanup.add` in a step or a scenario hook now runs with the node and scenario of the step that registered it, so it can read a step pack's private state (`state.connection.get()`) and the handles of a node's slots. It failed with AM2510 before, because the cleanups of a scenario ran outside any step. A callback that outlives the step or the cleanup is still refused.
- 46ffc2386: Four suite-tree fixes deferred from the first two slices. Under `stepScoping: "global"`, a step of a node outside the feature's chain converts its parameters with the types of its own chain, not the feature's. `cleanup.add` in `BeforeFeature` and `AfterFeature` now runs, after the feature's last scenario and its `AfterFeature` hooks, last in first out. `ensure(...).toEqual` compares arrays by index, so a hole in a sparse array differs from a present entry. A tree's definitions report the line where the author called `Given`, `When`, `Then` or a hook, not the executor's.
- 2e3f517a5: A fixture whose factory never finishes before its scope ends is abandoned with its cleanups: what the factory had registered with `cleanup.add` by then is undone at once, newest first and before the scope's other teardowns, and what it registers after that is undone if it ever finishes, never twice. A failure of that late cleanup is reported as a process warning with code AM2515 instead of being dropped.
- d7cdcd93c: A step or hook whose timeout comes while the fixtures it names are being prepared does not start its handler, and now fails with the new AM2520 instead of returning as if it had run. A `BeforeAll` or `BeforeRun` that ends this way fails every later feature of the process with the same error, instead of being remembered as done. When parallel root `afterAll` hooks ask for the end of the process's scopes together, only the first caller gets a failure: a failing `AfterAll` is reported once, not once per feature.
- bf773cb59: Fixtures at run time: `AfterAll` and `AfterRun` run once when a host asks for the end of the process's scopes more than once at the same time (Vitest 1.x runs root `afterAll` hooks in parallel). A step, hook or process hook whose step timed out while its fixtures were being prepared no longer starts its handler afterwards. A factory's `signal` is its scope's, not the signal of the step that read the fixture. A step's `cleanup.add` after the scenario ended is AM2516, and a step's cleanup can read the fixtures the step read. A feature that a host runs again in the same module starts with feature-scoped fixtures of its own.
- aac3390bd: Fixtures: a teardown can read the fixtures of its own scope while the scope unwinds (a fixture's `cleanup.add` that reads `app.db`, no longer AM2516), a `cleanup.add` after the scope ended is refused with AM2516 instead of dropped, a fixture's `signal` aborts when its scope ends, and a scope no longer waits forever for a factory that never settles: it waits two seconds, runs the other teardowns, and names the abandoned fixture (AM2515). An AM2517 read is not kept as the fixture's failure, so a later step that names the fixture can read it. A fixture name that is not a plain identifier (`'order-service'`) is AM2511 when the node is declared.
- a8db0974c: The `@autometa/suite-tree/internal` entry now says at the top of its source that it is not public API and carries no semver promise. No code changes.
- 96ff6832a: The AM2515 process warning for a fixture that finished after its scope ended, and whose cleanup failed, now masks registered secrets like every other error that leaves a fixture. Its text could hold a `.secret()` value from the cleanup's error.
- a0a842a63: `AfterAll` and `AfterRun` hooks now end in teardown order: a group's hook before the root's, the one declared last first, and an explicit `order` respected. They ran in setup order before, because the order the runner reported them in was reversed a second time. The order no longer depends on which feature finishes first.
- 8c3da4753: Fixture dependencies are found from the words in a factory's text; an internal seam now lets `@autometa/http/runner`, which wraps the factory a user wrote, name that function too, so the fixtures it reads are ready before a step starts instead of failing with AM2517. Nothing changes for a project's own fixtures.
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

- 373439e50: `unique` ids carry a nine-character process text instead of five, so a worker number that a host starts again many
  times in one run can no longer give two of its processes the same ids (five characters collided at 200 restarts).
- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.
- 62a17415d: fix(suite-tree): the world no longer wraps the engine's promises. A soft node's `ensure` is the engine's `ensure.soft.readable`, so `.value` flows through `resolves` and `rejects` inside the engine and an un-awaited `resolves`/`rejects` fails the step with `AM5001`, and a crash the step caught does not fail it, exactly as in a hard node. A matcher or facet named like an engine internal (`fail`, `state`, ...) is refused with `AM2502`.
- Updated dependencies [c49c8c8c0]
- Updated dependencies [30858f253]
- Updated dependencies [84298e057]
- Updated dependencies [d0dda18f2]
- Updated dependencies [9f818f0b9]
- Updated dependencies [201ccf8f0]
- Updated dependencies [0d5190b80]
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [f84db2961]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [c07379348]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [680641ec0]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [15e4d84f5]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [a96d0fa71]
- Updated dependencies [34bca15d1]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [3fa9189a2]
- Updated dependencies [feb820939]
- Updated dependencies [76a45c2bb]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
- Updated dependencies [53f5350f6]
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
- Updated dependencies [f5f29a25b]
- Updated dependencies [d118451fe]
- Updated dependencies [4fe044d3b]
- Updated dependencies [d56664af4]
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
- Updated dependencies [602da8b46]
- Updated dependencies [f46b07b90]
- Updated dependencies [79111df2d]
- Updated dependencies [212793aa2]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [05e97b012]
- Updated dependencies [194871e06]
- Updated dependencies [62390c4bd]
- Updated dependencies [8be7c3be0]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [0d23fe30e]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [14eebacf5]
- Updated dependencies [1548c0c66]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [1548c0c66]
- Updated dependencies [b2c6c0824]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [543dfc693]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [78db7cef9]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [0c6549453]
- Updated dependencies [1bd3dbe54]
- Updated dependencies [f6871287f]
- Updated dependencies [71334e0a8]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [39896e93e]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0
  - @autometa/events@1.0.0
  - @autometa/assertions@1.0.0
  - @autometa/env@1.0.0
  - @autometa/runner@1.0.0
  - @autometa/scopes@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0

## 1.0.0-rc.2

### Patch Changes

- 373439e50: `unique` ids carry a nine-character process text instead of five, so a worker number that a host starts again many
  times in one run can no longer give two of its processes the same ids (five characters collided at 200 restarts).
- Updated dependencies [201ccf8f0]
  - @autometa/assertions@1.0.0-rc.9

## 1.0.0-rc.1

### Minor Changes

- de7f60efe: `unique` is on every world from worker scope down, not only a scenario's: `BeforeAll`, `BeforeFeature`, `BeforeRule` and their `After` hooks, and worker- and feature-scoped fixtures, so a fixture that seeds data once per feature can mint collision-free ids.

  - A name is stable for the lifetime of the world it was asked on: `unique.int("order")` on a feature's world is one value all feature long, on a worker's all worker long.
  - Each scope has its own names; a scenario's `unique.id("order")` is not its feature's.
  - Values are unique across the run, scopes and workers. A run-scoped fixture and `BeforeRun` have no `unique`.

### Patch Changes

- Updated dependencies [84298e057]
  - @autometa/assertions@1.0.0-rc.8

## 1.0.0-rc.0

### Major Changes

- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- 8782b3eba: `defineFacet`, `ensure.not.<facet>` and `ctx.world`: a facet is declared with `defineFacet((ctx) => ({ ...methods }))`, the only way to declare one, and `@autometa/autometa` exports `defineFacet` and the `FacetContext` type.

  - `ensure.<facet>` is the factory's result with `isNot: false` and `ensure.not.<facet>` its result with `isNot: true`. The context's `ensure` is this world's own (it follows the node's mode, so a soft node collects), and under `not` it is already negated (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own. `ensure.always` is never negated, for a precondition. The factory runs lazily, once for each world and polarity. `Ensure<M, Fa>` gains `not`.
  - `ctx.world` is the world `ensure` belongs to: the running step's or hook's. The facet types it by annotating the context with what it needs, `defineFacet(({ world }: FacetContext<{ app: { client: Client } }>) => ...)`, without naming the suite's own world (which would be a circular initializer for a facet declared on the root). The node that declares the facet is checked against the need, as a step pack's `need<T>()` is: where it does not provide it, using `ensure.<facet>` is a compile error that names the facet and what is missing. With no annotation `world` is `{}`.
  - `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` cannot be facet names (compile error, and AM2502).

  **Breaking:** a plain object in `assertions.facets` is refused with AM2502 and a message that says to wrap it in `defineFacet`. A facet's `...Not` method is replaced by `ensure.not.<facet>`, and a facet that read the running world through `node.current()` reads `ctx.world` instead. The refusal is marked `major` for `@autometa/suite-tree` as the repository does for a deliberate break of that package (its version is `0.0.0` and it is internal); `@autometa/autometa` gains exports and is `minor`.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/autometa`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 05e97b012: Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

  **Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.

- a717edd15: fix(suite-tree): the world's `ensure` and `is` are the `@autometa/assertions` engine, extended with the node's matchers and the node's assertion mode. The executor's second assertion engine (its own `toBe`/`toEqual` chain, equality, error class and failure text) is deleted, so there is one `ensure`.

  **What a step gains.** `ensure(x)` on the world is the full chain: `.not`, every built-in matcher (`toBeGreaterThan`, `toHaveLength`, `toStartWith`, `toMatchTable`, ...), `resolves` and `rejects`, with diffs. `ensure.soft(x)`, `ensure.all(() => ...)` and `ensure.eventually(...)` are there too. `is` carries the package's matcher values (`is.objectContaining`, `is.any`, `is.closeTo`, ...) beside the node's own. A matcher the node declared with `defineMatcher` is a method of every chain, `.not` included, and a value on `is`; `ensure.soft(x).toBeOnTheMenu()` and `ensure.all` collect it like a built-in. The types follow: `WorldOf<typeof node>['ensure']` shows the node's matchers, and an unknown matcher is a compile error. A node's `assertions: { mode: "soft" }` makes the world's `ensure` soft.

  **Behaviour changes, so this is a major bump of the package** (it is internal and reached through `@autometa/autometa`, but the failure shapes are visible in reports):

  - **Failure class and text.** A failed assertion on the world is an `EnsureError` of `@autometa/assertions` (name `EnsureError`, with `matcher`, `actual`, `expected`), not a private `AssertionError`, so `error instanceof EnsureError` works for the world's `ensure` and the imported one alike. The message is the assertions package's, with the matcher call, `Expected:`, `Received:` and a diff, instead of `expected 2 to be 3`. A node matcher's failure reads `expect(received).toBeEven()`, `Expected value to pass toBeEven()`, `Received: 3`, `Matcher: toBeEven`.
  - **Soft nodes.** A soft node's step or hook now fails with the package's `EnsureAggregateError` (`2 assertions failed`, each failure numbered, with its diff) instead of a plain error listing `expected ...` lines, and a failure of the step's own (a thrown error) is listed beside the collected ones as `ensure.all` does, where before it replaced them. Only the node's own `ensure` is soft: the imported `ensure` stays hard in a soft node.
  - **Key presence in `toEqual`.** `toEqual` follows the assertions package (Jest's rule): a property that is `undefined` equals a missing one, and a hole in a sparse array equals `undefined`. The old world `toEqual` compared key counts, so `{ a: 1 }` did not equal `{ a: 1, b: undefined }`. Use `toStrictEqual` for the strict comparison.
  - **`is.<matcher>` in a diff** prints as `is.toBeEven()`.
  - **Declarations.** A matcher cannot be named like a member of every chain (`not`, `value`, `tap`, `map`, `each`, `pluck`, `prop`, `rejects`, `resolves`, `then`) and a facet cannot be named like a member of `ensure` (`soft`, `all`, `eventually`, `not`): `AM2502` at declaration. A matcher that takes the name of a built-in matcher shadows it on that node.
  - `@autometa/assertions` moves from a dev dependency to a dependency of `@autometa/suite-tree`.

- 521a6576d: On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

  **Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

  `@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.

- a9d0fde20: A key that a step's, hook's or fixture's options do not have, or that a `defineParameterType` or `defineMatcher` definition does not take, is refused with AM2502 where it is written, with the nearest known key and the list of the ones the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit. A hook's `tags` must be a string and its `order` a finite number. In TypeScript, a hook's options are checked key by key as a step's are, so an extra key in a variable or a spread is a compile error too (`CheckHookOptions`). The unknown-slot, unknown-key and unknown-option errors that existed now suggest the nearest name. **Breaking:** a project that passed a key the call does not take stops at load with exit code 3; remove the key or fix its spelling.
- 7947b8a49: A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, a `Proxy`, bytes that are not extensible, and bytes that do not own their whole buffer. Every `Date` in the value is frozen. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

  **Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

  `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

  `@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.

- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- ae3b5d3ee: State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`. Nothing changes for a suite whose Autometa packages come from one release.

  The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

  `@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. **Breaking:** the old keys are not read, and a release from before this change does not use the table, so a process that mixes releases from before and after it does not share these states and AM1021 cannot report it: HTTP attachments go missing under an older executor, and assertions under an older executor do not collect soft failures. Upgrade the Autometa packages together.

- 8344526ba: `current()` is refused while a fixture's factory runs (AM2502), in the factory or in a helper it calls. It returned the world of whichever step read the fixture first, so a worker-scoped fixture could keep a scenario's fixture, register its cleanup on that scenario and take that step's `signal`, and a fixture could read past its own layer. **Breaking:** a factory that called `current()`, or a helper that does, now throws: use the world the factory is handed and pass it on (`db: (world) => openDb(world)`). A state handle (`cafe.state.order.get()`, a pack's handle) called in the factory of a worker, run or feature fixture is AM2510, as the factory's own `state` is; it read the running scenario's state. A method of a fixture's value that a step calls later is not affected.
- 933181947: A node's `current()` answers a step or hook of that node or of a node below it, while that step runs. **Breaking:** called while a step of another node runs (a sibling's, or an inherited step of the root in the node's own feature), it throws AM2502; it returned that step's world under the node's type, where the node's own fixtures read `undefined`. Call the `current()` of the node that declares the step, or the root's. Called after its step ended (a promise nobody awaited, a timer, a listener on something a fixture opened), it throws AM2502; it returned the ended step's world, which for a listener on a worker-scoped fixture was another scenario's. A cleanup a step registered is not affected.
- 78db7cef9: **Breaking:** the suite tree's and env's errors take the one message form, `AM2507: text`, and extend `DiagnosticError`.

  `SuiteTreeError` and `EnvError` were printed `AM2507  text`, with two spaces. They are now `AM2507: text`, one colon and one space, the same form every diagnostic has. A test or a log that matched the two spaces (`toContain("AM2502  …")`, `toThrow(/AM2521  …/)`) matches the colon form instead. `EnvError.detail` is the base class's `detail`, the text without the code, and both classes carry `code`, `name` and `exitCode` as before: `exitCode` is 3 for AM2533 and absent on the others. `isDiagnosticError` recognises both by shape.

- 31af565a4: A second `defineSuite()` from another file now throws AM2533 (a load error, exit code 3), naming both call sites. Before, the second call silently replaced the first, so a project with roots in two files loaded and ran with the first root's steps and hooks missing. It now fails to load.

  Breaking: a project has one root. Keep one `defineSuite()` per project, in the file the config's `roots.steps` lists first. Declare the rest of the tree from it with `root.group(...)` and `group.module(...)`, or share steps through a step pack (`defineStepPack`, attached with `use`). The same file evaluated again (a re-import, a watch reload) still replaces its root, and a host that loads a project again resets the registry first, as before.

- 62eb419f0: The world has `ready(name)`: the awaited read of a fixture, for code the step's own text does not show (a helper that calls `current()`, a page object, a handler behind a wrapper). It creates the fixture if nothing has, waits for an asynchronous factory and resolves with the value `app.name` reads. **Breaking:** `ready` is a built-in name of the world, so a fixture called `ready` is AM2511 and a compile error: rename it. AM2517's message names `ready`. What a step waits for is now stated as a rule (the fixtures its own text reads as a property or a destructured key); a fixture built because its name appeared in a string or a comment was never promised and is not.
- 6dab5d9ba: A suite-tree node takes `BeforeRule` and `AfterRule` hooks, and `HookKind` grows to twelve kinds.

  - `BeforeRule` runs once before the first scenario of each `Rule:`, after `BeforeFeature`; `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A scenario outside any rule never meets them. They run for the features of the node they are written on and the nodes below it, in the usual hook order: `order` first, then the outer node first for a `Before` kind and the reverse for an `After` kind. They take the same options as every hook (`name`, `tags`, `order`, `timeout`); `tags` is matched against the rule's tags and its feature's.
  - The world is the feature-scoped world plus `feature` and `rule: { name, tags }` (the rule's own tags and its feature's). It has no `state` and no `scenario`: reading `state` throws AM2510, and its message now names the rule hooks. A rule hook reads fixtures of feature scope or wider; a narrower read is AM2513, as in a feature hook. There is no rule scope for a fixture. `cleanup.add` in a rule hook runs when the rule ends, after its `AfterRule` hooks.
  - A failing rule hook behaves as the executor makes any scope hook behave: a failing `BeforeRule` stops the later `BeforeRule` hooks of that rule, and every `AfterRule` hook still runs.
  - Breaking for a consumer that switches on `HookKind`: the union has two more members, and `rule` is now a reserved name of the world, so a fixture called `rule` is refused (AM2511). `@autometa/executor` adds `tags` to the `targetScope` of a rule hook's metadata (the tags its `tags` option is matched against); the executor's own cleanup hook of a rule shows in the Messages catalogue as `Autometa: rule cleanups`.

- 424bd108a: **Breaking change (D-98).** A step takes no `tags`. `StepOptions` is `{ timeout }`, so `Given("...", { tags }, ...)` is a type error, and registering a step with a `tags` option from JavaScript throws `AM2502` with the message "Steps don't take tags. Put the step on the group or module it belongs to, or use a hook with `tags`." Before, a step's `tags` was recorded and never applied. Move a step onto the group or module whose features use it, or write a hook with `tags`. Hook `tags` are unchanged.
- b124a885e: A step declares the table and the doc string it reads, and `table` and `docString` on its world are typed by the declaration.

  `StepOptions` is now `{ timeout?, table?, docString?, transpose? }` (a step pack's steps take the same options). `table` takes `tableOf(...)`, a spec or a registered `defineTableType(...)` value; `docString` takes `docStringOf()`, `docStringOf.json(Schema)` or a registered `defineDocStringType(...)` value; each can be `.optional()`. `node.tableOf` and `node.docStringOf` are typed with the node's parameter types, so a column can name `"menuRegion"`. `tableTypes` and `docStringTypes` on a node are now read and inherited: a step names a registered type, and one the node and its ancestors do not list is a compile error (and `AM2502` where it is not type-checked).

  This is breaking:

  - **Undeclared means none.** A step that declares no table has no table. Its handler's `table` and `docString` are message types (`'This step declares no table: add { table: tableOf(...) } to its options'`), so `table.hashes()` is a compile error that says what to add. A feature that gives a table to such a step fails it when it starts with `AM2302`, and a doc string with `AM2309`, before its handler runs. A declared table or doc string the feature does not give is `AM2301` or `AM2309`, unless it is `.optional()`.
  - **`docString` is an object.** `content` is the text, `contentType` is what follows the opening quotes (or `undefined`), and `value` is there when the declaration converts it. It was a string.
  - **`table` is typed by the step's declaration.** `tableOf()` with no columns is a table of strings, as before; `tableOf({ shots: "int" })` converts the cells. A table the step may not get is `tableOf().optional()`.

  To port a step, add the option the message names: `{ table: tableOf() }`, or `{ docString: docStringOf() }` and `docString.content`. The node's `World` type has no `table` or `docString` (a step's handler gets them added), so a helper typed `World` takes the world of any step, whatever it declares. `tableOf` and `docStringOf` are also exported for a step pack written before it is attached to a node. The plan-time check of the same rules comes later; `undeclaredStepData` in the package is the pure check it will call.

- 2397a8d26: A world has the members its type has. `scenario`, `attach` and `skip` are on a scenario's worlds only, and no fixture's world has `step`, `table` or `docString`. A worker-scoped fixture's world had `scenario` and `step` of whichever step read it first, and its `skip` acted on that step's scenario. **Breaking** only for code that is not type-checked: a hook or fixture of feature scope or wider that read one of them, or a scenario fixture that read `step`, `table` or `docString`, now reads `undefined`. The types are unchanged.
- e7ac67526: The suite tree's world says where it is and how things went. Every world of feature scope or narrower (steps, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature`, `AfterFeature`, and the factory of a feature- or scenario-scoped fixture) has `feature: { name, tags, uri }`, read-only, with `uri` relative to the project root and `/` between folders. `scenario.example` is `{ index, values }` for a row of a scenario outline (`index` counts from 0 in its `Examples` table, `values` are the cells by header as written) and is absent otherwise. `step` is `{ text, keyword, line }`: the word as written in the feature file, trimmed (`"And"`, `"*"`, or the language's own), and the 1-based line (for an outline row, the step's line in the outline); step packs have them too. `AfterStep` is told `step.status` (`'passed' | 'failed' | 'skipped' | 'pending'`; a step that called `skip` is `'pending'`) and `step.error`, the value the step threw as it was thrown, and `After` is told `scenario.status` and `scenario.error`: the outcome of the `Before` hooks and the steps, fixed before the first `After` hook runs. `status` and `error` exist only there, in the types and at run time: the union will grow, so compare with `'passed'` and do not list the others. `error` is not redacted in process, even when the step threw a secret: the tree masks a copy of the error for the report, and `log`, `attach` and an error a hook throws still go through the redactor. `AfterStep` already ran after a failed step; a test now covers it. `feature` is a built-in name of the world, so a fixture called `feature` is `AM2511`, as `scenario` and `step` are.

  `@autometa/executor` adds the same facts to the context of a hook: `metadata.step` gains `line` and, in an after-step hook, `error`; `metadata.scenario` gains `example` and, in an after-scenario hook, `status` and `error` (the thrown value, not the report's wrapper). `@autometa/executor` also exports `reportThrown(thrown, reported)` for a host that masks what a step or a hook throws: it tells the executor the value as thrown, so the hooks that run afterwards are given it, while the error that leaves the step stays the masked one. `@autometa/env`'s `redactError(error, { copy: true })` masks copies of the errors in the value and leaves the ones it was given as they were (without it an error is masked in place, as before). `@autometa/project` passes the feature's name, tags and uri to the tree's executor when it builds a feature's environment, and `feature` is required on the request: the world reads the feature from nowhere else.

  **Breaking:** `feature` is now required on `EnvironmentRequest` (`@autometa/suite-tree`) and `TreeEnvironmentRequest` (`@autometa/project`). Code that builds a tree environment request itself must pass `feature: { name, tags, uri }`.

### Minor Changes

- 2400eb6a4: The world's `attach` takes an optional third argument, `attach(name, data, { mediaType?, fileName? })`. `mediaType` sets the media type the attachment is stored as, and `fileName` is the name a reporter saves it under.

  Without `mediaType`, a text or bytes attachment whose name ends in a known extension takes that extension's media type: `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.json`, `.html`, `.xml`, `.csv`, `.txt`/`.log` and `.zip`. So `attach("failure-12.png", screenshot)` is `image/png` where it was `application/octet-stream`; this is a fix. Objects are still JSON whatever the name says. `AttachOptions` is exported from `@autometa/autometa` as well.

- 9088798f6: Fixtures can be classes with declared dependencies. `provide(Class)` declares a class as a fixture, with its dependencies as `static deps = [Till, http] as const`: the compiler checks the list against the constructor's parameters, and the class is built when something reads it, after its dependencies are built and awaited. `init()` is awaited before the instance is readable, and `dispose()` or `[Symbol.asyncDispose]()` runs when the scope ends. A class may have a `static create(...deps)`, called instead of `new` and awaited, so an instance that needs an async step is built whole. `provide.factory(fn, { deps })` is the same for a function, `named(node, "http")` and `token<T>("name")` name a fixture or a world member as a dependency, `Provided<typeof token>` is the type a token stands for, and `@injectable({ deps, scope })` and `@inject(dep) accessor` are optional standard decorators. Scopes, laziness and teardown order are the fixture engine's own, and the closure forms (`fixture`, `override`, plain factories) are unchanged.

  `@autometa/project` reads the suite tree's registry at version 2, which the suite tree now keeps (a node that `provide` declares carries the fixtures its deps resolved to). A suite tree and a project from releases that were not published together are reported as AM1021.

- fad9ab442: `tableOf`'s `extraColumns` option takes a cell type as well as `"error"` and `"ignore"`: every column the spec does not name is read with it. A table whose columns are not known in advance, such as a `| field | value |` table of any fields, reads as typed values with the markers applied: `tableOf({}, { extraColumns: "json" })` gives rows of `Record<string, unknown>` (`#null` is `null`, and `#notpresent` leaves the key out), and with `{ transpose: true }` a vertical table is one record. The type is a built-in name, a runner's parameter-type name, a parameter type or a Standard Schema, as for a named column; a named column keeps its own type, and the row is `RowOf<S> & Record<string, T>`. An unnamed column's key is its header as written. A misspelt type name is a compile error. The plan's header check (`autometa verify`) reports no `AM2304` for an unnamed column of such a step, and still reports a missing declared column (`AM2303`) and a repeated key (`AM2312`). `@autometa/suite-tree` and `@autometa/runner` pass the new option through their `tableOf`. `defineTableType({ extraColumns })` takes exactly what `tableOf` takes: its `entry` converter is given the open row, `{ id: number } & Record<string, unknown>` for `columns: { id: "int" }` and `extraColumns: "json"`. `TableSpecInternals.extraColumns` is now `"error" | "ignore" | { type }`.
- 62390c4bd: `log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

  **Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

  The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.

- 84b0c3801: feat(suite-tree): a matcher's `check` may say why it failed (D-93). `defineMatcher`'s `check` returns `{ pass, message? }`, synchronously or as a promise. `message` is text, or a function of whether the check was negated (`ensure(x).not.<matcher>()`), and it replaces the generic `Expected value to pass <matcher>(...)` line of the failure; the received value and the matcher's name stay. Inside `toEqual` and `toMatchObject`, a failed `is.<matcher>()` keeps the diff and shows the message beside the matcher in it. Additive: a `check` that returns `{ pass }` fails as before. A `message` that is neither text nor a function is `AM2502`. The new `MatcherVerdict` type names what `check` returns.
- 5faaab289: A matcher's verdict may carry `actual` and `expected`. When a check returns them, a failure prints `Received:` and `Expected:` from those, instead of the whole subject, so a matcher on a large or sensitive subject (an HTTP response with its request's headers) never prints it. A check that returns neither fails as before. `defineMatcher` takes a third type parameter, `Narrowing` (default `never`, so existing matchers are unchanged), for a matcher that proves something about its subject: on a hard, positive chain the subject is narrowed after it passes, under `.not` and on a soft chain it is not, and the node's own matchers stay on the narrowed chain. `Narrowing` and `MatcherVerdict` are exported from `@autometa/autometa`. A matcher that names a `Narrowing` must have a synchronous `check`.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 7e0398b88: fix(suite-tree): a node's matchers work under every view of the world's `ensure`. They are handed to the assertions package with `extendEnsure`, so `each`, `map`, `pluck`, `prop`, `resolves`, `ensure.eventually` and `ensure.soft.eventually` run them as built-ins, and a node matcher that shadows a built-in (a case-insensitive `toEqual`, say) is the one `await ensure(promise).resolves.toEqual(...)` runs. (`rejects` has only `toThrow`, as before.)

  An `ensure.all` block inside a soft node is the innermost scope: it throws its own aggregate, which the step may catch, where before its checks went to the step's scope and the block returned. An asynchronous node matcher belongs to the block it started in: an async block waits for its verdict and lists a late failure with the others, so a failure no longer disappears when the block also fails synchronously. A block with a synchronous callback that started an asynchronous matcher returns a promise to await (a step that does not await it fails with `AM5001`).

- 51eddd9f1: A package fixture can bring assertions. `packageFixture(factory, { scope?, assertions: { from, matchers?, facets? } })` puts the matchers (`defineMatcher` values) and facets (`defineFacet` values) of a package on the chain of the node that declares the fixture, and of every node below it, as if each had declared them: `ensure(x).toBeOpen()`, `is.toBeOpen()` and `ensure.takings.today(...)` work with nothing to register in the project. `from` is the package's name and is required. The same fixture brought twice, by the same package or declared with the same value by the node, is one matcher; a different value under the name, or a second package bringing it, is `AM2502`, naming the fixtures. `fixture(...)` and `override(...)` take no `assertions` (a type error, and `AM2502` where types are not checked), and an `override` of a package fixture keeps what the fixture brought. The new type `BringingFixtureDef` is what such a fixture returns. A node's `own.matchers` and `own.facets` hold what it brought as well as what it declared, and `NodeDecl.own.brought` (and `NodeMeta.own.brought`, read by `@autometa/project`'s collector as `TreeNodeMeta.own.brought`) says which fixture brought which names, from which package. A brought facet's need of the node's world (`FacetContext<{ app: { clock: Clock } }>`) is checked where the fixture is declared, as a declared facet's is: a node without it gets a compile error naming the facet. `http` stays a facet name a node cannot declare, and a package fixture may bring it. No package brings anything yet.
- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.
- 1b12183df: Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

  In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

  `FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.

- 72c70b867: Export `StepHandlerWorld<W, O>`: the world a step's handler receives for the options `O` it declares, with `table` and `docString` typed by those options. A RegExp step's handler, whose overloads do not type its world, annotates it with this type instead of a hand-written `World & { readonly docString: ... }`, and the annotation then matches the table and doc string the step gets. `@autometa/autometa` re-exports it with the other suite-tree types. Additive: nothing changes at runtime.
- f6a6af76b: Add `world.step.type`: `"context"`, `"action"`, `"outcome"` or `"unknown"`, typed as `StepType`. `step.keyword` is the word
  as written, so it could not say whether an `And` was setup. `And` and `But`, and a language's own words for them, take the
  type of the step before them, counted over the Feature Background, the Rule Background and the scenario's steps; `*` is
  `"unknown"`. It is on the world of a step, `BeforeStep` and `AfterStep`, and on the step metadata the executor gives hooks.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
- 8b7d92250: Env and `requires` in the suite tree (slice 4). A node declares `env` (a schema, or a function of the parent's handle) and `requires` (a requirement set named in the config, or a list of keys of its env); `world.env` is typed per node, fixtures and hooks see it too, and a secret is not enumerable and is masked in errors, `log` and `attach`. A scenario that does not meet its node's `requires`, or an ancestor's, is skipped with the reason, or failed with AM2525 under `env.onMissing: "fail"`; the process hooks (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`) of a node whose `requires` are not met do not run, and errors in teardown and cleanup are masked too. `defineEnv` and `e` are exported from `@autometa/autometa`. New codes AM2522, AM2523 and AM2525; AM2501 now covers step packs only.
- 01d1c0d5d: Run a project written as a suite tree. `@autometa/suite-tree` installs an executor that builds, for each feature, a runner environment from the steps and hooks the feature's node can see, so the standalone runtime, Vitest, Jest, Playwright and the Messages stream run a tree with no adapter of their own. A step receives its parameters and then a world with `ensure` (`toBe`, `toEqual` and the node's matchers and facets, hard or soft), `is`, `log`, `attach`, `skip`, `signal`, `cleanup` (after the After hooks, last added first), `scenario`, `step`, `table` and `docString`; `node.current()` returns the world of the running step. `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature` and `AfterFeature` run; `BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` stop the feature with the new error `AM2505` until the scoped world arrives. `@autometa/project` binds a feature on a tree against its node's steps and stops with the new error `AM2506` when the process has no executor for the tree. Under global step scoping a node's own step is now offered before one it inherits.
- f4d60ecee: Fixtures for the suite tree, declaration and resolution (slice 3). A node declares `fixtures({ fixture, override, layers }) { return {...} }`; a plain factory is scenario-scoped, `fixture(factory, { scope })` names `run`, `worker`, `feature` or `scenario`, `override(factory)` keeps the inherited scope and may widen it with `{ scope }` (narrowing is a compile error), and `layers({...}, {...})` (up to four) lets a fixture read the ones in the layers above it. A fixture reads only fixtures of its own scope or a wider one: a type error where the types can see it, and AM2513 when it is read. Creation is lazy, one instance per scope, with teardown in reverse order through `cleanup.add` on the factory's world. `fixture`, `override` and `packageFixture` are exported from `@autometa/autometa`. New error codes AM2511 to AM2518. Steps, hooks and factories receive the fixtures: `app` holds a node's own, and package fixtures sit at the top of the world. A scenario's fixtures end after its After hooks, a feature's after its AfterFeature hooks, and the worker's and run's when the host ends. BeforeRun, AfterRun, BeforeAll and AfterAll now run, once per process, with a world that holds only the worker's and the run's fixtures (no `state`). AM2505 is retired: nothing emits it any more.
- 84d25521a: A module can declare submodules: `module.module(name, decl?)` returns a submodule node, at any depth the config's `submodules` declares. Its path is `<group>/<module>/<name>`, so `root.group("shop").module("billing").module("refunds")` is `shop/billing/refunds`. It takes the steps, fixtures and hooks of every node above it, the same as a module under its group. An undeclared submodule is still AM2504. The type of a module node now has `module`; a step's world does not.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- 9e97ffafa: State in the suite tree (slice 2). A node declares `state: { createJob: response<CreateJobResponse>("Create Refund"), terminalJob: slot<RefundJob>() }`, and a step or hook reads and writes the slots with property syntax on `world.state` (`state.createJob = ...`, `state.createJob`), typed by the slot. `state.has(name)` asks whether a slot was set. The node exports `state` as handles with `.get()`, `.set(value)` and `.has()`, so a helper that was not handed the world can use the running scenario's slots. Every scenario starts with empty slots on every host, and the world of `BeforeFeature` and `AfterFeature` has no `state`. A node sees its own slots and its ancestors'; a descendant may declare an inherited slot again as the same slot. New errors: `AM2507` (a slot read before anything set it; the message names the slot, a response's phrase, the node and the steps that assign it), `AM2508` (a slot named `has`), `AM2509` (an inherited slot redeclared as another kind of slot, or a response with another phrase) and `AM2510` (state used outside a scenario, or through the handle of a node that does not see the slot). `slot` and `response` no longer stop with `AM2501`, and `@autometa/autometa` re-exports them. A `response(...)` slot is a slot that carries its phrase; matching `{response}` in step text and naming ledger entries need later work. `@autometa/project`'s conformance project `behaviour/tree-world` gains two scenarios for state.
- 8044e6ac5: Add `stepDataProblems`, the check of a bound step's table and doc string without running it: what `undeclaredStepData` finds (`AM2302`, `AM2309`) and a declaration that is not `.optional()` while the feature gives nothing (`AM2301`, `AM2309`), with the message the step's start gives. The registry installs it, so `@autometa/project`'s plan reads it for `autometa verify` without importing this package. The step-start check is unchanged.
- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

- a70fb8723: `autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.
- 5289b99c1: `worker` scope, `BeforeAll` and `AfterAll` mean once for the host's worker (D-111): the widest thing the host itself keeps for a test's own state in one process. On Vitest and Jest that is one test file, which is one feature file, in every setting (`isolate: false` and `--runInBand` too), so nothing changes there; the docs stop saying "default isolation" as if another setting gave more. On Playwright it is the worker process, for as long as Playwright keeps it: every feature of every spec file it runs there, until its last test or until a failed test makes Playwright end it and start another. The standalone runtime is still the one process.

  **Breaking, on Playwright only.** A `worker` fixture, `BeforeAll` and `AfterAll` now happen once per worker process, where they happened once per feature file (the stores ended in a root-level `afterAll` of each feature's `describe`). A suite that relied on a fresh `worker` fixture for each feature writes `{ scope: "feature" }` with `BeforeFeature` / `AfterFeature`, which on every host is exactly the life `worker` had on Playwright. A failing `AfterAll` (or a failing teardown of a worker fixture) is now an error outside any test: Playwright prints it with its stack, counts it as "1 error was not a part of any test" and exits with code 1, with every scenario still passed. It no longer fails the last test of a feature. `@autometa/playwright-executor` still exports Playwright's own `test` and `expect`; its runtime declares its tests with an extended `test` that carries one automatic, worker-scoped fixture, whose teardown ends the stores. A plain Playwright `test` in the same spec file runs in a worker of its own.

  What a suite may count on, on every host: a `worker` fixture is built at most once in a process's worker and lives at least as long as the feature file that read it. Whether the next feature file gets the same one depends on the host.

  `@autometa/executor`: `ExecutorRuntime` gets an optional `afterWorker(handler, timeout?)`. A runtime that has it is handed the end of what the host keeps for a worker there; one that has not gets a root-level `afterAll` of the test file, as before. `@autometa/suite-tree` and `@autometa/project`: `FeatureHost` gets an optional `worker`, the words for what a worker is on that host ("one test file" when left out), which AM2534 uses: its message now reads "on Playwright no one process is sure to run all of it" and ends "it is what Playwright keeps, for one worker process". The Vitest and Jest adapters pass `worker: "one test file"`.

### Patch Changes

- d0dda18f2: A failed assertion's message says each thing once. The matcher call and its verdict are on two lines, then one blank line, then `Expected:` and `Received:` on consecutive lines. A diff is added for an object or an array, and for a value that prints on several lines, but not for two single-line scalars, so `ensure(201).toBe(200)` no longer repeats the values in a diff. The `Matcher:` line is added only when the first line does not already name the matcher, so it no longer repeats `toBe` or the `ensure.eventually` name. `EnsureError`'s `matcher`, `expected` and `actual` are unchanged. The layout changed, so a test that matches a whole failure message must be updated; a test that matches its parts is not affected.
- c97b071b9: `attach(name, bytes)` on the world now masks a `.secret()` value in the bytes, and in the attachment's name. Before, bytes went to the Messages stream as base64 with the secret in them. The bytes stay bytes: they are searched for the secret as the text it is written in (as written, URL-encoded, base64) and the match is replaced with the mask's bytes, whether or not the bytes are valid UTF-8. A byte order mark and every byte outside a match are kept. A secret stored in another encoding (UTF-16, compressed or encrypted data) is not found. `@autometa/env` exports `redactBytes` for this.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 635f00897: The run's decision about a node's env (run it, skip it with a reason, or fail it with AM2524 or AM2525) is now one pure function, `envOutcome`, which the executor asks at a feature's first scenario. It is exported from `@autometa/suite-tree/internal` (not public API) so that `autometa env check` can report what a run would do by the same code. No message, code or exit code changes.
- 834e85810: A fixture factory's `state` now includes the slots its own node declares, not only the ones it inherits. `defineSuite({ state: { n: slot<number>() }, fixtures: ({ layers }) => layers({ twice: ({ state }) => state.n * 2 }) })` type-checks without a cast; it already held the slot at run time.
- fc546dd78: **Breaking:** a key that a mapping does not take is refused when the mapping loads, and tier 1's pack exposes only its response.

  A key that `defineHttpSteps` or `httpSteps.with(...)` did not take was ignored: `suceeds: 201` ran the action with the default status and passed. It is now refused with `AM4501`, which names the nearest key and the keys the object takes, in a mapping's config, an action, a check, a table, `pack.with(...)` and `httpSteps.with(...)`. An action with `call` also refuses the request keys (`path`, `query`, `headers`, `withoutHeaders`, `body`, `returns`), since a call makes no request; a `steps` key is refused, as the mapping has no composite step.

  `httpSteps.state` exposes `response` only. The types `RequestDraft` and `SavedResponseRecord` are no longer exported from `@autometa/http/steps`, and `httpSteps.state.draft` and `httpSteps.state.saved` are gone from the types.

  The one-line fix: remove the ignored key, or correct its spelling to the one the message suggests (`suceeds` to `succeeds`). A hand-written step that read `httpSteps.state.saved` reads the saved response by its phrase through `And I save the response as` and the templates instead.

  `@autometa/suite-tree`: `@autometa/suite-tree/internal` exports the wording of the unknown-key refusal (`nearestKey`, `joinList`), so `@autometa/http` words its AM4501 the same way. Nothing public changes.

- 8be7c3be0: A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
- e33352c35: Use neutral example names in the examples quoted by two error messages.
- 4824843dd: A step pack's `need<T>()` is now met by the node's own method-form `fixtures({ fixture, packageFixture, layers })`, in the same declaration that lists the pack in `use`. Before, `use: [pack]` reported the need as missing even though the node provided it, because the check ran before the node's fixtures were inferred. A need that nothing provides still fails, and the message still names every missing piece. The compiler now reports an unmet need on the node's declaration instead of on its `use` entry.
- 348cccd34: Planning a suite tree warns (AM2531, a new diagnostic code, exported as a constant like AM2519) when a fixture's factory, or a process hook, names a fixture of a narrower scope. The run refuses that read with AM2513 when it happens, so the plan-time warning is the early form of it (D-99).

  `@autometa/suite-tree` finds those reads when a fixture or hook is declared (`readsNarrower` on the fixture record and on the hook registration), and the plan reads them from there. The process hook table moves to its own module.

- a17067b94: Two compile errors on a node now say what to do where TypeScript prints them. A `fixtures` entry that redeclares an inherited fixture without `override(...)` (or overrides one with another type, overrides a name nothing inherits, or takes a name the world already uses) is reported on the `fixtures` key, and the last line of the error is the advice (`fixture db is inherited: replace it with override(...), ...`) instead of a property the declaration is "missing". A group or module given an `env` of its own, `env: defineEnv({ ... })`, now carries the AM2521 advice (`write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend(...)`) in the compiler's message, where it used to end on `Type 'unknown' is not assignable to type '{ ... }'`. Types only: nothing changes at run time.
- e6b5f88c7: A secret no longer reaches the runner, a reporter, the Messages stream or the console through an error that left a step by a road the redaction did not cover. Before, `ensure.soft(...)` in a hard node, a step's `AM5001` and a step that timed out with failures collected were thrown by the step's end-of-step finalizers, after the executor's masking had finished with the handler, so the aggregate (its message, each failure's message, `actual`, `expected`) held the secret as written. Now every error that leaves a step, a hook or a cleanup goes through one rule, `redactError` of `@autometa/env`, at two doors: `redacting(...)` around what the tree runs, and a new step-scope error mapper (`StepScope.mapStepError`, `@autometa/executor`) around what the step ends with, the finalizers' errors included. A mapper that throws fails closed: the step leaves with an error that keeps the original's name and code, a fixed message and nothing else of it.

  `redactError` now walks every field of an error, not a list of them (`message`, `stack`, `cause`, `errors`, `failures` and the `error` each failure keeps, `actual`, `expected`, `label`, the `unawaited` of `AM5001`, the headers of an HTTP client's error, any field an error class adds). A value in a field is copied with the secret masked when it holds one (arrays, plain objects, instances of your own classes, maps, sets and bytes), so what a test still holds is never changed; a value that cannot be copied is replaced by its masked text; anything nested deeper than 64 levels becomes a note. An error is still masked in place, so its identity, class, `name` and `code` stay, and an error that holds a secret where it cannot be written (a frozen one) comes back as a copy with the same prototype; a sealed error is masked in place. A thrown string is masked, and so are the strings in a thrown object. The function does not throw: an error it cannot walk is replaced by one that names the class and the code and holds no message.

  A `message`, `cause` or other reporting field that is a getter (on the error or on its class) is read through the getter and masked; a value in a cycle that holds a secret is copied with the cycle kept, and the original is never returned once a secret was found in it. The same holds for a field read from the error's class or from the error it was made from.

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

- 539341a9c: Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

  `worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

  `@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.

- 1b016528f: An anchored step pack (`defineStepPack(node, name, register)`) no longer checks `ensure` and `is` in its need: the need is the anchor's world without them. A node below the anchor has every matcher and facet the anchor has, so a module that adds its own matchers or facets now takes the pack. A need the pack states with `requires` is still checked. Type-checking a large suite with anchored packs is about 60,000 instantiations cheaper.
- 9a4243fea: A cleanup registered with `cleanup.add` in a step or a scenario hook now runs with the node and scenario of the step that registered it, so it can read a step pack's private state (`state.connection.get()`) and the handles of a node's slots. It failed with AM2510 before, because the cleanups of a scenario ran outside any step. A callback that outlives the step or the cleanup is still refused.
- 46ffc2386: Four suite-tree fixes deferred from the first two slices. Under `stepScoping: "global"`, a step of a node outside the feature's chain converts its parameters with the types of its own chain, not the feature's. `cleanup.add` in `BeforeFeature` and `AfterFeature` now runs, after the feature's last scenario and its `AfterFeature` hooks, last in first out. `ensure(...).toEqual` compares arrays by index, so a hole in a sparse array differs from a present entry. A tree's definitions report the line where the author called `Given`, `When`, `Then` or a hook, not the executor's.
- 2e3f517a5: A fixture whose factory never finishes before its scope ends is abandoned with its cleanups: what the factory had registered with `cleanup.add` by then is undone at once, newest first and before the scope's other teardowns, and what it registers after that is undone if it ever finishes, never twice. A failure of that late cleanup is reported as a process warning with code AM2515 instead of being dropped.
- d7cdcd93c: A step or hook whose timeout comes while the fixtures it names are being prepared does not start its handler, and now fails with the new AM2520 instead of returning as if it had run. A `BeforeAll` or `BeforeRun` that ends this way fails every later feature of the process with the same error, instead of being remembered as done. When parallel root `afterAll` hooks ask for the end of the process's scopes together, only the first caller gets a failure: a failing `AfterAll` is reported once, not once per feature.
- bf773cb59: Fixtures at run time: `AfterAll` and `AfterRun` run once when a host asks for the end of the process's scopes more than once at the same time (Vitest 1.x runs root `afterAll` hooks in parallel). A step, hook or process hook whose step timed out while its fixtures were being prepared no longer starts its handler afterwards. A factory's `signal` is its scope's, not the signal of the step that read the fixture. A step's `cleanup.add` after the scenario ended is AM2516, and a step's cleanup can read the fixtures the step read. A feature that a host runs again in the same module starts with feature-scoped fixtures of its own.
- aac3390bd: Fixtures: a teardown can read the fixtures of its own scope while the scope unwinds (a fixture's `cleanup.add` that reads `app.db`, no longer AM2516), a `cleanup.add` after the scope ended is refused with AM2516 instead of dropped, a fixture's `signal` aborts when its scope ends, and a scope no longer waits forever for a factory that never settles: it waits two seconds, runs the other teardowns, and names the abandoned fixture (AM2515). An AM2517 read is not kept as the fixture's failure, so a later step that names the fixture can read it. A fixture name that is not a plain identifier (`'order-service'`) is AM2511 when the node is declared.
- a8db0974c: The `@autometa/suite-tree/internal` entry now says at the top of its source that it is not public API and carries no semver promise. No code changes.
- 96ff6832a: The AM2515 process warning for a fixture that finished after its scope ended, and whose cleanup failed, now masks registered secrets like every other error that leaves a fixture. Its text could hold a `.secret()` value from the cleanup's error.
- a0a842a63: `AfterAll` and `AfterRun` hooks now end in teardown order: a group's hook before the root's, the one declared last first, and an explicit `order` respected. They ran in setup order before, because the order the runner reported them in was reversed a second time. The order no longer depends on which feature finishes first.
- 8c3da4753: Fixture dependencies are found from the words in a factory's text; an internal seam now lets `@autometa/http/runner`, which wraps the factory a user wrote, name that function too, so the fixtures it reads are ready before a step starts instead of failing with AM2517. Nothing changes for a project's own fixtures.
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

- 041df415d: The doc comments of the `reset*` functions, `clearMaskNames` and `clearRunIdentity` now say they are not
  supported.
  Comments only: no behaviour changes.
- 62a17415d: fix(suite-tree): the world no longer wraps the engine's promises. A soft node's `ensure` is the engine's `ensure.soft.readable`, so `.value` flows through `resolves` and `rejects` inside the engine and an un-awaited `resolves`/`rejects` fails the step with `AM5001`, and a crash the step caught does not fail it, exactly as in a hard node. A matcher or facet named like an engine internal (`fail`, `state`, ...) is refused with `AM2502`.
- Updated dependencies [30858f253]
- Updated dependencies [d0dda18f2]
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [f84db2961]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [c07379348]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [9cc83f46c]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [357705477]
- Updated dependencies [7fbd41886]
- Updated dependencies [89999cbd2]
- Updated dependencies [805ddf77d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [15e4d84f5]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [1dde2163b]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [3fa9189a2]
- Updated dependencies [feb820939]
- Updated dependencies [6c0c368a1]
- Updated dependencies [53f5350f6]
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
- Updated dependencies [f5f29a25b]
- Updated dependencies [d118451fe]
- Updated dependencies [4fe044d3b]
- Updated dependencies [d56664af4]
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
- Updated dependencies [212793aa2]
- Updated dependencies [08bc1c0aa]
- Updated dependencies [05e97b012]
- Updated dependencies [62390c4bd]
- Updated dependencies [8be7c3be0]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [0d23fe30e]
- Updated dependencies [521a6576d]
- Updated dependencies [83dceff75]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [9b341eb21]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [b2c6c0824]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [7fceebdc9]
- Updated dependencies [ae3b5d3ee]
- Updated dependencies [f8bfa32bc]
- Updated dependencies [3dc28696f]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [d85bc5a91]
- Updated dependencies [d771b31ed]
- Updated dependencies [1b12183df]
- Updated dependencies [8584f0baf]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [f6a6af76b]
- Updated dependencies [202ccae63]
- Updated dependencies [5c402dae9]
- Updated dependencies [78db7cef9]
- Updated dependencies [3e5950326]
- Updated dependencies [6dab5d9ba]
- Updated dependencies [7fbf2772e]
- Updated dependencies [f6871287f]
- Updated dependencies [71334e0a8]
- Updated dependencies [09aae0fa0]
- Updated dependencies [eba2474dc]
- Updated dependencies [95f00d073]
- Updated dependencies [7d190df36]
- Updated dependencies [041df415d]
- Updated dependencies [a70fb8723]
- Updated dependencies [5289b99c1]
- Updated dependencies [e7ac67526]
  - @autometa/executor@1.0.0-rc.6
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/env@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/runner@1.0.0-rc.7
