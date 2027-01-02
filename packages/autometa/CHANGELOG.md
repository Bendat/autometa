# @autometa/core

## 1.1.0

### Minor Changes

- 584027fe0: `@autometa/http/undici` (and `@autometa/autometa/http/undici`): `createUndiciTransport`, an `HTTPTransport` over
  undici's `request()` on keep-alive connections. It is the fetch transport with undici underneath, so redirects, masking,
  the ledger and transport errors behave the same, at about half the CPU a request. `undici` is an optional peer
  dependency.
- e84a8f2b9: - A module that `modules.discover` finds in a folder with no `node.*` file needs no empty node: it runs on its
  parent's node with no AM2532 warning. `Config.resolve` names such modules in `implicitModules`.
  - `autometa verify` checks the arguments of a step on a group or module with no node, with the parameter types of the
    node it runs on.
  - `autometa --version --verbose` lists the installed version of each Autometa package.
  - `autometaVersion` in the `--json` documents of `list`, `steps`, `verify` and `env check` is the installed
    `@autometa/autometa`'s version, as `--version` prints it.
  - `@autometa/autometa` exports the `Cleanup` type.

### Patch Changes

- Updated dependencies [4c055bf79]
- Updated dependencies [457697bf1]
- Updated dependencies [0fa1bc2d5]
- Updated dependencies [b4167bb62]
- Updated dependencies [0ca1fe204]
- Updated dependencies [584027fe0]
- Updated dependencies [d6abd7fce]
- Updated dependencies [0fa1bc2d5]
- Updated dependencies [a927bf181]
- Updated dependencies [8a67a03c8]
- Updated dependencies [2e01bb326]
- Updated dependencies [ef52d3a64]
- Updated dependencies [75a7b0c4e]
- Updated dependencies [9d2f91eba]
- Updated dependencies [ef52d3a64]
- Updated dependencies [4c89a1a36]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [51892816c]
- Updated dependencies [ef52d3a64]
- Updated dependencies [7a6bde9db]
- Updated dependencies [32123723c]
- Updated dependencies [e84a8f2b9]
  - @autometa/suite-tree@1.1.0
  - @autometa/assertions@1.1.0
  - @autometa/cli@1.2.0
  - @autometa/http@3.0.0
  - @autometa/config@1.2.0
  - @autometa/executor@1.0.2
  - @autometa/project@1.1.0
  - @autometa/scopes@1.1.0
  - @autometa/runner@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [fcb7a4a7b]
- Updated dependencies [aeae55d5c]
- Updated dependencies [6b275fbba]
  - @autometa/cli@1.1.0
  - @autometa/config@1.1.0
  - @autometa/assertions@1.0.1
  - @autometa/cucumber-expressions@1.0.1
  - @autometa/suite-tree@1.0.1
  - @autometa/project@1.0.1
  - @autometa/executor@1.0.1
  - @autometa/http@2.0.1
  - @autometa/runner@1.0.1

## 1.0.0

### Major Changes

