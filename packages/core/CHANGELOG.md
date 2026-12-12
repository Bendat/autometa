# @autometa/core

## 1.0.0-rc.7

### Major Changes

- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- 8782b3eba: `defineFacet`, `ensure.not.<facet>` and `ctx.world`: a facet is declared with `defineFacet((ctx) => ({ ...methods }))`, the only way to declare one, and `@autometa/core` exports `defineFacet` and the `FacetContext` type.

  - `ensure.<facet>` is the factory's result with `isNot: false` and `ensure.not.<facet>` its result with `isNot: true`. The context's `ensure` is this world's own (it follows the node's mode, so a soft node collects), and under `not` it is already negated (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own. `ensure.always` is never negated, for a precondition. The factory runs lazily, once for each world and polarity. `Ensure<M, Fa>` gains `not`.
  - `ctx.world` is the world `ensure` belongs to: the running step's or hook's. The facet types it by annotating the context with what it needs, `defineFacet(({ world }: FacetContext<{ app: { client: Client } }>) => ...)`, without naming the suite's own world (which would be a circular initializer for a facet declared on the root). The node that declares the facet is checked against the need, as a step pack's `need<T>()` is: where it does not provide it, using `ensure.<facet>` is a compile error that names the facet and what is missing. With no annotation `world` is `{}`.
  - `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` cannot be facet names (compile error, and AM2502).

  **Breaking:** a plain object in `assertions.facets` is refused with AM2502 and a message that says to wrap it in `defineFacet`. A facet's `...Not` method is replaced by `ensure.not.<facet>`, and a facet that read the running world through `node.current()` reads `ctx.world` instead. The refusal is marked `major` for `@autometa/suite-tree` as the repository does for a deliberate break of that package (its version is `0.0.0` and it is internal); `@autometa/core` gains exports and is `minor`.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/core`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 4705c95d1: `defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
- 28c6f7ae8: `httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/core`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

  `toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

  `toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

  A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

  `ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- a9d0fde20: A key that a step's, hook's or fixture's options do not have, or that a `defineParameterType` or `defineMatcher` definition does not take, is refused with AM2502 where it is written, with the nearest known key and the list of the ones the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit. A hook's `tags` must be a string and its `order` a finite number. In TypeScript, a hook's options are checked key by key as a step's are, so an extra key in a variable or a spread is a compile error too (`CheckHookOptions`). The unknown-slot, unknown-key and unknown-option errors that existed now suggest the nearest name. **Breaking:** a project that passed a key the call does not take stops at load with exit code 3; remove the key or fix its spelling.
- 9b68b80e0: Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

  - `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
  - `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
  - `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
  - `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
  - `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

  `ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.

- 7c36d9be7: `getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.
- 0454d5ee0: `@autometa/core/runner` re-exports `@autometa/runner`, which no longer has the RC builder (`CucumberRunner`, `createRunnerBuilder`, the decorator and global runners). Write the project as a suite tree. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- 8344526ba: `current()` is refused while a fixture's factory runs (AM2502), in the factory or in a helper it calls. It returned the world of whichever step read the fixture first, so a worker-scoped fixture could keep a scenario's fixture, register its cleanup on that scenario and take that step's `signal`, and a fixture could read past its own layer. **Breaking:** a factory that called `current()`, or a helper that does, now throws: use the world the factory is handed and pass it on (`db: (world) => openDb(world)`). A state handle (`cafe.state.order.get()`, a pack's handle) called in the factory of a worker, run or feature fixture is AM2510, as the factory's own `state` is; it read the running scenario's state. A method of a fixture's value that a step calls later is not affected.
- 933181947: A node's `current()` answers a step or hook of that node or of a node below it, while that step runs. **Breaking:** called while a step of another node runs (a sibling's, or an inherited step of the root in the node's own feature), it throws AM2502; it returned that step's world under the node's type, where the node's own fixtures read `undefined`. Call the `current()` of the node that declares the step, or the root's. Called after its step ended (a promise nobody awaited, a timer, a listener on something a fixture opened), it throws AM2502; it returned the ended step's world, which for a listener on a worker-scoped fixture was another scenario's. A cleanup a step registered is not affected.
- 62eb419f0: The world has `ready(name)`: the awaited read of a fixture, for code the step's own text does not show (a helper that calls `current()`, a page object, a handler behind a wrapper). It creates the fixture if nothing has, waits for an asynchronous factory and resolves with the value `app.name` reads. **Breaking:** `ready` is a built-in name of the world, so a fixture called `ready` is AM2511 and a compile error: rename it. AM2517's message names `ready`. What a step waits for is now stated as a rule (the fixtures its own text reads as a property or a destructured key); a fixture built because its name appeared in a string or a comment was never promised and is not.
- 2397a8d26: A world has the members its type has. `scenario`, `attach` and `skip` are on a scenario's worlds only, and no fixture's world has `step`, `table` or `docString`. A worker-scoped fixture's world had `scenario` and `step` of whichever step read it first, and its `skip` acted on that step's scenario. **Breaking** only for code that is not type-checked: a hook or fixture of feature scope or wider that read one of them, or a scenario fixture that read `step`, `table` or `docString`, now reads `undefined`. The types are unchanged.

