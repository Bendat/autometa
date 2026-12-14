---
"@autometa/autometa": major
---

`@autometa/core` is now `@autometa/autometa`, the one package a project installs and imports from (with the host package of its runner). It is the same code and the same `autometa` command; replace `@autometa/core` with `@autometa/autometa` in `package.json` and in imports. `@autometa/core` is replaced by this package, is not published again, and its last release is deprecated on npm with a pointer here.

The root now exports everything `@autometa/http` and `@autometa/http/runner` export (`HTTP`, `HTTPError`, `httpClient`, `httpMatchers`, `capturePlugin` and the rest), so a project no longer lists `@autometa/http`. `@autometa/status-codes` and `@autometa/http` both export a type called `StatusCode`: the root keeps the status-codes one and exports the HTTP one as `HttpStatusCode`.

New subpaths, each the whole of one package: `@autometa/autometa/http/steps`, `/env`, `/openapi`, `/openapi/generate`, `/openapi/runner` and `/events`. The existing subpaths stay, `/http` among them. `@autometa/openapi` and `@autometa/events` are now dependencies of the package.