- 8db26072e: feat(dto-builder)!: the 1.0 builder: `Builder.of`, `with`, `edit`, `build`

  `@autometa/dto-builder` is replaced, not trimmed. The defaults are one whole valid value, written once as data, and a scenario states what differs:

  ```ts
  import { Builder } from "@autometa/autometa";

  class OrderBuilder extends Builder.of<Order>({
    id: () => nextOrderId(),
    customer: "Ada",
    status: "open",
    lines: [{ sku: "tea", qty: 1 }],
  }) {
    paid() {
      return this.with({ status: "paid" });
    }
    line(sku: string) {
      return this.edit((order) => {
        order.lines.push({ sku, qty: 1 });
      });
    }
  }

  new OrderBuilder().paid().line("scone").build();
  ```

  - `Builder.of<T>(defaults)` returns a class. A missing required field, an unknown field and a wrong value are compile errors. A function default is a supplier that runs once for each builder. `new X(seed)` lays a `Partial<T>` over the defaults.
  - `with(overrides)` replaces fields shallowly. `edit((draft) => ...)` changes a copy in plain JavaScript, with `readonly` removed at every depth. Both return a new builder of the same class, so a subclass keeps its variant methods.
  - `build()` is synchronous and returns plain data, a fresh copy each call.
  - `T` must be plain data (records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives, typed arrays and `DataView` over ordinary buffers, and `Error` with its `cause`): a function-valued field at any depth is a compile error, and one walk refuses anything else at run time, naming the path. `with`, `edit` and `build` are reserved names for a subclass.

  Breaking, with no shim and no deprecation: `DtoBuilder`, `forInterface`, `forClass`, the proxy accessors (`.name("x")`), the array editor, `set`, `update`, `append`, `merge`, `assign`, `attach`, `get`, `derive`, `extend({ methods, validator })`, validators and `skipValidation`, `MaybePromise` builds, `buildSync`, `default`, `defaultSync` and `fromRaw` are removed, and so are the decorators (`DTO.*`, `Property`, `DefaultValueDecorators`, `DtoDecoratorError`), and with them a built class instance. The result is plain data: a suite that wants a class instance or a validated value passes `build()` to its constructor or schema. Importing the package no longer defines `Symbol.metadata`, and the package no longer depends on `@autometa/types`. `AM3201` and `AM3202` are retired, and five codes are new: `AM3203` (the defaults hold a value that cannot be copied), `AM3204` (a seed, override, supplier or edit does), `AM3205` (a subclass declares an instance field) and `AM3206` (a subclass constructor does not pass its argument to `super`), and `AM3207` (the defaults are not one plain object, for instance an array).

  [The builder of 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#the-builder-of-10) maps each old call to its replacement, and [Builder](https://bendat.github.io/autometa/docs/reference/api/dto-builder) is the reference.

- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- bd861d5c4: The root of `@autometa/autometa` exports nothing of HTTP. `HTTP`, `HTTPRequest`, `HTTPResponse`, `HTTPError` and the other HTTP classes, `scenarioExchanges`, `createFetchTransport`, `transformResponse` and their types are imported from `@autometa/http`. `httpClient`, `httpMatchers`, `capturePlugin` and their types (`HttpClient`, `HttpMatchers` and the rest) are imported from `@autometa/http/runner`. The HTTP steps stay in `@autometa/http/steps`. A project that uses HTTP lists `@autometa/http`. `@autometa/autometa/http` is unchanged: it exports the same objects for a project that lists only core.

  Breaking: an `import { HTTP, httpClient } from "@autometa/autometa"` no longer compiles. Move the HTTP names as in the table in the migration guide, and add `@autometa/http` to the project's dependencies.

- 8782b3eba: `defineFacet`, `ensure.not.<facet>` and `ctx.world`: a facet is declared with `defineFacet((ctx) => ({ ...methods }))`, the only way to declare one, and `@autometa/autometa` exports `defineFacet` and the `FacetContext` type.

  - `ensure.<facet>` is the factory's result with `isNot: false` and `ensure.not.<facet>` its result with `isNot: true`. The context's `ensure` is this world's own (it follows the node's mode, so a soft node collects), and under `not` it is already negated (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own. `ensure.always` is never negated, for a precondition. The factory runs lazily, once for each world and polarity. `Ensure<M, Fa>` gains `not`.
  - `ctx.world` is the world `ensure` belongs to: the running step's or hook's. The facet types it by annotating the context with what it needs, `defineFacet(({ world }: FacetContext<{ app: { client: Client } }>) => ...)`, without naming the suite's own world (which would be a circular initializer for a facet declared on the root). The node that declares the facet is checked against the need, as a step pack's `need<T>()` is: where it does not provide it, using `ensure.<facet>` is a compile error that names the facet and what is missing. With no annotation `world` is `{}`.
  - `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` cannot be facet names (compile error, and AM2502).

  **Breaking:** a plain object in `assertions.facets` is refused with AM2502 and a message that says to wrap it in `defineFacet`. A facet's `...Not` method is replaced by `ensure.not.<facet>`, and a facet that read the running world through `node.current()` reads `ctx.world` instead. The refusal is marked `major` for `@autometa/suite-tree` as the repository does for a deliberate break of that package (its version is `0.0.0` and it is internal); `@autometa/autometa` gains exports and is `minor`.

- b0c03b209: Removes `@autometa/phrases`, `@autometa/datetime`, `@autometa/bind-decorator` and `@autometa/asserters` from 1.0.

  The first three were re-exported by `@autometa/autometa`, and `asserters` served only `datetime` and `phrases`. 1.0 teaches none of them, so `@autometa/autometa` no longer exports what they exported (`Dates`, `Time`, `convertPhrase`, `Bind` and the rest of their names from the root) and the `@autometa/autometa/phrases`, `@autometa/autometa/datetime` and `@autometa/autometa/bind` subpaths are gone. The packages stay on npm at their last versions; a project that lists one keeps installing it.

  [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use instead of each, with before and after examples: a plain function or a parameter type for phrases, `Date` or your date library with `toBeWithin`, `toBeBefore` and `toBeAfter` on `ensure` for dates, an arrow-function property for `@Bind`, and `ensure` for the asserters.

  `@autometa/http` only has a doc comment reworded: `statusCodeParam` no longer names `@autometa/phrases` as its origin.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/autometa`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 4705c95d1: `defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
- 10efd1bcd: The axios transport is no longer shipped. `createAxiosTransport` and the `AxiosLike`, `AxiosRequestConfigLike` and `AxiosResponseLike` types are removed from `@autometa/http`, and so from the `@autometa/autometa/http` mirror. The fetch transport is the only one that ships, and `@autometa/http` no longer depends on axios for anything it ships. The axios transport is a recipe: its code is in the HTTP client reference under Transports, to copy into a project that wants an existing axios instance or Node stream semantics.

  Breaking: an `import { createAxiosTransport } from "@autometa/http"` (or from `@autometa/autometa`) no longer compiles. Copy the recipe into the project, import it from there, and pass the same axios instance as before.

- c6ea7e490: A response body is read by its `Content-Type`, as the web does (D-163), and never by trying JSON first. A JSON type (`application/json` and any `+json` type, such as `application/problem+json`) is parsed. `text/*` and XML (`application/xml`, any `+xml` type) are a string, decoded by the `charset` parameter (`latin1`, `iso-8859-1` and the other labels the runtime knows; UTF-8 when there is none). Any other type (`image/png`, `application/pdf`, `application/octet-stream`) is a `Uint8Array`. A `204`, `205` or `304`, a response to `HEAD` and an empty body are `undefined`. A response with no `Content-Type` is a string when its bytes are valid UTF-8 and bytes when they are not, and is never taken for JSON, so a server that omits the header does not get its `"123"` turned into a number. Before, a text `123` became the number `123`, an HTML `502` page threw a JSON parse error, and a binary body became a garbled string.

  Breaking: `allowPlainText(...)` and `sharedAllowPlainText(...)` are removed, with the `allowPlainText` of `MetaConfig` and of `SchemaConfig`. A text response is always readable, so delete the call. A body that says it is JSON and is not fails, on a success status (2xx), with the new `AM4110`, which shows the status, the content type and the start of the body (500 characters, with `.secret()` values masked), as `HTTPBodyError` with `status`, `contentType` and `excerpt`. On any other status the body stays text (decoded by its charset) and the status handling runs on it, so a proxy's HTML `502` that kept `application/json` is a `502`: refused by `throwOnServerError`, retried by the default 5xx rule, with the page in `response.data`. A text body whose `charset` the runtime cannot decode fails with the new `AM4111`. `transformResponse` is now `transformResponse(data, { status, method, headers, parseAs })`, where it was `transformResponse(allowPlainText, data)`.

  Add `.parseAs("json" | "text" | "bytes")` and `.sharedParseAs(kind)`, the explicit override for a server that sends the wrong type: the request reads its body as that kind whatever the `Content-Type` says, and never guesses. `.parseAs(null)` goes back to reading by the type. A JSON body sent as `text/plain` is now `.parseAs("json")`, not a silent parse.

  The fetch transport reads the body as bytes (`arrayBuffer()`, with `text()` as the fallback for a response that has none), so an image is not garbled and a `latin1` page is decoded as `latin1`. A transport of your own may still hand over a decoded string or an object it parsed itself: a string is taken as the text, and an object as the parsed body. The axios recipe in the reference asks axios for bytes (`responseType: "arraybuffer"`), because axios otherwise parses JSON itself and turns a text `123` into a number; copy the new recipe.

  A typed response keeps its types. A schema that fails on a body that is not JSON now says what arrived (`text (text/html)`, `3 bytes of image/png`) and how to read it, in `HTTPSchemaValidationError`, where it said only that validation failed. The HTTP steps (`the response matches:` and `contains:`, and the mapped `matches` and `contains`) fail with the same words when a JSON payload meets text or bytes, instead of a diff of a string against an object. A failure and the `capture` rendering show a binary response body as its size and type (`3 bytes of image/png`), never as text.

  `@autometa/autometa` re-exports `@autometa/http`, so its surface changes with it: `HTTPBodyError`, `BodyKind`, `ContentType` and `ResponseBodyContext` are new exports, and `transformResponse` has the new signature.

- 28c6f7ae8: `httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/autometa`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

  `toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

  `toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

  A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

  `ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- a9d0fde20: A key that a step's, hook's or fixture's options do not have, or that a `defineParameterType` or `defineMatcher` definition does not take, is refused with AM2502 where it is written, with the nearest known key and the list of the ones the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit. A hook's `tags` must be a string and its `order` a finite number. In TypeScript, a hook's options are checked key by key as a step's are, so an extra key in a variable or a spread is a compile error too (`CheckHookOptions`). The unknown-slot, unknown-key and unknown-option errors that existed now suggest the nearest name. **Breaking:** a project that passed a key the call does not take stops at load with exit code 3; remove the key or fix its spelling.
- 68db3062d: Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
- 9b68b80e0: Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

  - `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
  - `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
  - `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
  - `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
  - `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

  `ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.

- 7c36d9be7: `getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.
- 0454d5ee0: `@autometa/autometa/runner` re-exports `@autometa/runner`, which no longer has the RC builder (`CucumberRunner`, `createRunnerBuilder`, the decorator and global runners). Write the project as a suite tree. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- c1623fcba: `@autometa/core` is now `@autometa/autometa`, the one package a project installs and imports from (with the host package of its runner). It is the same code and the same `autometa` command; replace `@autometa/core` with `@autometa/autometa` in `package.json` and in imports. `@autometa/core` is replaced by this package, is not published again, and its last release is deprecated on npm with a pointer here.

  The root now exports everything `@autometa/http` and `@autometa/http/runner` export (`HTTP`, `HTTPError`, `httpClient`, `httpMatchers`, `capturePlugin` and the rest), so a project no longer lists `@autometa/http`. `@autometa/status-codes` and `@autometa/http` both export a type called `StatusCode`: the root keeps the status-codes one and exports the HTTP one as `HttpStatusCode`.

  New subpaths, each the whole of one package: `@autometa/autometa/http/steps`, `/env`, `/openapi`, `/openapi/generate`, `/openapi/runner` and `/events`. The existing subpaths stay, `/http` among them. `@autometa/openapi` and `@autometa/events` are now dependencies of the package.

- 7947b8a49: A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, a `Proxy`, bytes that are not extensible, and bytes that do not own their whole buffer. Every `Date` in the value is frozen. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

  **Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

  `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

  `@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.

- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

- 8344526ba: `current()` is refused while a fixture's factory runs (AM2502), in the factory or in a helper it calls. It returned the world of whichever step read the fixture first, so a worker-scoped fixture could keep a scenario's fixture, register its cleanup on that scenario and take that step's `signal`, and a fixture could read past its own layer. **Breaking:** a factory that called `current()`, or a helper that does, now throws: use the world the factory is handed and pass it on (`db: (world) => openDb(world)`). A state handle (`cafe.state.order.get()`, a pack's handle) called in the factory of a worker, run or feature fixture is AM2510, as the factory's own `state` is; it read the running scenario's state. A method of a fixture's value that a step calls later is not affected.
- 933181947: A node's `current()` answers a step or hook of that node or of a node below it, while that step runs. **Breaking:** called while a step of another node runs (a sibling's, or an inherited step of the root in the node's own feature), it throws AM2502; it returned that step's world under the node's type, where the node's own fixtures read `undefined`. Call the `current()` of the node that declares the step, or the root's. Called after its step ended (a promise nobody awaited, a timer, a listener on something a fixture opened), it throws AM2502; it returned the ended step's world, which for a listener on a worker-scoped fixture was another scenario's. A cleanup a step registered is not affected.
- 62eb419f0: The world has `ready(name)`: the awaited read of a fixture, for code the step's own text does not show (a helper that calls `current()`, a page object, a handler behind a wrapper). It creates the fixture if nothing has, waits for an asynchronous factory and resolves with the value `app.name` reads. **Breaking:** `ready` is a built-in name of the world, so a fixture called `ready` is AM2511 and a compile error: rename it. AM2517's message names `ready`. What a step waits for is now stated as a rule (the fixtures its own text reads as a property or a destructured key); a fixture built because its name appeared in a string or a comment was never promised and is not.
- 2397a8d26: A world has the members its type has. `scenario`, `attach` and `skip` are on a scenario's worlds only, and no fixture's world has `step`, `table` or `docString`. A worker-scoped fixture's world had `scenario` and `step` of whichever step read it first, and its `skip` acted on that step's scenario. **Breaking** only for code that is not type-checked: a hook or fixture of feature scope or wider that read one of them, or a scenario fixture that read `step`, `table` or `docString`, now reads `undefined`. The types are unchanged.

### Minor Changes

- 84298e057: `assertionChecks`: the built-in matchers that compare values, as pure functions that return the verdict
  a `defineMatcher` check returns (`pass`, `message(negated)`, `actual`, `expected`). A domain matcher can
  `return assertionChecks.toMatchTable(actual, rows)` and fail with the built-in's message and diff. The
  built-in matchers run on the same functions, with unchanged output.
- 2400eb6a4: The world's `attach` takes an optional third argument, `attach(name, data, { mediaType?, fileName? })`. `mediaType` sets the media type the attachment is stored as, and `fileName` is the name a reporter saves it under.

  Without `mediaType`, a text or bytes attachment whose name ends in a known extension takes that extension's media type: `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.json`, `.html`, `.xml`, `.csv`, `.txt`/`.log` and `.zip`. So `attach("failure-12.png", screenshot)` is `image/png` where it was `application/octet-stream`; this is a fix. Objects are still JSON whatever the name says. `AttachOptions` is exported from `@autometa/autometa` as well.

- 9088798f6: Fixtures can be classes with declared dependencies. `provide(Class)` declares a class as a fixture, with its dependencies as `static deps = [Till, http] as const`: the compiler checks the list against the constructor's parameters, and the class is built when something reads it, after its dependencies are built and awaited. `init()` is awaited before the instance is readable, and `dispose()` or `[Symbol.asyncDispose]()` runs when the scope ends. A class may have a `static create(...deps)`, called instead of `new` and awaited, so an instance that needs an async step is built whole. `provide.factory(fn, { deps })` is the same for a function, `named(node, "http")` and `token<T>("name")` name a fixture or a world member as a dependency, `Provided<typeof token>` is the type a token stands for, and `@injectable({ deps, scope })` and `@inject(dep) accessor` are optional standard decorators. Scopes, laziness and teardown order are the fixture engine's own, and the closure forms (`fixture`, `override`, plain factories) are unchanged.

  `@autometa/project` reads the suite tree's registry at version 2, which the suite tree now keeps (a node that `provide` declares carries the fixtures its deps resolved to). A suite tree and a project from releases that were not published together are reported as AM1021.

- 18421bcad: Re-export `is`, `EnsureAggregateError`, `SoftFailure`, `SoftChain`, `EnsureStatics`, `Matcher`, `DeepExpected` and `DeepPartialExpected` from `@autometa/autometa` (the whole assertions package is also available from `@autometa/autometa/assert`).
- d30c3f7f4: Re-export the argument types of the new `ensure` collection, string and date matchers from `@autometa/autometa`: `ContainOptions`, `DateLike`, `DateTolerance`, `LengthRange`, `LineExpectation`, `SatisfyAnyCheck` and `SatisfyCheck`.
- 98dde2613: Re-export `EventuallyError`, `UnawaitedAssertionError`, `EventuallyChain`, `EventuallyOptions` and `ResolvesChain` from `@autometa/autometa`.
- 3fa9189a2: `httpClient`, `capturePlugin` and `scenarioExchanges` are exported from `@autometa/autometa` (and `@autometa/autometa/http`), with the `HttpClient`, `HttpClientOptions` and `CaptureOptions` types, so a project that uses core has the HTTP client as a suite tree fixture without installing anything else. `@autometa/env` is now a dependency of core, next to the suite tree. The error classes `HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError` and `HTTPPollTimeoutError` are now exported as values (they were types only), so `instanceof` works with an import from core.
- 60f351787: `RunInfo` and `Unique`, the types of the world's `run` and `unique`, are exported from `@autometa/autometa` (they were only in `@autometa/suite-tree`), so `import type { RunInfo, Unique } from "@autometa/autometa"`, as the unique test data guide writes it, compiles. A test keeps every name of the package's suite-tree module exported from its root.
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 6748714df: A message sent or read through an envelope is shown decoded, and masked inside the envelope.

  - A failed HTTP step and the `capture` attachment show `message (pubsub-push): …` and its attributes before the wire
    body. A check that reads a message in a response shows that one too.
  - Declared secrets and masked fields are masked inside an envelope's data and attributes: in failures, the `capture`
    attachment and the request and response an `HTTPError` holds. A wire body that cannot be written without the value is
    withheld. What is sent and received is unchanged.
  - Base64 under a `data` or `data_base64` member of any recorded body is masked inside and encoded again when it holds
    something to mask.
  - `.message(...)` reads the payload and attributes when the request is sent, as `.data(...)` reads its object, for
    every envelope: a change made to them before the send is now part of a Pub/Sub push too. `request.message` is a
    copy of exactly what was sent, not the object you passed.

- 3011f3c48: HTTP steps send and check "the message" inside an envelope (Pub/Sub push, CloudEvents, your own).

  - Technical steps: `httpSteps.with({ envelope })`, then `Given the message is:`, `the message is the file {string}`
    (and `... with:`), `the message attributes are:`, and `Then the message at {string} matches:` / `contains:`,
    `the response message matches:` / `contains:`, `the message attributes at {string} contain:`. Without an envelope they
    fail with `AM4508`.
  - Mapped steps: `envelope` on the config or an action, `message` and `attributes` beside `body`, and `message: true` or
    `{ at }` on a check, with `ctx.message` in `check`.

  The new step texts are part of `httpSteps`, so a step of your own with the same text is now ambiguous with it.

- 453a5449e: Envelopes: send and read the layers of a message delivered over HTTP. `@autometa/http/envelopes` (and `@autometa/autometa/http/envelopes`) exports `defineEnvelope`, `nest`, `pubsubPush`, `cloudEvents.structured`, `cloudEvents.binary`, `debezium` and `EnvelopeError`. An envelope is a name with `wrap(message)`, which gives the body and headers of one layer, and `unwrap(delivery)`, which reads them back. `nest(outer, inner)` composes two: `nest(pubsubPush({ subscription }), debezium())` is a Debezium change event inside a Pub/Sub push, and a binary CloudEvent around a Pub/Sub push is what Eventarc delivers.

  `HTTP.message(envelope, message)` derives a client that sends the message as the envelope writes it, and keeps the readable message on the request as `request.message`.

  `unwrap` also gives what a layer carries besides the payload in `context` (a CloudEvent's `type`, `source` and `subject`, a Pub/Sub message's `subscription`), and `wrap` reads it, so one message can set its event type.

  An `unwrap` of a delivery that is not the envelope's shape, and a `wrap` of a message the envelope cannot carry, fail with the new `AM4509`, which names the envelope, what it expected and what it found. Adds the how-to "Test an event consumer", the envelopes API reference and a section in the HTTP client reference.

- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- 194871e06: Introduce the unified umbrella package `@autometa/autometa` that re-exports user-facing APIs and exposes the `autometa` CLI. Migrate example projects to use `@autometa/autometa` subpaths to simplify installation and imports.

  Internal fixes:

  - Remove TypeScript `declare` fields in `@autometa/injection` and `@autometa/errors` to improve compatibility with certain transpilers.
  - Convert several `@autometa/executor` re-exports to type-only to avoid runtime export issues under various transforms.

  Example improvements:

  - Playwright example now uses ESNext/Bundler module resolution and exports a fully-typed `ensure` facade with domain plugins (response/json/recipes/order/runtime) to fix `ensure.response` typing.
  - Parameter types updated to avoid `unknown` on region expectations.

  No breaking API changes to existing packages, but consumers are encouraged to adopt `@autometa/autometa` for a simpler DX.

- 5faaab289: A matcher's verdict may carry `actual` and `expected`. When a check returns them, a failure prints `Received:` and `Expected:` from those, instead of the whole subject, so a matcher on a large or sensitive subject (an HTTP response with its request's headers) never prints it. A check that returns neither fails as before. `defineMatcher` takes a third type parameter, `Narrowing` (default `never`, so existing matchers are unchanged), for a matcher that proves something about its subject: on a hard, positive chain the subject is narrowed after it passes, under `.not` and on a soft chain it is not, and the node's own matchers stay on the narrowed chain. `Narrowing` and `MatcherVerdict` are exported from `@autometa/autometa`. A matcher that names a `Narrowing` must have a synchronous `check`.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 51eddd9f1: A package fixture can bring assertions. `packageFixture(factory, { scope?, assertions: { from, matchers?, facets? } })` puts the matchers (`defineMatcher` values) and facets (`defineFacet` values) of a package on the chain of the node that declares the fixture, and of every node below it, as if each had declared them: `ensure(x).toBeOpen()`, `is.toBeOpen()` and `ensure.takings.today(...)` work with nothing to register in the project. `from` is the package's name and is required. The same fixture brought twice, by the same package or declared with the same value by the node, is one matcher; a different value under the name, or a second package bringing it, is `AM2502`, naming the fixtures. `fixture(...)` and `override(...)` take no `assertions` (a type error, and `AM2502` where types are not checked), and an `override` of a package fixture keeps what the fixture brought. The new type `BringingFixtureDef` is what such a fixture returns. A node's `own.matchers` and `own.facets` hold what it brought as well as what it declared, and `NodeDecl.own.brought` (and `NodeMeta.own.brought`, read by `@autometa/project`'s collector as `TreeNodeMeta.own.brought`) says which fixture brought which names, from which package. A brought facet's need of the node's world (`FacetContext<{ app: { clock: Clock } }>`) is checked where the fixture is declared, as a declared facet's is: a node without it gets a compile error naming the facet. `http` stays a facet name a node cannot declare, and a package fixture may bring it. No package brings anything yet.
- b728d0f03: `projectRoot()` and `fromProject(...segments)` give a step file, a hook or a step the project's folder, the one that holds `autometa.config.ts`, on the standalone runtime, Vitest, Jest and Playwright, whatever folder the command was started from. Autometa already recorded the folder before it imports a project's step files; these two functions read it, so a file that needs `data/menu.json` no longer walks up from `process.cwd()` or guesses with `__dirname` (undefined under Playwright, a cache folder on the standalone runtime) or `import.meta.url` (a syntax error under Jest). `fromProject` resolves its segments against the folder with `path.resolve`. Both are exported from `@autometa/autometa`, and from `@autometa/project` and `@autometa/project/runtime`. Called before a run has recorded the folder, they throw the new diagnostic AM1111, which says to call them during a run.
- b2c6c0824: A step can declare its table and doc string in its options, and `world.table` and `world.docString` are then typed. The steps environment gains `tableOf` (column types name the runner's own parameter types, so a misspelt name does not compile) and `docStringOf`; `defineTableType`, `defineDocStringType` and the Standard Schema types come from `@autometa/gherkin`, which `@autometa/autometa` re-exports.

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

- 72c70b867: Export `StepHandlerWorld<W, O>`: the world a step's handler receives for the options `O` it declares, with `table` and `docString` typed by those options. A RegExp step's handler, whose overloads do not type its world, annotates it with this type instead of a hand-written `World & { readonly docString: ... }`, and the annotation then matches the table and doc string the step gets. `@autometa/autometa` re-exports it with the other suite-tree types. Additive: nothing changes at runtime.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
- 8b7d92250: Env and `requires` in the suite tree (slice 4). A node declares `env` (a schema, or a function of the parent's handle) and `requires` (a requirement set named in the config, or a list of keys of its env); `world.env` is typed per node, fixtures and hooks see it too, and a secret is not enumerable and is masked in errors, `log` and `attach`. A scenario that does not meet its node's `requires`, or an ancestor's, is skipped with the reason, or failed with AM2525 under `env.onMissing: "fail"`; the process hooks (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`) of a node whose `requires` are not met do not run, and errors in teardown and cleanup are masked too. `defineEnv` and `e` are exported from `@autometa/autometa`. New codes AM2522, AM2523 and AM2525; AM2501 now covers step packs only.
- f4d60ecee: Fixtures for the suite tree, declaration and resolution (slice 3). A node declares `fixtures({ fixture, override, layers }) { return {...} }`; a plain factory is scenario-scoped, `fixture(factory, { scope })` names `run`, `worker`, `feature` or `scenario`, `override(factory)` keeps the inherited scope and may widen it with `{ scope }` (narrowing is a compile error), and `layers({...}, {...})` (up to four) lets a fixture read the ones in the layers above it. A fixture reads only fixtures of its own scope or a wider one: a type error where the types can see it, and AM2513 when it is read. Creation is lazy, one instance per scope, with teardown in reverse order through `cleanup.add` on the factory's world. `fixture`, `override` and `packageFixture` are exported from `@autometa/autometa`. New error codes AM2511 to AM2518. Steps, hooks and factories receive the fixtures: `app` holds a node's own, and package fixtures sit at the top of the world. A scenario's fixtures end after its After hooks, a feature's after its AfterFeature hooks, and the worker's and run's when the host ends. BeforeRun, AfterRun, BeforeAll and AfterAll now run, once per process, with a world that holds only the worker's and the run's fixtures (no `state`). AM2505 is retired: nothing emits it any more.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- 9e97ffafa: State in the suite tree (slice 2). A node declares `state: { createJob: response<CreateJobResponse>("Create Refund"), terminalJob: slot<RefundJob>() }`, and a step or hook reads and writes the slots with property syntax on `world.state` (`state.createJob = ...`, `state.createJob`), typed by the slot. `state.has(name)` asks whether a slot was set. The node exports `state` as handles with `.get()`, `.set(value)` and `.has()`, so a helper that was not handed the world can use the running scenario's slots. Every scenario starts with empty slots on every host, and the world of `BeforeFeature` and `AfterFeature` has no `state`. A node sees its own slots and its ancestors'; a descendant may declare an inherited slot again as the same slot. New errors: `AM2507` (a slot read before anything set it; the message names the slot, a response's phrase, the node and the steps that assign it), `AM2508` (a slot named `has`), `AM2509` (an inherited slot redeclared as another kind of slot, or a response with another phrase) and `AM2510` (state used outside a scenario, or through the handle of a node that does not see the slot). `slot` and `response` no longer stop with `AM2501`, and `@autometa/autometa` re-exports them. A `response(...)` slot is a slot that carries its phrase; matching `{response}` in step text and naming ledger entries need later work. `@autometa/project`'s conformance project `behaviour/tree-world` gains two scenarios for state.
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

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- e1eadf54d: Fix ESM entry points that failed to load in plain Node: `@autometa/autometa` re-exported executor types as runtime values, and `@autometa/cli` imported `source-map-support/register` without the `.js` extension.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- e5c286b09: Add configurable directory-based scoping for hoisted feature files (while keeping `@scope(...)` as an override), and improve runner filtering behaviour when using native Vitest.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- d3ebfbd98: The `autometa` command has one entry point. `@autometa/cli` exports `runCli`, the function its bin runs, and the bin in `@autometa/autometa` calls it, so the two no longer differ. A usage error (an unknown option, a missing argument) run through `@autometa/autometa` now exits with code 2 and prints its message once; it exited 1 and printed the message twice.
- 9248b0ddb: fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

  - `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi` when the project has `@autometa/autometa` installed (so a project with only that and a host package can compile and run it), and from `@autometa/openapi` otherwise, so a project that installs `@autometa/cli` and `@autometa/openapi` keeps working. `--check` makes the same choice. `generateOpenapi` and `runGenerateOpenapi` take a `runtimeImport` option for the package the files import from; with none they write `@autometa/openapi`, so standalone use is unchanged. Only folders generated in a project that has `@autometa/autometa` change: regenerate with `autometa generate openapi`, which rewrites the two import lines (`--check` reports the files as changed until you do).
  - `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
  - `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.

- c55005fae: `@autometa/autometa`, `@autometa/cli` and `@autometa/types` now ship a README. The package page on npm shows what each package is, how to install it, a minimal feature, step and config taken from the Quick start, the commands of the `autometa` command, and links to the docs site.
- Updated dependencies [c49c8c8c0]
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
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
- Updated dependencies [2400eb6a4]
- Updated dependencies [680641ec0]
- Updated dependencies [8db26072e]
- Updated dependencies [9cc83f46c]
- Updated dependencies [3142b5a80]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [e1eadf54d]
- Updated dependencies [9088798f6]
- Updated dependencies [3c7dc2cb9]
- Updated dependencies [4bfdbb6b4]
- Updated dependencies [1a0eebfaa]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [3e86a3ca6]
- Updated dependencies [6a86815e7]
- Updated dependencies [02eb35989]
- Updated dependencies [3327f48d7]
- Updated dependencies [9944e94ac]
- Updated dependencies [bfcb86e7c]
- Updated dependencies [e27c175cd]
- Updated dependencies [da9e1d4d7]
- Updated dependencies [0df4fa86b]
- Updated dependencies [b6538bcf7]
- Updated dependencies [01885b12a]
- Updated dependencies [91e218894]
- Updated dependencies [35658de9c]
- Updated dependencies [ea5256e1d]
- Updated dependencies [5e7df2e26]
- Updated dependencies [90da97dfd]
- Updated dependencies [3efe7ec2d]
- Updated dependencies [9cecf3a62]
- Updated dependencies [87415d525]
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
- Updated dependencies [e1eadf54d]
- Updated dependencies [7b863ac9b]
- Updated dependencies [3f1edff89]
- Updated dependencies [051d8e0bb]
- Updated dependencies [8782b3eba]
- Updated dependencies [d91497ee8]
- Updated dependencies [3e1d421eb]
- Updated dependencies [15e4d84f5]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [15e4d84f5]
- Updated dependencies [faa0ba0ff]
- Updated dependencies [0c8261b34]
- Updated dependencies [897d8a142]
- Updated dependencies [8ededb1ed]
- Updated dependencies [b0c03b209]
- Updated dependencies [c76f2fcad]
- Updated dependencies [1dde2163b]
- Updated dependencies [a96d0fa71]
- Updated dependencies [34bca15d1]
- Updated dependencies [f14a16091]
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
- Updated dependencies [b2f8347fe]
- Updated dependencies [77b6b5166]
- Updated dependencies [d00f39bee]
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
- Updated dependencies [e5f6e57b2]
- Updated dependencies [99c5a2a6d]
- Updated dependencies [194871e06]
- Updated dependencies [2c80e858e]
- Updated dependencies [c474033c3]
- Updated dependencies [1b8169786]
- Updated dependencies [545d248db]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [9bdf2b6b4]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [974cb1bfa]
- Updated dependencies [e4553c6e4]
- Updated dependencies [68e4c4abb]
- Updated dependencies [e33352c35]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [d5f63bf24]
- Updated dependencies [d3ebfbd98]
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
- Updated dependencies [7b91bf026]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [c55005fae]
- Updated dependencies [8044e6ac5]
- Updated dependencies [521a6576d]
- Updated dependencies [669adeacb]
- Updated dependencies [83dceff75]
- Updated dependencies [292611ecc]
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
- Updated dependencies [a63c47343]
- Updated dependencies [4e4a48eac]
- Updated dependencies [8e66873a4]
- Updated dependencies [358fde4db]
- Updated dependencies [c341ae79b]
- Updated dependencies [a17067b94]
- Updated dependencies [7b7a19866]
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [0a8b76869]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [9b68b80e0]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [ee88fce32]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [35e32a93c]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [14eebacf5]
- Updated dependencies [1548c0c66]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [1548c0c66]
- Updated dependencies [443b009ac]
- Updated dependencies [b2c6c0824]
- Updated dependencies [dc81f1cfa]
- Updated dependencies [fa33083cc]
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
- Updated dependencies [ef4b3973f]
- Updated dependencies [d771b31ed]
- Updated dependencies [76de2ab2d]
- Updated dependencies [d9b5cd372]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [dea0b0df3]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [72c70b867]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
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
  - @autometa/dto-builder@1.0.0
  - @autometa/cli@1.0.0
  - @autometa/config@1.0.0
  - @autometa/project@1.0.0
  - @autometa/assertions@1.0.0
  - @autometa/suite-tree@1.0.0
  - @autometa/http@2.0.0
  - @autometa/env@1.0.0
  - @autometa/runner@1.0.0
  - @autometa/scopes@1.0.0
  - @autometa/cucumber-expressions@1.0.0
  - @autometa/errors@1.0.0
  - @autometa/gherkin@1.0.0
  - @autometa/injection@1.0.0
  - @autometa/openapi@1.0.0
  - @autometa/status-codes@1.0.0
  - @autometa/types@1.0.0

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [201ccf8f0]
- Updated dependencies [373439e50]
  - @autometa/assertions@1.0.0-rc.9
  - @autometa/http@2.0.0-rc.9
  - @autometa/suite-tree@1.0.0-rc.2
  - @autometa/cli@1.0.0-rc.11

## 1.0.0-rc.8

### Minor Changes

- 84298e057: `assertionChecks`: the built-in matchers that compare values, as pure functions that return the verdict
  a `defineMatcher` check returns (`pass`, `message(negated)`, `actual`, `expected`). A domain matcher can
  `return assertionChecks.toMatchTable(actual, rows)` and fail with the built-in's message and diff. The
  built-in matchers run on the same functions, with unchanged output.
- de7f60efe: `unique` is on every world from worker scope down, not only a scenario's: `BeforeAll`, `BeforeFeature`, `BeforeRule` and their `After` hooks, and worker- and feature-scoped fixtures, so a fixture that seeds data once per feature can mint collision-free ids.

  - A name is stable for the lifetime of the world it was asked on: `unique.int("order")` on a feature's world is one value all feature long, on a worker's all worker long.
  - Each scope has its own names; a scenario's `unique.id("order")` is not its feature's.
  - Values are unique across the run, scopes and workers. A run-scoped fixture and `BeforeRun` have no `unique`.

### Patch Changes

- Updated dependencies [84298e057]
- Updated dependencies [fac10ff17]
- Updated dependencies [de7f60efe]
  - @autometa/assertions@1.0.0-rc.8
  - @autometa/http@2.0.0-rc.8
  - @autometa/suite-tree@1.0.0-rc.1
  - @autometa/cli@1.0.0-rc.10

## 1.0.0-rc.7

### Major Changes

- 8db26072e: feat(dto-builder)!: the 1.0 builder: `Builder.of`, `with`, `edit`, `build`

  `@autometa/dto-builder` is replaced, not trimmed. The defaults are one whole valid value, written once as data, and a scenario states what differs:

  ```ts
  import { Builder } from "@autometa/autometa";

  class OrderBuilder extends Builder.of<Order>({
    id: () => nextOrderId(),
    customer: "Ada",
    status: "open",
    lines: [{ sku: "tea", qty: 1 }],
  }) {
    paid() {
      return this.with({ status: "paid" });
    }
    line(sku: string) {
      return this.edit((order) => {
        order.lines.push({ sku, qty: 1 });
      });
    }
  }

  new OrderBuilder().paid().line("scone").build();
  ```

  - `Builder.of<T>(defaults)` returns a class. A missing required field, an unknown field and a wrong value are compile errors. A function default is a supplier that runs once for each builder. `new X(seed)` lays a `Partial<T>` over the defaults.
  - `with(overrides)` replaces fields shallowly. `edit((draft) => ...)` changes a copy in plain JavaScript, with `readonly` removed at every depth. Both return a new builder of the same class, so a subclass keeps its variant methods.
  - `build()` is synchronous and returns plain data, a fresh copy each call.
  - `T` must be plain data (records, arrays, `Map`, `Set`, `Date`, `RegExp`, primitives, typed arrays and `DataView` over ordinary buffers, and `Error` with its `cause`): a function-valued field at any depth is a compile error, and one walk refuses anything else at run time, naming the path. `with`, `edit` and `build` are reserved names for a subclass.

  Breaking, with no shim and no deprecation: `DtoBuilder`, `forInterface`, `forClass`, the proxy accessors (`.name("x")`), the array editor, `set`, `update`, `append`, `merge`, `assign`, `attach`, `get`, `derive`, `extend({ methods, validator })`, validators and `skipValidation`, `MaybePromise` builds, `buildSync`, `default`, `defaultSync` and `fromRaw` are removed, and so are the decorators (`DTO.*`, `Property`, `DefaultValueDecorators`, `DtoDecoratorError`), and with them a built class instance. The result is plain data: a suite that wants a class instance or a validated value passes `build()` to its constructor or schema. Importing the package no longer defines `Symbol.metadata`, and the package no longer depends on `@autometa/types`. `AM3201` and `AM3202` are retired, and five codes are new: `AM3203` (the defaults hold a value that cannot be copied), `AM3204` (a seed, override, supplier or edit does), `AM3205` (a subclass declares an instance field) and `AM3206` (a subclass constructor does not pass its argument to `super`), and `AM3207` (the defaults are not one plain object, for instance an array).

  [The builder of 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#the-builder-of-10) maps each old call to its replacement, and [Builder](https://bendat.github.io/autometa/docs/reference/api/dto-builder) is the reference.

- 805ddf77d: A plain `ensure(...)` whose failure is collected (inside `ensure.all`, or on a node with `assertions: { mode: "soft" }`) is still a hard chain: its first failed check ends that chain. What is chained after the failed check does not run, and reading `.value` from it throws the failure, so a narrowed `.value` is never read after a check that failed. The step or block goes on at the next statement. Before, the rest of the chain ran and `.value` returned the subject. To report every check of one chain, use `ensure.soft(subject)` or one statement per check.
- bd861d5c4: The root of `@autometa/autometa` exports nothing of HTTP. `HTTP`, `HTTPRequest`, `HTTPResponse`, `HTTPError` and the other HTTP classes, `scenarioExchanges`, `createFetchTransport`, `transformResponse` and their types are imported from `@autometa/http`. `httpClient`, `httpMatchers`, `capturePlugin` and their types (`HttpClient`, `HttpMatchers` and the rest) are imported from `@autometa/http/runner`. The HTTP steps stay in `@autometa/http/steps`. A project that uses HTTP lists `@autometa/http`. `@autometa/autometa/http` is unchanged: it exports the same objects for a project that lists only core.

  Breaking: an `import { HTTP, httpClient } from "@autometa/autometa"` no longer compiles. Move the HTTP names as in the table in the migration guide, and add `@autometa/http` to the project's dependencies.

- 8782b3eba: `defineFacet`, `ensure.not.<facet>` and `ctx.world`: a facet is declared with `defineFacet((ctx) => ({ ...methods }))`, the only way to declare one, and `@autometa/autometa` exports `defineFacet` and the `FacetContext` type.

  - `ensure.<facet>` is the factory's result with `isNot: false` and `ensure.not.<facet>` its result with `isNot: true`. The context's `ensure` is this world's own (it follows the node's mode, so a soft node collects), and under `not` it is already negated (`ensure(x)` is `ensure(x).not`), so a facet written on it negates with no code of its own. `ensure.always` is never negated, for a precondition. The factory runs lazily, once for each world and polarity. `Ensure<M, Fa>` gains `not`.
  - `ctx.world` is the world `ensure` belongs to: the running step's or hook's. The facet types it by annotating the context with what it needs, `defineFacet(({ world }: FacetContext<{ app: { client: Client } }>) => ...)`, without naming the suite's own world (which would be a circular initializer for a facet declared on the root). The node that declares the facet is checked against the need, as a step pack's `need<T>()` is: where it does not provide it, using `ensure.<facet>` is a compile error that names the facet and what is missing. With no annotation `world` is `{}`.
  - `not`, `soft`, `all`, `eventually`, `always`, `world` and `http` cannot be facet names (compile error, and AM2502).

  **Breaking:** a plain object in `assertions.facets` is refused with AM2502 and a message that says to wrap it in `defineFacet`. A facet's `...Not` method is replaced by `ensure.not.<facet>`, and a facet that read the running world through `node.current()` reads `ctx.world` instead. The refusal is marked `major` for `@autometa/suite-tree` as the repository does for a deliberate break of that package (its version is `0.0.0` and it is internal); `@autometa/autometa` gains exports and is `minor`.

- b0c03b209: Removes `@autometa/phrases`, `@autometa/datetime`, `@autometa/bind-decorator` and `@autometa/asserters` from 1.0.

  The first three were re-exported by `@autometa/autometa`, and `asserters` served only `datetime` and `phrases`. 1.0 teaches none of them, so `@autometa/autometa` no longer exports what they exported (`Dates`, `Time`, `convertPhrase`, `Bind` and the rest of their names from the root) and the `@autometa/autometa/phrases`, `@autometa/autometa/datetime` and `@autometa/autometa/bind` subpaths are gone. The packages stay on npm at their last versions; a project that lists one keeps installing it.

  [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use instead of each, with before and after examples: a plain function or a parameter type for phrases, `Date` or your date library with `toBeWithin`, `toBeBefore` and `toBeAfter` on `ensure` for dates, an arrow-function property for `@Bind`, and `ensure` for the asserters.

  `@autometa/http` only has a doc comment reworded: `statusCodeParam` no longer names `@autometa/phrases` as its origin.

- d118451fe: A facet's `ensure(subject)` chain is typed as what it is: negated or not, by whether the facet is read as `ensure.<facet>` or `ensure.not.<facet>`. It is a `FacetChain<T>` (exported from `@autometa/autometa`; the engine's type is `EnsureEitherChain<T>` in `@autometa/assertions`): no matcher narrows it, `.value` is the subject as it was given, and `.not` is another chain of the same kind. Before, it was typed as the positive chain, so `ensure(x).toBeDefined().value` in a facet, and a chain a facet method returned, were typed as narrowed under `ensure.not.<facet>` as well, where the check had passed because it did not hold. **Breaking (types only):** a facet that read a narrowed value from `ensure(x)` no longer compiles; use `ensure.always(x)`, which is never negated and narrows. Nothing changes at run time.
- 4705c95d1: `defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
- 10efd1bcd: The axios transport is no longer shipped. `createAxiosTransport` and the `AxiosLike`, `AxiosRequestConfigLike` and `AxiosResponseLike` types are removed from `@autometa/http`, and so from the `@autometa/autometa/http` mirror. The fetch transport is the only one that ships, and `@autometa/http` no longer depends on axios for anything it ships. The axios transport is a recipe: its code is in the HTTP client reference under Transports, to copy into a project that wants an existing axios instance or Node stream semantics.

  Breaking: an `import { createAxiosTransport } from "@autometa/http"` (or from `@autometa/autometa`) no longer compiles. Copy the recipe into the project, import it from there, and pass the same axios instance as before.

- c6ea7e490: A response body is read by its `Content-Type`, as the web does (D-163), and never by trying JSON first. A JSON type (`application/json` and any `+json` type, such as `application/problem+json`) is parsed. `text/*` and XML (`application/xml`, any `+xml` type) are a string, decoded by the `charset` parameter (`latin1`, `iso-8859-1` and the other labels the runtime knows; UTF-8 when there is none). Any other type (`image/png`, `application/pdf`, `application/octet-stream`) is a `Uint8Array`. A `204`, `205` or `304`, a response to `HEAD` and an empty body are `undefined`. A response with no `Content-Type` is a string when its bytes are valid UTF-8 and bytes when they are not, and is never taken for JSON, so a server that omits the header does not get its `"123"` turned into a number. Before, a text `123` became the number `123`, an HTML `502` page threw a JSON parse error, and a binary body became a garbled string.

  Breaking: `allowPlainText(...)` and `sharedAllowPlainText(...)` are removed, with the `allowPlainText` of `MetaConfig` and of `SchemaConfig`. A text response is always readable, so delete the call. A body that says it is JSON and is not fails, on a success status (2xx), with the new `AM4110`, which shows the status, the content type and the start of the body (500 characters, with `.secret()` values masked), as `HTTPBodyError` with `status`, `contentType` and `excerpt`. On any other status the body stays text (decoded by its charset) and the status handling runs on it, so a proxy's HTML `502` that kept `application/json` is a `502`: refused by `throwOnServerError`, retried by the default 5xx rule, with the page in `response.data`. A text body whose `charset` the runtime cannot decode fails with the new `AM4111`. `transformResponse` is now `transformResponse(data, { status, method, headers, parseAs })`, where it was `transformResponse(allowPlainText, data)`.

  Add `.parseAs("json" | "text" | "bytes")` and `.sharedParseAs(kind)`, the explicit override for a server that sends the wrong type: the request reads its body as that kind whatever the `Content-Type` says, and never guesses. `.parseAs(null)` goes back to reading by the type. A JSON body sent as `text/plain` is now `.parseAs("json")`, not a silent parse.

  The fetch transport reads the body as bytes (`arrayBuffer()`, with `text()` as the fallback for a response that has none), so an image is not garbled and a `latin1` page is decoded as `latin1`. A transport of your own may still hand over a decoded string or an object it parsed itself: a string is taken as the text, and an object as the parsed body. The axios recipe in the reference asks axios for bytes (`responseType: "arraybuffer"`), because axios otherwise parses JSON itself and turns a text `123` into a number; copy the new recipe.

  A typed response keeps its types. A schema that fails on a body that is not JSON now says what arrived (`text (text/html)`, `3 bytes of image/png`) and how to read it, in `HTTPSchemaValidationError`, where it said only that validation failed. The HTTP steps (`the response matches:` and `contains:`, and the mapped `matches` and `contains`) fail with the same words when a JSON payload meets text or bytes, instead of a diff of a string against an object. A failure and the `capture` rendering show a binary response body as its size and type (`3 bytes of image/png`), never as text.

  `@autometa/autometa` re-exports `@autometa/http`, so its surface changes with it: `HTTPBodyError`, `BodyKind`, `ContentType` and `ResponseBodyContext` are new exports, and `transformResponse` has the new signature.

- 28c6f7ae8: `httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/autometa`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

  `toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

  `toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

  A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

  `ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.

- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- a9d0fde20: A key that a step's, hook's or fixture's options do not have, or that a `defineParameterType` or `defineMatcher` definition does not take, is refused with AM2502 where it is written, with the nearest known key and the list of the ones the call takes. Before, it was ignored: `{ timout: 5000 }` ran the step with no limit. A hook's `tags` must be a string and its `order` a finite number. In TypeScript, a hook's options are checked key by key as a step's are, so an extra key in a variable or a spread is a compile error too (`CheckHookOptions`). The unknown-slot, unknown-key and unknown-option errors that existed now suggest the nearest name. **Breaking:** a project that passed a key the call does not take stops at load with exit code 3; remove the key or fix its spelling.
- 68db3062d: Removed `test.groupLogging` and `shim` (neither was read). Remove them from your config; TypeScript flags them in `defineConfig`. `@autometa/autometa` no longer re-exports the `shim` types.
- 9b68b80e0: Remove the old HTTP assertion API, with no alias and no deprecation. The HTTP matchers are now `defineMatcher` values that `httpClient()` brings (see `http-matchers-brought`), so these have no caller left:

  - `ensureHttp(response, options)`, and its chain type `HttpEnsureChain`. Use `ensure(response).toHaveStatus(...)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` on a node with `httpClient()`, or with `...httpMatchers` in its `assertions.matchers`.
  - `ensureHttp(res, { negated: true })` and `ensure.not.http(res)`: use `ensure(res).not`.
  - `ensure.http(res)`, and `httpAssertionsPlugin()` with its facet type `HttpAssertionsFacet`: `ensure(res)` needs no plugin to register.
  - `StatusExpectation`: use `ExpectedStatus`. The expectation is the grammar of `res.expect(...)`, so the range `[200, 299]` is now "either of these two statuses"; write `"2xx"` or `">=200"` for a range, and a comparison or a class in place of `{ min, max }` or a predicate.
  - `fromHttpResponse(res)` and `fromFetchResponse(res, data)`: pass the response itself. `HttpResponseLike` takes an `HTTPResponse`, a fetch `Response` or an axios response.

  `ensure.http.last(filter)` is unchanged, on a node with `httpClient()`. `lastHttpResponse`, `HttpExchangeFilter`, `scenarioExchanges`, `HttpResponseLike`, `HeaderExpectation`, `CacheControlExpectation` and `ExpectedStatus` stay. The migration guide has the table of rows, in its section on HTTP assertions.

- 7c36d9be7: `getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.
- 0454d5ee0: `@autometa/autometa/runner` re-exports `@autometa/runner`, which no longer has the RC builder (`CucumberRunner`, `createRunnerBuilder`, the decorator and global runners). Write the project as a suite tree. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
- c1623fcba: `@autometa/core` is now `@autometa/autometa`, the one package a project installs and imports from (with the host package of its runner). It is the same code and the same `autometa` command; replace `@autometa/core` with `@autometa/autometa` in `package.json` and in imports. `@autometa/core` is replaced by this package, is not published again, and its last release is deprecated on npm with a pointer here.

  The root now exports everything `@autometa/http` and `@autometa/http/runner` export (`HTTP`, `HTTPError`, `httpClient`, `httpMatchers`, `capturePlugin` and the rest), so a project no longer lists `@autometa/http`. `@autometa/status-codes` and `@autometa/http` both export a type called `StatusCode`: the root keeps the status-codes one and exports the HTTP one as `HttpStatusCode`.

  New subpaths, each the whole of one package: `@autometa/autometa/http/steps`, `/env`, `/openapi`, `/openapi/generate`, `/openapi/runner` and `/events`. The existing subpaths stay, `/http` among them. `@autometa/openapi` and `@autometa/events` are now dependencies of the package.

- 7947b8a49: A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, a `Proxy`, bytes that are not extensible, and bytes that do not own their whole buffer. Every `Date` in the value is frozen. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

  **Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

  `fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

  `@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.

- 523a84ffd: A run is everything one command runs, and a host that cannot honour it refuses it (D-109). `run` scope and `BeforeRun` / `AfterRun` mean once for every feature file the command selected, in however many processes. Only the standalone runtime (`autometa run --standalone`) is one process, so only there do they run. Vitest, Jest and Playwright run each test file apart from the others, where `run` was `worker` under another name, so a feature that a `run`-scoped fixture or a `BeforeRun` / `AfterRun` hook reaches now fails when it is loaded, before any scenario, with the new error `AM2534`. One error lists every declaration of the run that reaches the feature, with the hook's name and `file:line`.

  **Breaking.** On Vitest, Jest and Playwright a suite with a `run` fixture (`fixture`, `override(..., { scope: "run" })` or `packageFixture`) or a `BeforeRun` / `AfterRun` hook stops loading until it is renamed to the worker's: `{ scope: "worker" }`, `BeforeAll` and `AfterAll`, which is exactly what the run's were on those hosts, and on the standalone runtime is still once. The types do not change, so a suite that runs on several hosts compiles as before. For something that must happen once for every file (starting a service, seeding a database), use the host's own global setup and hand what it made to the suite through env.

  `@autometa/project`: `featureEntry` and `featureEntrySync` take `host?: { name, wholeRun }` (the type `FeatureHost`), which they pass to the tree's `createEnvironment`. Vitest, Jest and Playwright pass `wholeRun: false` with their names, and the standalone runtime passes `wholeRun: true`. Leaving it out means the caller's process is the whole run, which is what it always meant, so a program that calls `featureEntry` for every feature itself is unchanged. `@autometa/suite-tree` exports `FeatureHost` and `EnvironmentRequest.host`.

- d771b31ed: `autometa run --standalone` now prints through the scenario view and the terminal report of `@autometa/messages`, from the event bus, as the run goes. A scenario's block is written when the scenario ends: a scenario that passed is one line, a scenario that did not pass lists its steps with the error under the step that failed, a code frame of your own code, the feature file and line of the failing step, and the number of Autometa frames that were hidden. A scenario that is skipped or pending says why after its name (`(skipped: no-steps)`, `(pending: dry run)`), a flaky pass says `(flaky: passed on attempt 2 of 3)` and lists what the earlier attempts failed with, and a feature that cannot be loaded or placed is printed under its own name. The summary line, the hook-failure lines, the counts and the exit codes are as before. The `Step implementation` heading is gone: the file, line and column of the code frame stand in its place. See the new [terminal output](https://github.com/Bendat/autometa/blob/main/documentation/website/docs/reference/technical/terminal-output.md) page and "Reading a failed scenario" in the CLI reference.

  Breaking changes:

  - `@autometa/cli`: the standalone runtime's `HierarchicalReporter`, the `RuntimeReporter` interface and its event types, the `reporters` and `reporter.hierarchical` options of `runFeatures` and `createCliRuntime`, the buffered and immediate hierarchical logs and the old error renderers are removed. Write an event listener (`registerTestListener`) instead of a reporter.
  - `@autometa/config`: `reporting.hierarchical` is removed from the schema, so it is an unknown key (AM1004). `reporting.terminal.logs` (`"auto"`, `"all"` or `"failed"`) is added.
  - `@autometa/executor`, `@autometa/coordinator`, `@autometa/runner` and `@autometa/autometa`: `HookLogEvent`, `HookLogListener` and the other `HookLog*` types, and the `hookLogger` option of `registerFeaturePlan`, `coordinateFeature` and the runner's feature coordination, are removed (`@autometa/autometa` no longer re-exports the types).
  - `@autometa/scopes`: `HookContext.log` is removed. It was only provided to hooks of the standalone runtime through `hookLogger`. The `log` of a suite-tree hook or step is not affected.

  `@autometa/messages` exports `toViewError` and `createRelativiser` from `/view`, adds `TerminalReport.failure(name, error)` for a failure that belongs to no scenario, and `TerminalReportOptions.attemptsAllowed` so that a flaky pass can say how many attempts it was allowed. The report omits the duration of a scenario that never ran, and shows the values of an outline row after the name of a row that passed.

- 8344526ba: `current()` is refused while a fixture's factory runs (AM2502), in the factory or in a helper it calls. It returned the world of whichever step read the fixture first, so a worker-scoped fixture could keep a scenario's fixture, register its cleanup on that scenario and take that step's `signal`, and a fixture could read past its own layer. **Breaking:** a factory that called `current()`, or a helper that does, now throws: use the world the factory is handed and pass it on (`db: (world) => openDb(world)`). A state handle (`cafe.state.order.get()`, a pack's handle) called in the factory of a worker, run or feature fixture is AM2510, as the factory's own `state` is; it read the running scenario's state. A method of a fixture's value that a step calls later is not affected.
- 933181947: A node's `current()` answers a step or hook of that node or of a node below it, while that step runs. **Breaking:** called while a step of another node runs (a sibling's, or an inherited step of the root in the node's own feature), it throws AM2502; it returned that step's world under the node's type, where the node's own fixtures read `undefined`. Call the `current()` of the node that declares the step, or the root's. Called after its step ended (a promise nobody awaited, a timer, a listener on something a fixture opened), it throws AM2502; it returned the ended step's world, which for a listener on a worker-scoped fixture was another scenario's. A cleanup a step registered is not affected.
- 62eb419f0: The world has `ready(name)`: the awaited read of a fixture, for code the step's own text does not show (a helper that calls `current()`, a page object, a handler behind a wrapper). It creates the fixture if nothing has, waits for an asynchronous factory and resolves with the value `app.name` reads. **Breaking:** `ready` is a built-in name of the world, so a fixture called `ready` is AM2511 and a compile error: rename it. AM2517's message names `ready`. What a step waits for is now stated as a rule (the fixtures its own text reads as a property or a destructured key); a fixture built because its name appeared in a string or a comment was never promised and is not.
- 2397a8d26: A world has the members its type has. `scenario`, `attach` and `skip` are on a scenario's worlds only, and no fixture's world has `step`, `table` or `docString`. A worker-scoped fixture's world had `scenario` and `step` of whichever step read it first, and its `skip` acted on that step's scenario. **Breaking** only for code that is not type-checked: a hook or fixture of feature scope or wider that read one of them, or a scenario fixture that read `step`, `table` or `docString`, now reads `undefined`. The types are unchanged.

### Minor Changes

- 2400eb6a4: The world's `attach` takes an optional third argument, `attach(name, data, { mediaType?, fileName? })`. `mediaType` sets the media type the attachment is stored as, and `fileName` is the name a reporter saves it under.

  Without `mediaType`, a text or bytes attachment whose name ends in a known extension takes that extension's media type: `.png`, `.jpg`/`.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.json`, `.html`, `.xml`, `.csv`, `.txt`/`.log` and `.zip`. So `attach("failure-12.png", screenshot)` is `image/png` where it was `application/octet-stream`; this is a fix. Objects are still JSON whatever the name says. `AttachOptions` is exported from `@autometa/autometa` as well.

- 9088798f6: Fixtures can be classes with declared dependencies. `provide(Class)` declares a class as a fixture, with its dependencies as `static deps = [Till, http] as const`: the compiler checks the list against the constructor's parameters, and the class is built when something reads it, after its dependencies are built and awaited. `init()` is awaited before the instance is readable, and `dispose()` or `[Symbol.asyncDispose]()` runs when the scope ends. A class may have a `static create(...deps)`, called instead of `new` and awaited, so an instance that needs an async step is built whole. `provide.factory(fn, { deps })` is the same for a function, `named(node, "http")` and `token<T>("name")` name a fixture or a world member as a dependency, `Provided<typeof token>` is the type a token stands for, and `@injectable({ deps, scope })` and `@inject(dep) accessor` are optional standard decorators. Scopes, laziness and teardown order are the fixture engine's own, and the closure forms (`fixture`, `override`, plain factories) are unchanged.

  `@autometa/project` reads the suite tree's registry at version 2, which the suite tree now keeps (a node that `provide` declares carries the fixtures its deps resolved to). A suite tree and a project from releases that were not published together are reported as AM1021.

- 18421bcad: Re-export `is`, `EnsureAggregateError`, `SoftFailure`, `SoftChain`, `EnsureStatics`, `Matcher`, `DeepExpected` and `DeepPartialExpected` from `@autometa/autometa` (the whole assertions package is also available from `@autometa/autometa/assert`).
- d30c3f7f4: Re-export the argument types of the new `ensure` collection, string and date matchers from `@autometa/autometa`: `ContainOptions`, `DateLike`, `DateTolerance`, `LengthRange`, `LineExpectation`, `SatisfyAnyCheck` and `SatisfyCheck`.
- 98dde2613: Re-export `EventuallyError`, `UnawaitedAssertionError`, `EventuallyChain`, `EventuallyOptions` and `ResolvesChain` from `@autometa/autometa`.
- 3fa9189a2: `httpClient`, `capturePlugin` and `scenarioExchanges` are exported from `@autometa/autometa` (and `@autometa/autometa/http`), with the `HttpClient`, `HttpClientOptions` and `CaptureOptions` types, so a project that uses core has the HTTP client as a suite tree fixture without installing anything else. `@autometa/env` is now a dependency of core, next to the suite tree. The error classes `HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError` and `HTTPPollTimeoutError` are now exported as values (they were types only), so `instanceof` works with an import from core.
- 60f351787: `RunInfo` and `Unique`, the types of the world's `run` and `unique`, are exported from `@autometa/autometa` (they were only in `@autometa/suite-tree`), so `import type { RunInfo, Unique } from "@autometa/autometa"`, as the unique test data guide writes it, compiles. A test keeps every name of the package's suite-tree module exported from its root.
- 51411ed5f: A suite-tree hook takes a `name` and a `timeout`, and a step's and a hook's `timeout` is milliseconds or a duration string.

  - `Before({ name: "warm cache", timeout: "5s" }, fn)`: every hook kind takes `{ name?, tags?, order?, timeout? }`. The name is an option and never a first argument (`Before("warm cache", fn)` is refused). A hook that overruns its `timeout` fails exactly as one that threw: its `signal` aborts, the later hooks of a `Before`-kind do not run, and every `After`-kind hook still runs. A timed-out `Before` reaches `After` as `scenario.status` of `'failed'` with the timeout in `scenario.error`. `BeforeAll`, `AfterAll`, `BeforeRun` and `AfterRun` honour `timeout` too, counted from when the hook starts.
  - A failure names the hook in the tree's words, with the author's line, relative to the project and with `/`: `Before hook "warm cache" (src/cafe.steps.ts:36) timed out after 100ms`, not `Hook beforeScenario ...`. The name is the hook's description in the hook events, and the `name` of its `hook` message in the Messages stream; before, a tree hook had neither a name nor its author's line there.
  - `timeout: "30s"` on a step: `'500ms'`, `'30s'`, `'2m'` and `'1h'` are accepted, the grammar of `test.timeout` and `ensure.eventually`. `@autometa/autometa` exports the `DurationString` type; `@autometa/executor` exports `parseDurationString`, and `ExecutionTimeoutError` takes the phrase that comes before `timed out`; `@autometa/scopes` exports `DurationString` and a hook's `source` option, so a library can give the author's line.

  Breaking, so `@autometa/suite-tree` is `major`: registration now refuses a `timeout` of zero, a negative number, `NaN`, a malformed string such as `'30sec'`, and the `{ duration, unit }` object (and a tuple) on a step or a hook, with AM2502 ("write `'5s'` or `5000`"). TypeScript already rejected the object form on a step, but a JavaScript project could register it, and `timeout: 0` on a step quietly meant no timeout. A string given as a hook's first argument now says to write `{ name }`.

- 6748714df: A message sent or read through an envelope is shown decoded, and masked inside the envelope.

  - A failed HTTP step and the `capture` attachment show `message (pubsub-push): …` and its attributes before the wire
    body. A check that reads a message in a response shows that one too.
  - Declared secrets and masked fields are masked inside an envelope's data and attributes: in failures, the `capture`
    attachment and the request and response an `HTTPError` holds. A wire body that cannot be written without the value is
    withheld. What is sent and received is unchanged.
  - Base64 under a `data` or `data_base64` member of any recorded body is masked inside and encoded again when it holds
    something to mask.
  - `.message(...)` reads the payload and attributes when the request is sent, as `.data(...)` reads its object, for
    every envelope: a change made to them before the send is now part of a Pub/Sub push too. `request.message` is a
    copy of exactly what was sent, not the object you passed.

- 3011f3c48: HTTP steps send and check "the message" inside an envelope (Pub/Sub push, CloudEvents, your own).

  - Technical steps: `httpSteps.with({ envelope })`, then `Given the message is:`, `the message is the file {string}`
    (and `... with:`), `the message attributes are:`, and `Then the message at {string} matches:` / `contains:`,
    `the response message matches:` / `contains:`, `the message attributes at {string} contain:`. Without an envelope they
    fail with `AM4508`.
  - Mapped steps: `envelope` on the config or an action, `message` and `attributes` beside `body`, and `message: true` or
    `{ at }` on a check, with `ctx.message` in `check`.

  The new step texts are part of `httpSteps`, so a step of your own with the same text is now ambiguous with it.

- 453a5449e: Envelopes: send and read the layers of a message delivered over HTTP. `@autometa/http/envelopes` (and `@autometa/autometa/http/envelopes`) exports `defineEnvelope`, `nest`, `pubsubPush`, `cloudEvents.structured`, `cloudEvents.binary`, `debezium` and `EnvelopeError`. An envelope is a name with `wrap(message)`, which gives the body and headers of one layer, and `unwrap(delivery)`, which reads them back. `nest(outer, inner)` composes two: `nest(pubsubPush({ subscription }), debezium())` is a Debezium change event inside a Pub/Sub push, and a binary CloudEvent around a Pub/Sub push is what Eventarc delivers.

  `HTTP.message(envelope, message)` derives a client that sends the message as the envelope writes it, and keeps the readable message on the request as `request.message`.

  `unwrap` also gives what a layer carries besides the payload in `context` (a CloudEvent's `type`, `source` and `subject`, a Pub/Sub message's `subscription`), and `wrap` reads it, so one message can set its event type.

  An `unwrap` of a delivery that is not the envelope's shape, and a `wrap` of a message the envelope cannot carry, fail with the new `AM4509`, which names the envelope, what it expected and what it found. Adds the how-to "Test an event consumer", the envelopes API reference and a section in the HTTP client reference.

- a7cb693f1: An HTTP client takes its OpenAPI spec by name. `httpClient({ baseUrl, spec: "cafe" })`, `HTTP.create({ spec: "cafe" })`, `http.withSpec("cafe")` and the `spec` and `specs` of `defineHttpSteps` accept the name the config gives the spec in `openapi.specs`, in place of a spec object. The file is read relative to the project's folder, with the `validate` setting the config gives it, once per process, when the client makes its first call (`await http.resolveSpec()` reads it sooner; `http.getSpecName()` returns the name). A call counts toward the spec's coverage exactly as with a spec object, because both hash the file the same way. A spec object still works.

  A name the config does not have is the new `AM4112`, which lists the specs the config does have and the nearest name; a config with no `openapi.specs` gives the same code with a hint. The name is a plain string for now: generated spec-name types are a later idea. `@autometa/http` reads `@autometa/openapi` for this as an optional peer, so a project that never names a spec loads nothing new.

  `@autometa/openapi` exports `selectConfiguredSpecs` and `loadConfiguredSpec`, the resolution of `openapi.specs` that `autometa coverage openapi`, `autometa generate openapi` and the client now share, with the same messages as before. It no longer lists `@autometa/http` as a dev dependency. `@autometa/project` records the config's `openapi.specs` with the project's folder (`recordProjectRoot(root, specs)`) on every host, before the step files load.

  The shared state `@autometa/project/root` is now at version 2, because it carries `openapi.specs`. Its owner and its readers (`@autometa/http`, `@autometa/playwright-executor`) move together: a process that holds a copy of an older release fails with AM1021 instead of reading a config with no specs.

- 5faaab289: A matcher's verdict may carry `actual` and `expected`. When a check returns them, a failure prints `Received:` and `Expected:` from those, instead of the whole subject, so a matcher on a large or sensitive subject (an HTTP response with its request's headers) never prints it. A check that returns neither fails as before. `defineMatcher` takes a third type parameter, `Narrowing` (default `never`, so existing matchers are unchanged), for a matcher that proves something about its subject: on a hard, positive chain the subject is narrowed after it passes, under `.not` and on a soft chain it is not, and the node's own matchers stay on the narrowed chain. `Narrowing` and `MatcherVerdict` are exported from `@autometa/autometa`. A matcher that names a `Narrowing` must have a synchronous `check`.
- 5df1a4541: A scenario can end with one of three new statuses that say "no verdict": `inconclusive` (the evidence does not decide: a judge abstained), `judge-error` (the grader failed, not the subject) and `budget-exceeded` (a budget ran out first). None is green: each fails the run. A step ends its scenario with one by calling `endScenario({ status, reason })` from `@autometa/executor`, `@autometa/runner` or `@autometa/autometa`. The step fails with the signal as its error (its message starts with the status), the steps after it are skipped, `After` hooks are told the status, and the host's test fails. The standalone runtime shows each status under its own name and counts it apart from `Failed` (`RuntimeSummary` gains `inconclusive`, `judgeError` and `budgetExceeded`). In the Messages stream the step is `FAILED` and the scenario-outcome record carries the status.

  `ScenarioEventStatus` (and the plan's `ScenarioStatus`, the hook-facing `ScenarioHookOutcomeStatus` and the suite tree's new `ScenarioResultStatus`) grew from four members to seven, so an exhaustive `switch` over it stops compiling: add the three cases, or compare with `"passed"` as the docs advise. `scenario.completed` and `example.completed` events carry `metadata.outcome` (`{ status, attempts }`, with `attempts: 0` for a scenario skipped without running), and `@autometa/events` exports `outcomeFailsRun`, `statusFailsRun` and `isNoVerdictStatus`. `ExecutorRuntime` gains an optional `reportOutcome(outcome)`. A scenario whose test threw because a `Before` hook failed is now reported `failed`, as it always was to the host, instead of `pending`. See the new Statuses and outcomes page.

  **Breaking for anyone who imports it:** the executor's hook-facing types were renamed so that `ScenarioOutcome` means only the events record: `ScenarioOutcome` is now `ScenarioHookOutcome` and `ScenarioOutcomeStatus` is now `ScenarioHookOutcomeStatus` (what an `After` hook is told: `{ status, error }`). Import the new names from `@autometa/executor`. `ScenarioOutcome` now names only the record on `scenario.completed`, from `@autometa/events`.

- 51eddd9f1: A package fixture can bring assertions. `packageFixture(factory, { scope?, assertions: { from, matchers?, facets? } })` puts the matchers (`defineMatcher` values) and facets (`defineFacet` values) of a package on the chain of the node that declares the fixture, and of every node below it, as if each had declared them: `ensure(x).toBeOpen()`, `is.toBeOpen()` and `ensure.takings.today(...)` work with nothing to register in the project. `from` is the package's name and is required. The same fixture brought twice, by the same package or declared with the same value by the node, is one matcher; a different value under the name, or a second package bringing it, is `AM2502`, naming the fixtures. `fixture(...)` and `override(...)` take no `assertions` (a type error, and `AM2502` where types are not checked), and an `override` of a package fixture keeps what the fixture brought. The new type `BringingFixtureDef` is what such a fixture returns. A node's `own.matchers` and `own.facets` hold what it brought as well as what it declared, and `NodeDecl.own.brought` (and `NodeMeta.own.brought`, read by `@autometa/project`'s collector as `TreeNodeMeta.own.brought`) says which fixture brought which names, from which package. A brought facet's need of the node's world (`FacetContext<{ app: { clock: Clock } }>`) is checked where the fixture is declared, as a declared facet's is: a node without it gets a compile error naming the facet. `http` stays a facet name a node cannot declare, and a package fixture may bring it. No package brings anything yet.
- b728d0f03: `projectRoot()` and `fromProject(...segments)` give a step file, a hook or a step the project's folder, the one that holds `autometa.config.ts`, on the standalone runtime, Vitest, Jest and Playwright, whatever folder the command was started from. Autometa already recorded the folder before it imports a project's step files; these two functions read it, so a file that needs `data/menu.json` no longer walks up from `process.cwd()` or guesses with `__dirname` (undefined under Playwright, a cache folder on the standalone runtime) or `import.meta.url` (a syntax error under Jest). `fromProject` resolves its segments against the folder with `path.resolve`. Both are exported from `@autometa/autometa`, and from `@autometa/project` and `@autometa/project/runtime`. Called before a run has recorded the folder, they throw the new diagnostic AM1111, which says to call them during a run.
- b2c6c0824: A step can declare its table and doc string in its options, and `world.table` and `world.docString` are then typed. The steps environment gains `tableOf` (column types name the runner's own parameter types, so a misspelt name does not compile) and `docStringOf`; `defineTableType`, `defineDocStringType` and the Standard Schema types come from `@autometa/gherkin`, which `@autometa/autometa` re-exports.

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

- 72c70b867: Export `StepHandlerWorld<W, O>`: the world a step's handler receives for the options `O` it declares, with `table` and `docString` typed by those options. A RegExp step's handler, whose overloads do not type its world, annotates it with this type instead of a hand-written `World & { readonly docString: ... }`, and the annotation then matches the table and doc string the step gets. `@autometa/autometa` re-exports it with the other suite-tree types. Additive: nothing changes at runtime.
- 6eec473b8: - Allow `modules.groups` entries with `modules: []` or omitted `modules` (defaulting to `[]`), and allow `config.resolve({ groups, modules })` when `modules.groups` is declared without `modules.relativeRoots`.
  - Fix `autometa run -g/-m` (native runners and standalone) to narrow features using the resolved project model without requiring `modules.relativeRoots`.
  - Type `world.table` as `DataTable | undefined` and `world.docString` as `string | undefined` on suite-tree steps and step packs, and re-export `type DataTable` from `@autometa/autometa` and `@autometa/suite-tree`.
- 8b7d92250: Env and `requires` in the suite tree (slice 4). A node declares `env` (a schema, or a function of the parent's handle) and `requires` (a requirement set named in the config, or a list of keys of its env); `world.env` is typed per node, fixtures and hooks see it too, and a secret is not enumerable and is masked in errors, `log` and `attach`. A scenario that does not meet its node's `requires`, or an ancestor's, is skipped with the reason, or failed with AM2525 under `env.onMissing: "fail"`; the process hooks (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`) of a node whose `requires` are not met do not run, and errors in teardown and cleanup are masked too. `defineEnv` and `e` are exported from `@autometa/autometa`. New codes AM2522, AM2523 and AM2525; AM2501 now covers step packs only.
- f4d60ecee: Fixtures for the suite tree, declaration and resolution (slice 3). A node declares `fixtures({ fixture, override, layers }) { return {...} }`; a plain factory is scenario-scoped, `fixture(factory, { scope })` names `run`, `worker`, `feature` or `scenario`, `override(factory)` keeps the inherited scope and may widen it with `{ scope }` (narrowing is a compile error), and `layers({...}, {...})` (up to four) lets a fixture read the ones in the layers above it. A fixture reads only fixtures of its own scope or a wider one: a type error where the types can see it, and AM2513 when it is read. Creation is lazy, one instance per scope, with teardown in reverse order through `cleanup.add` on the factory's world. `fixture`, `override` and `packageFixture` are exported from `@autometa/autometa`. New error codes AM2511 to AM2518. Steps, hooks and factories receive the fixtures: `app` holds a node's own, and package fixtures sit at the top of the world. A scenario's fixtures end after its After hooks, a feature's after its AfterFeature hooks, and the worker's and run's when the host ends. BeforeRun, AfterRun, BeforeAll and AfterAll now run, once per process, with a world that holds only the worker's and the run's fixtures (no `state`). AM2505 is retired: nothing emits it any more.
- 3e5950326: Adds `@autometa/suite-tree`, the first slice of the suite tree: `defineSuite`, `root.group` and `group.module` make three kinds of immutable node, each with a `path`, a `name`, a `decl`, and the registration functions `Given`, `When`, `Then`, `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeAll`, `AfterAll`, `BeforeFeature`, `AfterFeature`, `BeforeRun` and `AfterRun`. A declaration takes `parameterTypes`, `tableTypes`, `docStringTypes` and `assertions` (matchers, facets, mode). `env`, `requires`, `state`, `fixtures` and `use` have their final types already and stop with the new error `AM2501`, which names the slice that builds them. `@autometa/autometa` re-exports `defineSuite`, `defineMatcher` and `SuiteTreeError`, the node types, and a `defineParameterType` that takes the suite tree's `{ name, regexp, transformer }` as well as the builder's `(registry, definition)`. Nothing runs a tree yet: the project collector comes next. `@autometa/scopes` exports `captureCallSite`, and treats the suite tree's own frames as Autometa's. `@autometa/autometa` now builds with TypeScript 5.9.
- 9e97ffafa: State in the suite tree (slice 2). A node declares `state: { createJob: response<CreateJobResponse>("Create Refund"), terminalJob: slot<RefundJob>() }`, and a step or hook reads and writes the slots with property syntax on `world.state` (`state.createJob = ...`, `state.createJob`), typed by the slot. `state.has(name)` asks whether a slot was set. The node exports `state` as handles with `.get()`, `.set(value)` and `.has()`, so a helper that was not handed the world can use the running scenario's slots. Every scenario starts with empty slots on every host, and the world of `BeforeFeature` and `AfterFeature` has no `state`. A node sees its own slots and its ancestors'; a descendant may declare an inherited slot again as the same slot. New errors: `AM2507` (a slot read before anything set it; the message names the slot, a response's phrase, the node and the steps that assign it), `AM2508` (a slot named `has`), `AM2509` (an inherited slot redeclared as another kind of slot, or a response with another phrase) and `AM2510` (state used outside a scenario, or through the handle of a node that does not see the slot). `slot` and `response` no longer stop with `AM2501`, and `@autometa/autometa` re-exports them. A `response(...)` slot is a slot that carries its phrase; matching `{response}` in step text and naming ledger entries need later work. `@autometa/project`'s conformance project `behaviour/tree-world` gains two scenarios for state.
- 7fbf2772e: Step packs in the suite tree (slice 5, the last). `defineStepPack(name, { requires, state }, register)` writes a set of steps once, `defineStepPack(node, name, register)` anchors it to a node, `need<T>()` says what its steps read from the world, and `use: [pack]` attaches it to the root, a group or a module. A pack attached to a node whose world or parameter types fall short is a compile error that names what is missing. A pack can keep private state (`slot` and `response`) that is never on the world; every attachment on a chain shares one store per scenario, and `pack.state.<slot>` (read-only: `get` and `has`; `set` is for the pack's own steps, through `state` in the register callback) reads it from a step or hook that runs under a node with the pack attached. Every node that lists a pack gets its own copy of the steps, so a group that overrides a fixture and lists the pack again runs them with its own world (the nearer copy wins; the state stays one store along the chain). A pack's steps follow the node's scoping rule, run with the world of the node that lists them, and are reported by `autometa steps` as `[node, pack name]`; the stale-manifest check (AM1010) leaves them out, so a pack file under the step roots is harmless; a duplicate or ambiguity with a node's own step is reported as for any twins and names the pack, and a pack's steps are never listed as unused. `defineStepPack` and `need` are exported from `@autometa/autometa`. `@autometa/project` reads the packs from the tree and carries `pack` on the step definitions. A register function that returns a promise is AM2502 (and a type error). `captureCallSite` of `@autometa/scopes` takes `{ registeredBy: "library" }`, which a pack uses so that a step of a pack shipped in an `@autometa/*` package has that package's file as its source. AM2501 is retired; new codes AM2527 (two different packs with one name on one chain) and AM2528 (a pack attached where a needed parameter type is missing, or outside its anchor).
- 7d190df36: Add `unique` and `run` to the world, and `#(unique)` and `#(uniqueInt)` to HTTP placeholders.

  - `unique.int(name?)` and `unique.id(name?)` make values no other call of the run makes, across all of its workers. An id is `<run>-<worker>-<proc>-<n>`, where `proc` is a short random text chosen once for each process, so ids never collide, even when a host starts a worker again under its old number. An integer is from 1 to 2147483646, taken from a stretch of the run's circle that belongs to the worker. Integers never collide inside a run on the standalone runtime; on Vitest, Jest and Playwright a process cannot know its worker number is new, so it starts at a random place of its stretch and a collision is very unlikely, not impossible. Two runs going at once can also draw the same integer, rarely, and the how-to says how rarely. A name gives the same value for the rest of the scenario and a new one in the next. A range that is used up is `AM2536`.
  - `run.id` is the id of the run, shared with every worker and written as the `id` of `testRunStarted` in the Messages stream, and `run.worker` is the worker's number (`0` with no workers). `autometa run` makes the id (or takes `AUTOMETA_RUN_ID`) and hands it to workers and native runners; the Vitest plugin and the Playwright loader's `register` entry share one from their own process. A bad `AUTOMETA_RUN_ID` or `AUTOMETA_WORKER` is `AM2537`.
  - `unique` and `run` are reserved world names: a fixture of either name is `AM2511`. In HTTP steps `unique` and `uniqueInt` are reserved placeholder roots, so a pack cannot declare them as functions, arguments or saved responses.
  - A worker the standalone runtime starts to replace one that ended gets a new number, so it cannot repeat a value.
  - `sharedState` takes a `{ lifetime: "process" }` option for state that must outlive a sandbox (a Jest worker's second test file). It keeps the same version and AM1021 checks, on a process-wide anchor. The counts behind `unique` use it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- c474033c3: The package now ships its MIT LICENSE file. Every package's licence notice now carries its copyright year.
- d3ebfbd98: The `autometa` command has one entry point. `@autometa/cli` exports `runCli`, the function its bin runs, and the bin in `@autometa/autometa` calls it, so the two no longer differ. A usage error (an unknown option, a missing argument) run through `@autometa/autometa` now exits with code 2 and prints its message once; it exited 1 and printed the message twice.
- 9248b0ddb: fix(openapi): work from `@autometa/autometa` alone, under Jest, and with `createSpec`

  - `autometa generate openapi` writes code that imports from `@autometa/autometa/openapi` when the project has `@autometa/autometa` installed (so a project with only that and a host package can compile and run it), and from `@autometa/openapi` otherwise, so a project that installs `@autometa/cli` and `@autometa/openapi` keeps working. `--check` makes the same choice. `generateOpenapi` and `runGenerateOpenapi` take a `runtimeImport` option for the package the files import from; with none they write `@autometa/openapi`, so standalone use is unchanged. Only folders generated in a project that has `@autometa/autometa` change: regenerate with `autometa generate openapi`, which rewrites the two import lines (`--check` reports the files as changed until you do).
  - `loadSpec` no longer fails under Jest with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. The ES-module-only library that bundles a spec's files is now bundled into the package instead of loaded with a dynamic `import()`, so it loads the same on every host and every Node version the package supports.
  - `computeSpecHash(document)` is exported (and so from `@autometa/autometa/openapi`): the `sha256:` hash `loadSpec` gives a spec and `autometa coverage openapi` matches recorded calls on. `createSpec` computes it when it is not given a `hash`, so a project that builds its spec with `createSpec` from a document it reads itself needs no hashing code of its own.

- c55005fae: `@autometa/autometa`, `@autometa/cli` and `@autometa/types` now ship a README. The package page on npm shows what each package is, how to install it, a minimal feature, step and config taken from the Quick start, the commands of the `autometa` command, and links to the docs site.
- Updated dependencies [30858f253]
- Updated dependencies [bf305b87a]
- Updated dependencies [d0dda18f2]
- Updated dependencies [98dde2613]
- Updated dependencies [d30c3f7f4]
- Updated dependencies [f84db2961]
- Updated dependencies [6a931e738]
- Updated dependencies [18421bcad]
- Updated dependencies [c07379348]
- Updated dependencies [5b1e84a01]
- Updated dependencies [c97b071b9]
- Updated dependencies [2400eb6a4]
- Updated dependencies [8db26072e]
- Updated dependencies [9cc83f46c]
- Updated dependencies [3142b5a80]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [9088798f6]
- Updated dependencies [3c7dc2cb9]
- Updated dependencies [4bfdbb6b4]
- Updated dependencies [ba4f51f12]
- Updated dependencies [357705477]
- Updated dependencies [6a86815e7]
- Updated dependencies [02eb35989]
- Updated dependencies [3327f48d7]
- Updated dependencies [9944e94ac]
- Updated dependencies [bfcb86e7c]
- Updated dependencies [e27c175cd]
- Updated dependencies [da9e1d4d7]
- Updated dependencies [0df4fa86b]
- Updated dependencies [b6538bcf7]
- Updated dependencies [01885b12a]
- Updated dependencies [91e218894]
- Updated dependencies [35658de9c]
- Updated dependencies [ea5256e1d]
- Updated dependencies [5e7df2e26]
- Updated dependencies [90da97dfd]
- Updated dependencies [3efe7ec2d]
- Updated dependencies [9cecf3a62]
- Updated dependencies [87415d525]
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
- Updated dependencies [d91497ee8]
- Updated dependencies [3e1d421eb]
- Updated dependencies [15e4d84f5]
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
- Updated dependencies [f14a16091]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [635f00897]
- Updated dependencies [8b7d92250]
- Updated dependencies [5ff19521b]
- Updated dependencies [f89d6e706]
- Updated dependencies [3fa9189a2]
- Updated dependencies [feb820939]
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
- Updated dependencies [e5f6e57b2]
- Updated dependencies [99c5a2a6d]
- Updated dependencies [c474033c3]
- Updated dependencies [1b8169786]
- Updated dependencies [545d248db]
- Updated dependencies [5d31903a6]
- Updated dependencies [62390c4bd]
- Updated dependencies [cb678d447]
- Updated dependencies [8be7c3be0]
- Updated dependencies [84b0c3801]
- Updated dependencies [5faaab289]
- Updated dependencies [974cb1bfa]
- Updated dependencies [e4553c6e4]
- Updated dependencies [68e4c4abb]
- Updated dependencies [e33352c35]
- Updated dependencies [dc873234c]
- Updated dependencies [5df1a4541]
- Updated dependencies [606deadc7]
- Updated dependencies [7e0398b88]
- Updated dependencies [d5f63bf24]
- Updated dependencies [d3ebfbd98]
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
- Updated dependencies [7b91bf026]
- Updated dependencies [0d23fe30e]
- Updated dependencies [4824843dd]
- Updated dependencies [51eddd9f1]
- Updated dependencies [c55005fae]
- Updated dependencies [8044e6ac5]
- Updated dependencies [521a6576d]
- Updated dependencies [669adeacb]
- Updated dependencies [83dceff75]
- Updated dependencies [292611ecc]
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
- Updated dependencies [7b7a19866]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [0a8b76869]
- Updated dependencies [0a8b76869]
- Updated dependencies [a9d0fde20]
- Updated dependencies [dd021f586]
- Updated dependencies [9b341eb21]
- Updated dependencies [68db3062d]
- Updated dependencies [9b68b80e0]
- Updated dependencies [459a7f7b8]
- Updated dependencies [7c36d9be7]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [0454d5ee0]
- Updated dependencies [49bd2d10d]
- Updated dependencies [043b3f58a]
- Updated dependencies [c0fda9e8b]
- Updated dependencies [35e32a93c]
- Updated dependencies [52ebafc0b]
- Updated dependencies [8ee6e82c2]
- Updated dependencies [2421ce209]
- Updated dependencies [7947b8a49]
- Updated dependencies [523a84ffd]
- Updated dependencies [98dde2613]
- Updated dependencies [18421bcad]
- Updated dependencies [443b009ac]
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
- Updated dependencies [ef4b3973f]
- Updated dependencies [d771b31ed]
- Updated dependencies [76de2ab2d]
- Updated dependencies [d9b5cd372]
- Updated dependencies [1b12183df]
- Updated dependencies [f2a58eef6]
- Updated dependencies [dea0b0df3]
- Updated dependencies [c99cae97b]
- Updated dependencies [539341a9c]
- Updated dependencies [8584f0baf]
- Updated dependencies [72c70b867]
- Updated dependencies [f545199e5]
- Updated dependencies [444d3d531]
- Updated dependencies [0066796c6]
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
  - @autometa/events@1.0.0-rc.5
  - @autometa/dto-builder@1.0.0-rc.4
  - @autometa/cli@1.0.0-rc.9
  - @autometa/config@1.0.0-rc.5
  - @autometa/project@1.0.0-rc.0
  - @autometa/assertions@1.0.0-rc.7
  - @autometa/suite-tree@1.0.0-rc.0
  - @autometa/env@1.0.0-rc.0
  - @autometa/scopes@1.0.0-rc.3
  - @autometa/http@2.0.0-rc.7
  - @autometa/cucumber-expressions@1.0.0-rc.4
  - @autometa/errors@1.0.0-rc.3
  - @autometa/gherkin@1.0.0-rc.3
  - @autometa/injection@1.0.0-rc.3
  - @autometa/openapi@1.0.0-rc.0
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
