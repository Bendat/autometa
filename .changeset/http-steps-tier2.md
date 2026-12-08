---
"@autometa/assertions": minor
"@autometa/suite-tree": minor
"@autometa/http": minor
---

Add the `@autometa/http/steps` shared engine and Tier 2 mapped business steps (`defineHttpSteps`, `httpOutcomeSteps`, `statusCodeParam`, `HttpStepsError`), D-37 fuzzy and property-aware `is.*` matchers (`ignored`, `present`, `absent`, `optional`, `nullable`, `arrayOf`, `schema`, `toBeUUID`, `toBeEmail`, `toBeURL`, `toBeJSON` and `is.not.*`), unique response phrase validation (`AM2529`), soft failure and fixture resolution helpers on `STEP_CONTEXT`, and Standard Schema v1 / OpenAPI spec helpers (`HTTP.getSpec()`, `HTTP.template()`) on `@autometa/http`.
