---
"@autometa/http": major
"@autometa/autometa": major
---

`httpClient()` brings the HTTP matchers and `ensure.http.last(...)` to the node that declares it and every node below, so a step asserts on a response with `ensure(res).toHaveStatus(202)`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` and writes nothing to register them. They are `defineMatcher` values: `.not`, `is`, soft nodes, `ensure.all` and `eventually` come from the engine. `httpMatchers` (and the type `HttpMatchers`) are exported from `@autometa/http/runner` and `@autometa/autometa`, for a tree that has no `httpClient()` and opts in with `assertions: { matchers: { ...httpMatchers } }` (such a tree has no `ensure.http`, which needs the ledger). `httpClient()` is now typed `BringingFixtureDef`, and `HttpBrings` names what it brings.

`toHaveStatus` narrows: on a hard, positive chain, a status, a class or a list of them narrows a response union typed by `.returns({ ... })`, as `res.expect(...)` does, so `ensure(res).toHaveStatus(202).value.data` is the 202 body. `ensure.http.last(...)` is read both ways (`ensure.not.http` too), so its chain is a `FacetChain` and proves nothing about the reply.

`toHaveStatus` takes the grammar of `res.expect(...)`, through the same parser: a status, a class, a reason name, a comparison, or a list of these, any of which will do. **A list of two numbers means "either" here**: `toHaveStatus([200, 299])` is a 200 or a 299, where `ensureHttp(res).toHaveStatus([200, 299])` read it as the range. Write `"2xx"` or `">=200"` for a range. A bad expectation fails with AM4104, which now names the call that was given it (`toHaveStatus(...) was given ...`).

A failed HTTP matcher shows the status, the header's value or the parsed `Cache-Control` directives after `Received:`, and never the response, which holds its request and its headers. `@autometa/http` exports the checks behind the matchers (`httpChecks`, `HttpCheckVerdict`), pure functions with no suite-tree import; `NarrowByStatus` and `StatusNarrowing` are exported from `/runner` for package authors.

`ensureHttp`, `httpAssertionsPlugin` and their types are removed in the same release, with no alias (see the changeset `remove-ensure-http`); `ensure.http(res)` is gone too. A matcher of your own can also clash: a node with `httpClient()` that declares a matcher of its own named `toHaveStatus`, `toHaveHeader`, `toBeCacheable` or `toHaveCorrelationId` (a different value from `httpMatchers`' own) now fails with AM2502, as does one below it. Rename it, or drop it if it was `httpMatchers`' own.