### Minor Changes

- 2400eb6a4: The world's `attach` takes an optional third argument, `attach(name, data, { mediaType?, fileName? })`. `mediaType` sets the media type the attachment is stored as, and `fileName` is the name a reporter saves it under.

  Without `mediaType`, a text or bytes attachment whose name ends in a known extension takes that extension's media type: `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.json`, `.html`, `.xml`, `.csv`, `.txt`/`.log` and `.zip`. So `attach("failure-12.png", screenshot)` is `image/png` where it was `application/octet-stream`; this is a fix. Objects are still JSON whatever the name says. `AttachOptions` is exported from `@autometa/core` as well.

- 18421bcad: Re-export `is`, `EnsureAggregateError`, `SoftFailure`, `SoftChain`, `EnsureStatics`, `Matcher`, `DeepExpected` and `DeepPartialExpected` from `@autometa/core` (the whole assertions package is also available from `@autometa/core/assert`).
- d30c3f7f4: Re-export the argument types of the new `ensure` collection, string and date matchers from `@autometa/core`: `ContainOptions`, `DateLike`, `DateTolerance`, `LengthRange`, `LineExpectation`, `SatisfyAnyCheck` and `SatisfyCheck`.
- 98dde2613: Re-export `EventuallyError`, `UnawaitedAssertionError`, `EventuallyChain`, `EventuallyOptions` and `ResolvesChain` from `@autometa/core`.
- 3fa9189a2: `httpClient`, `capturePlugin` and `scenarioExchanges` are exported from `@autometa/core` (and `@autometa/core/http`), with the `HttpClient`, `HttpClientOptions` and `CaptureOptions` types, so a project that uses core has the HTTP client as a suite tree fixture without installing anything else. `@autometa/env` is now a dependency of core, next to the suite tree. The error classes `HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError` and `HTTPPollTimeoutError` are now exported as values (they were types only), so `instanceof` works with an import from core.
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/core` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 5faaab289: A matcher's verdict may carry `actual` and `expected`. When a check returns them, a failure prints `Received:` and `Expected:` from those, instead of the whole subject, so a matcher on a large or sensitive subject (an HTTP response with its request's headers) never prints it. A check that returns neither fails as before. `defineMatcher` takes a third type parameter, `Narrowing` (default `never`, so existing matchers are unchanged), for a matcher that proves something about its subject: on a hard, positive chain the subject is narrowed after it passes, under `.not` and on a soft chain it is not, and the node's own matchers stay on the narrowed chain. `Narrowing` and `MatcherVerdict` are exported from `@autometa/core`. A matcher that names a `Narrowing` must have a synchronous `check`.
- 51eddd9f1: A package fixture can bring assertions. `packageFixture(factory, { scope?, assertions: { from, matchers?, facets? } })` puts the matchers (`defineMatcher` values) and facets (`defineFacet` values) of a package on the chain of the node that declares the fixture, and of every node below it, as if each had declared them: `ensure(x).toBeOpen()`, `is.toBeOpen()` and `ensure.takings.today(...)` work with nothing to register in the project. `from` is the package's name and is required. The same fixture brought twice, by the same package or declared with the same value by the node, is one matcher; a different value under the name, or a second package bringing it, is `AM2502`, naming the fixtures. `fixture(...)` and `override(...)` take no `assertions` (a type error, and `AM2502` where types are not checked), and an `override` of a package fixture keeps what the fixture brought. The new type `BringingFixtureDef` is what such a fixture returns. A node's `own.matchers` and `own.facets` hold what it brought as well as what it declared, and `NodeDecl.own.brought` (and `NodeMeta.own.brought`, read by `@autometa/project`'s collector as `TreeNodeMeta.own.brought`) says which fixture brought which names, from which package. A brought facet's need of the node's world (`FacetContext<{ app: { clock: Clock } }>`) is checked where the fixture is declared, as a declared facet's is: a node without it gets a compile error naming the facet. `http` stays a facet name a node cannot declare, and a package fixture may bring it. No package brings anything yet.
- b2c6c0824: A step can declare its table and doc string in its options, and `world.table` and `world.docString` are then typed. The steps environment gains `tableOf` (column types name the runner's own parameter types, so a misspelt name does not compile) and `docStringOf`; `defineTableType`, `defineDocStringType` and the Standard Schema types come from `@autometa/gherkin`, which `@autometa/core` re-exports.

  ```ts
  const { When, tableOf, docStringOf } = runner.steps();

  When(
    "I place these orders",
    async (world) => {
      for (const order of world.table.hashes()) {
        order; // { drink: string; shots: number }
      }
    },
    { table: tableOf({ drink: "string", shots: "int" }) }
  );

  When(
    "I submit this order",
    (world) => world.docString.value, // typed by the schema
    { docString: docStringOf.json(OrderSchema) }
  );
  ```

  `transpose: true` reads a vertical (key/value) table through the same declaration and needs a `table`. `tableOf(...).optional()` and `docStringOf(...).optional()` make `table` / `docString` possibly `undefined`. A step that declares nothing is unchanged, and `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers keep working. The runner now depends on `@autometa/gherkin`.

