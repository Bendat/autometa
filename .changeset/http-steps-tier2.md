---
"@autometa/assertions": minor
"@autometa/suite-tree": major
"@autometa/http": minor
---

Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), internal seam `@autometa/suite-tree/internal`, soft failure and fixture resolution helpers on the internal step context, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.

**Breaking change in `@autometa/suite-tree` (`AM2529`).** Every `response(phrase)` slot in one node chain (across nodes and attached step packs) must now have a unique phrase, even when `@autometa/http/steps` or `httpOutcomeSteps` is not attached. Existing suites that reuse the same `response("Order")` phrase on two differently named slots (`created: response("Order")`, `lookedUp: response("Order")`) now throw `AM2529` at declaration time: give each distinct slot its own phrase (`"Create Order"` vs `"Look Up Order"`). Redeclaring the same slot name with the same phrase on a descendant node, or re-attaching the same pack instance on a descendant, remains valid.
