---
"@autometa/core": minor
---

`httpClient`, `capturePlugin` and `scenarioExchanges` are exported from `@autometa/core` (and `@autometa/core/http`), with the `HttpClient`, `HttpClientOptions` and `CaptureOptions` types, so a project that uses core has the HTTP client as a suite tree fixture without installing anything else. `@autometa/env` is now a dependency of core, next to the suite tree.
