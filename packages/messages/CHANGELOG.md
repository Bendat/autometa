# @autometa/messages

## 0.1.0-rc.0

### Minor Changes

- f8d81a08: Add `@autometa/messages`: a pure mapping from Autometa's typed events to Cucumber Messages (`meta`, `source`, `gherkinDocument`, `pickle`, `stepDefinition`, `hook`, `parameterType`, `testRunStarted`, `testCase`, `testCaseStarted`, `testStepStarted`, `testStepFinished`, `attachment`, `testCaseFinished`, `testRunHookStarted`, `testRunHookFinished`, `testRunFinished`), an NDJSON file sink, a literal-value redactor, and the reserved media types and JSON Schemas for Autometa's activity, assertion, HTTP exchange and scenario outcome records.

### Patch Changes

- e7479cd7: The Messages writer is more faithful to what ran. Only the step that called `Pending(...)` is `PENDING`; the steps after it stay `SKIPPED`, and the reason is read from the execution result and masked by the redactor in the outcome attachment too. A hook that first runs on a later attempt gets a revised `testCase`. A failure outside every step and hook (a world that will not build or dispose) is written on a synthetic `scenario lifecycle` hook step, so the scenario reads as failed. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle. Finishing the stream never throws on a write failure (it warns) and always closes the sink. The unreadable-feature warning starts with `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`, exported as `FEATURE_UNREADABLE_WARNING_CODE`.

  A retry whose plan did not change reuses the written test case's test step ids. A failure to write the end of the stream or to close the sink warns with `AUTOMETA_MESSAGES_FINISH_FAILED` (exported as `FINISH_FAILED_WARNING_CODE`) and names the file.

- Updated dependencies [6c0c368a]
- Updated dependencies [018f686e]
- Updated dependencies [448016fa]
- Updated dependencies [5b1e84a0]
- Updated dependencies [018f686e]
- Updated dependencies [2c356adf]
- Updated dependencies [5462ca51]
- Updated dependencies [39a36a48]
- Updated dependencies [88baf72c]
- Updated dependencies [606deadc]
  - @autometa/events@1.0.0-rc.5
  - @autometa/gherkin@1.0.0-rc.3
