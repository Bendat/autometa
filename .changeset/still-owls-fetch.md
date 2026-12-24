---
"@autometa/traces-fetch": major
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/messages": minor
"@autometa/report": minor
"@autometa/tracing": patch
---

Server traces in the report. `autometa traces fetch` reads your services' spans for a run's traces from the new `tracing.source` and keeps them in the run's Messages stream, masked, allow-listed and capped; Autometa Report shows them under each request. `tracing.attributes` and `tracing.logs` choose what is kept.

`@autometa/traces-fetch` is a new, optional package: add it to fetch traces.