- 72c70b867: Export `StepHandlerWorld<W, O>`: the world a step's handler receives for the options `O` it declares, with `table` and `docString` typed by those options. A RegExp step's handler, whose overloads do not type its world, annotates it with this type instead of a hand-written `World & { readonly docString: ... }`, and the annotation then matches the table and doc string the step gets. `@autometa/core` re-exports it with the other suite-tree types. Additive: nothing changes at runtime.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/core` and `@autometa/suite-tree`.
- 8b7d92250: Env and `requires` in the suite tree (slice 4). A node declares `env` (a schema, or a function of the parent's handle) and `requires` (a requirement set named in the config, or a list of keys of its env); `world.env` is typed per node, fixtures and hooks see it too, and a secret is not enumerable and is masked in errors, `log` and `attach`. A scenario that does not meet its node's `requires`, or an ancestor's, is skipped with the reason, or failed with AM2525 under `env.onMissing: "fail"`; the process hooks (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`) of a node whose `requires` are not met do not run, and errors in teardown and cleanup are masked too. `defineEnv` and `e` are exported from `@autometa/core`. New codes AM2522, AM2523 and AM2525; AM2501 now covers step packs only.
- f4d60ecee: Fixtures for the suite tree, declaration and resolution (slice 3). A node declares `fixtures({ fixture, override, layers }) { return {...} }`; a plain factory is scenario-scoped, `fixture(factory, { scope })` names `run`, `worker`, `feature` or `scenario`, `override(factory)` keeps the inherited scope and may widen it with `{ scope }` (narrowing is a compile error), and `layers({...}, {...})` (up to four) lets a fixture read the ones in the layers above it. A fixture reads only fixtures of its own scope or a wider one: a type error where the types can see it, and AM2513 when it is read. Creation is lazy, one instance per scope, with teardown in reverse order through `cleanup.add` on the factory's world. `fixture`, `override` and `packageFixture` are exported from `@autometa/core`. New error codes AM2511 to AM2518. Steps, hooks and factories receive the fixtures: `app` holds a node's own, and package fixtures sit at the top of the world. A scenario's fixtures end after its After hooks, a feature's after its AfterFeature hooks, and the worker's and run's when the host ends. BeforeRun, AfterRun, BeforeAll and AfterAll now run, once per process, with a world that holds only the worker's and the run's fixtures (no `state`). AM2505 is retired: nothing emits it any more.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/core` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/core` now builds with TypeScript 5.9.
- 9e97ffafa: State in the suite tree (slice 2). A node declares `state: { createJob: response<CreateJobResponse>("Create Contract Repair"), terminalJob: slot<ContractRepairJob>() }`, and a step or hook reads and writes the slots with property syntax on `world.state` (`state.createJob = ...`, `state.createJob`), typed by the slot. `state.has(name)` asks whether a slot was set. The node exports `state` as handles with `.get()`, `.set(value)` and `.has()`, so a helper that was not handed the world can use the running scenario's slots. Every scenario starts with empty slots on every host, and the world of `BeforeFeature` and `AfterFeature` has no `state`. A node sees its own slots and its ancestors'; a descendant may declare an inherited slot again as the same slot. New errors: `AM2507` (a slot read before anything set it; the message names the slot, a response's phrase, the node and the steps that assign it), `AM2508` (a slot named `has`), `AM2509` (an inherited slot redeclared as another kind of slot, or a response with another phrase) and `AM2510` (state used outside a scenario, or through the handle of a node that does not see the slot). `slot` and `response` no longer stop with `AM2501`, and `@autometa/core` re-exports them. A `response(...)` slot is a slot that carries its phrase; matching `{response}` in step text and naming ledger entries need later work. `@autometa/project`'s conformance project `behaviour/tree-world` gains two scenarios for state.
- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/core`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [9cc83f46c]
- Updated dependencies [3142b5a80]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [4bfdbb6b4]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [6a86815e7]
- Updated dependencies [02eb35989]
- Updated dependencies [3327f48d7]
- Updated dependencies [bfcb86e7c]
- Updated dependencies [e27c175cd]
- Updated dependencies [da9e1d4d7]
- Updated dependencies [0df4fa86b]
- Updated dependencies [01885b12a]
- Updated dependencies [35658de9c]
- Updated dependencies [ea5256e1d]
- Updated dependencies [5e7df2e26]
- Updated dependencies [90da97dfd]
- Updated dependencies [3efe7ec2d]
- Updated dependencies [9cecf3a62]
- Updated dependencies [87415d525]
- Updated dependencies [7fbd41886]
- Updated dependencies [805ddf77d]
- Updated dependencies [8b7d92250]
- Updated dependencies [72786509d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [8782b3eba]
- Updated dependencies [d91497ee8]
- Updated dependencies [af8918108]
- Updated dependencies [f97227269]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [f89d6e706]
- Updated dependencies [3fa9189a2]
- Updated dependencies [6c0c368a1]
- Updated dependencies [53f5350f6]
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
- Updated dependencies [f5f29a25b]
- Updated dependencies [d118451fe]
- Updated dependencies [936a7b32b]
- Updated dependencies [4fe044d3b]
- Updated dependencies [d56664af4]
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
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [974cb1bfa]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [a717edd15]
- Updated dependencies [f20e35063]
- Updated dependencies [4402c7a3b]
- Updated dependencies [31f8873a8]
- Updated dependencies [4c2efd592]
- Updated dependencies [0c7157b45]
- Updated dependencies [7b91bf026]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [e6f38e1b4]
- Updated dependencies [8044e6ac5]
- Updated dependencies [669adeacb]
- Updated dependencies [da5065e59]
- Updated dependencies [5fac76852]
- Updated dependencies [348cccd34]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [9b341eb21]
- Updated dependencies [9b68b80e0]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [52ebafc0b]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [b2c6c0824]
- Updated dependencies [ae247cbec]
- Updated dependencies [ac376fade]
- Updated dependencies [1a59ea2ee]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [76de2ab2d]
- Updated dependencies [d9b5cd372]
- Updated dependencies [72c70b867]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
- Updated dependencies [7a3849cc2]
- Updated dependencies [b4c11870f]
- Updated dependencies [1b016528f]
- Updated dependencies [9a4243fea]
- Updated dependencies [6eec473b8]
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
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/env@0.1.0-rc.0
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/http@2.0.0-rc.7
  - @autometa/bind-decorator@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.9
  - @autometa/config@1.0.0-rc.5
  - @autometa/cucumber-expressions@1.0.0-rc.4
  - @autometa/datetime@1.0.0-rc.4
  - @autometa/dto-builder@1.0.0-rc.4
  - @autometa/errors@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.6
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/injection@1.0.0-rc.3
  - @autometa/phrases@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.7
  - @autometa/status-codes@1.0.0-rc.2
  - @autometa/types@1.0.0-rc.3

## 1.0.0-rc.6

### Patch Changes

- e1eadf54: Fix ESM entry points that failed to load in plain Node: `@autometa/core` re-exported executor types as runtime values, and `@autometa/cli` imported `source-map-support/register` without the `.js` extension.
- Updated dependencies [c49c8c8c]
- Updated dependencies [e1eadf54]
- Updated dependencies [3e86a3ca]
- Updated dependencies [3e86a3ca]
- Updated dependencies [e1eadf54]
- Updated dependencies [88030102]
- Updated dependencies [c76f2fca]
- Updated dependencies [34bca15d]
- Updated dependencies [2b75f8c5]
- Updated dependencies [602da8b4]
- Updated dependencies [f46b07b9]
- Updated dependencies [915b66fb]
- Updated dependencies [2c80e858]
- Updated dependencies [9bdf2b6b]
- Updated dependencies [1548c0c6]
- Updated dependencies [1548c0c6]
- Updated dependencies [9bdf2b6b]
  - @autometa/executor@1.0.0-rc.5
  - @autometa/types@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.8
  - @autometa/config@1.0.0-rc.4
  - @autometa/datetime@1.0.0-rc.3
  - @autometa/dto-builder@1.0.0-rc.3
  - @autometa/assertions@1.0.0-rc.6
  - @autometa/scopes@1.0.0-rc.2
  - @autometa/http@2.0.0-rc.6
  - @autometa/cucumber-expressions@1.0.0-rc.3
  - @autometa/runner@1.0.0-rc.6
  - @autometa/phrases@1.0.0-rc.3

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [a96d0fa7]
- Updated dependencies [fa33083c]
  - @autometa/assertions@1.0.0-rc.5
  - @autometa/cli@1.0.0-rc.7
  - @autometa/http@2.0.0-rc.5
  - @autometa/runner@1.0.0-rc.5

## 1.0.0-rc.4

### Patch Changes

- e5c286b0: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- Updated dependencies [e5c286b0]
  - @autometa/cli@1.0.0-rc.6
  - @autometa/config@1.0.0-rc.3
  - @autometa/executor@1.0.0-rc.4
  - @autometa/runner@1.0.0-rc.4
  - @autometa/assertions@1.0.0-rc.4
  - @autometa/http@2.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- @autometa/executor@1.0.0-rc.3
- @autometa/assertions@1.0.0-rc.3
- @autometa/cli@1.0.0-rc.5
- @autometa/runner@1.0.0-rc.3
- @autometa/http@2.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- 194871e0: Introduce the unified umbrella package `@autometa/core` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/core` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/core` for a simpler DX.

### Patch Changes

- Updated dependencies [680641ec]
- Updated dependencies [1a0eebfa]
- Updated dependencies [1bd3dbe5]
- Updated dependencies [194871e0]
- Updated dependencies [14eebacf]
- Updated dependencies [1bd3dbe5]
  - @autometa/runner@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.4
  - @autometa/http@2.0.0-rc.2
  - @autometa/errors@1.0.0-rc.2
  - @autometa/injection@1.0.0-rc.2
  - @autometa/executor@1.0.0-rc.2
  - @autometa/gherkin@1.0.0-rc.2
  - @autometa/config@1.0.0-rc.2
  - @autometa/cucumber-expressions@1.0.0-rc.2
  - @autometa/datetime@1.0.0-rc.2
  - @autometa/assertions@1.0.0-rc.2
  - @autometa/dto-builder@1.0.0-rc.2
  - @autometa/phrases@1.0.0-rc.2
