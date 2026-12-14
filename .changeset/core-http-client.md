---
"@autometa/autometa": minor
---

`httpClient`, `capturePlugin` and `scenarioExchanges` are exported from `@autometa/autometa` (and `@autometa/autometa/http`), with the `HttpClient`, `HttpClientOptions` and `CaptureOptions` types, so a project that uses core has the HTTP client as a suite tree fixture without installing anything else. `@autometa/env` is now a dependency of core, next to the suite tree. The error classes `HTTPError`, `HTTPTransportError`, `HTTPSchemaValidationError` and `HTTPPollTimeoutError` are now exported as values (they were types only), so `instanceof` works with an import from core.
