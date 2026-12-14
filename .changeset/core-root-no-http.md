---
"@autometa/autometa": major
---

The root of `@autometa/autometa` exports nothing of HTTP. `HTTP`, `HTTPRequest`, `HTTPResponse`, `HTTPError` and the other HTTP classes, `scenarioExchanges`, `createFetchTransport`, `transformResponse` and their types are imported from `@autometa/http`. `httpClient`, `httpMatchers`, `capturePlugin` and their types (`HttpClient`, `HttpMatchers` and the rest) are imported from `@autometa/http/runner`. The HTTP steps stay in `@autometa/http/steps`. A project that uses HTTP lists `@autometa/http`. `@autometa/autometa/http` is unchanged: it exports the same objects for a project that lists only core.

Breaking: an `import { HTTP, httpClient } from "@autometa/autometa"` no longer compiles. Move the HTTP names as in the table in the migration guide, and add `@autometa/http` to the project's dependencies.
