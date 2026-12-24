---
"@autometa/tracing": minor
"@autometa/errors": patch
"@autometa/report": patch
"@autometa/suite-tree": patch
"@autometa/config": minor
"@autometa/events": minor
"@autometa/executor": minor
"@autometa/http": minor
"@autometa/cli": patch
"@autometa/project": patch
"@autometa/autometa": minor
---

Export a run's spans to your tracing backend. With `tracing: { export: true }`, scenarios, steps, hooks and HTTP requests are sent over OTLP/HTTP as the run goes on, on every runtime, so your services' spans nest under the request and step that caused them. The endpoint and headers come from the `OTEL_EXPORTER_OTLP_*` variables or from `tracing.export`. Export turns `tracing.propagate` on unless it is `false`, and a backend that cannot be reached is a warning (AM4601), never a failed run. A credential-looking header in `tracing.export.headers` is warned about (AM4602). Scenario, step and hook events gain `attemptScope`, one object for each attempt.
