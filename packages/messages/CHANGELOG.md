# @autometa/messages

## 0.1.0-rc.0

### Minor Changes

- 281bef1c: A feature that fails before any of its scenarios run is now written to the Messages stream. Pass `featureFailures` to `startMessagesFormatter` (or `MessagesMapper.start`) and each one becomes a failed `BEFORE_TEST_RUN` hook after `testRunStarted`: a `hook`, `testRunHookStarted` and a `FAILED` `testRunHookFinished` with the exception, which Cucumber's HTML formatter, pretty formatter and JUnit formatter all show. A new `application/vnd.autometa.feature-failure+json` attachment on that hook carries the feature's uri, the diagnostic code and the node (`FEATURE_FAILURE_MEDIA_TYPE`, `FeatureFailureRecord`, `featureFailureAttachment`, `FEATURE_FAILURE_SCHEMA`). No test case or pickle is invented.
- f8d81a08: Add `@autometa/messages`: a pure mapping from Autometa's typed events to Cucumber Messages (`meta`, `source`, `gherkinDocument`, `pickle`, `stepDefinition`, `hook`, `parameterType`, `testRunStarted`, `testCase`, `testCaseStarted`, `testStepStarted`, `testStepFinished`, `attachment`, `testCaseFinished`, `testRunHookStarted`, `testRunHookFinished`, `testRunFinished`), an NDJSON file sink, a literal-value redactor, and the reserved media types for Autometa's activity, assertion, HTTP exchange and scenario outcome records, with JSON Schemas for all but the HTTP exchange (which `@autometa/http` owns).
- 31755914: Add `@autometa/messages/testing`, a test-only entry for the owners of reserved media types: `validateRecord(schema, value)` lists what is wrong with a record, `assertValidRecord` throws on it, and `recordsOf(envelopes, mediaType)` reads the records of one media type out of a Messages stream. It checks against a draft 2020-12 JSON Schema with `ajv` (a new optional peer dependency, installed only by packages that import this entry; the main entry never touches it). The scenario-outcome record is now checked against its schema from what the mapper really writes.

  The reserved HTTP exchange record, schema and `httpExchangeAttachment` helper move out of this package: `@autometa/http` owns that record now. `HTTP_EXCHANGE_MEDIA_TYPE` stays, so a reader can still recognise the attachment. Nothing wrote or read the reserved shape, and this package has not been released.

### Patch Changes

- 8c26bb0f: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- e7479cd7: The Messages writer is more faithful to what ran. Only the step that called `Pending(...)` is `PENDING`; the steps after it stay `SKIPPED`, and the reason is read from the execution result and masked by the redactor in the outcome attachment too. A hook that first runs on a later attempt gets a revised `testCase`. A failure outside every step and hook (a world that will not build or dispose) is written on a synthetic `scenario lifecycle` hook step, so the scenario reads as failed. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle. Finishing the stream never throws on a write failure (it warns) and always closes the sink. The unreadable-feature warning starts with `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`, exported as `FEATURE_UNREADABLE_WARNING_CODE`.

  A retry whose plan did not change reuses the written test case's test step ids. A failure to write the end of the stream or to close the sink warns with `AUTOMETA_MESSAGES_FINISH_FAILED` (exported as `FINISH_FAILED_WARNING_CODE`) and names the file.

- Updated dependencies [8c26bb0f]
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
