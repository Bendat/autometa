---
"@autometa/http": minor
---

`httpClient(options | (world) => options)` from the new `@autometa/http/runner` entry point is the HTTP client as a package fixture of the suite tree: `http` at the top of the world, one client per scenario unless a scope is given. Base URL and headers come from the typed `env`. Every call through it, and through any client derived from it, is recorded in the exchange ledger in order and per scenario, and aborted when the fixture's scope ends; `capture: true` also attaches a rendering of each exchange with `.secret()` env values masked. `HTTP.create` and the new `client.with({ baseUrl, headers, timeout, retry, spec, signal, transport })` take the same settings, `withoutHeader(name)` drops an inherited header, and a header whose value is `undefined` is skipped. `@autometa/suite-tree` and `@autometa/env` are optional peer dependencies, needed only by `@autometa/http/runner`; the main entry point imports neither.
