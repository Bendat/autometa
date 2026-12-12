---
"@autometa/project": patch
---

The conformance kit's `ExpectedScenario.status` accepts `skipped`, for a scenario a step ended with `skip(reason)` or whose node's `requires` the profile does not meet. The new `behaviour/skip-and-requires` case checks that every host reports both as skipped, and records that Jest reports a skipped scenario as passed.
