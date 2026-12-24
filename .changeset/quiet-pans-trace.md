---
"@autometa/tracing": major
"@autometa/http": minor
"@autometa/config": minor
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/report": minor
"@autometa/project": patch
"@autometa/autometa": minor
---

Trace context propagation. With `tracing: { propagate: true }` in the config, or `tracing: true` on an HTTP client, every request carries a W3C `traceparent`: one trace for each attempt of a scenario and a span id for each request. `tracing.sample` sets the share marked as sampled, `tracing.baggage` adds the run and scenario to a `baggage` header, and `tracing.link` gives Autometa Report an **Open trace** link. HTTP exchange records gain a `trace` field.

`@autometa/tracing` is a new package, installed with `@autometa/http`.
