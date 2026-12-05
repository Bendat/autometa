---
"@autometa/messages": minor
---

Add `@autometa/messages`: a pure mapping from Autometa's typed events to Cucumber Messages (`meta`, `source`, `gherkinDocument`, `pickle`, `stepDefinition`, `hook`, `parameterType`, `testRunStarted`, `testCase`, `testCaseStarted`, `testStepStarted`, `testStepFinished`, `attachment`, `testCaseFinished`, `testRunHookStarted`, `testRunHookFinished`, `testRunFinished`), an NDJSON file sink, a literal-value redactor, and the reserved media types for Autometa's activity, assertion, HTTP exchange and scenario outcome records, with JSON Schemas for all but the HTTP exchange (which `@autometa/http` owns).
