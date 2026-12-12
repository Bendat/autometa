# @autometa/messages

## 1.0.0-rc.0

### Major Changes

- 9b341eb21: A suite-tree step's text may be a `RegExp`, with the same options as a Cucumber expression. Its capture groups arrive as strings, then the world, and no parameter type converts them; an optional group that did not take part is `undefined`. A step with the `g` or `y` flag is refused at registration (AM2502). `autometa steps`, the project manifest and the Messages stream show a RegExp step as `/source/flags`, typed `REGULAR_EXPRESSION`; the Messages pattern for a RegExp step in a builder project is written the same way, so its source now carries the slashes and flags. A RegExp step matches with its own pattern, so two parameter types that share a group's pattern cannot refuse it. `autometa verify` checks a suite-tree RegExp step's arguments the same way: its groups stay strings and no parameter type's transformer is called on them.

### Minor Changes

- 281bef1cd: A feature that fails before any of its scenarios run is now written to the Messages stream. Pass `featureFailures` to `startMessagesFormatter` (or `MessagesMapper.start`) and each one becomes a failed `BEFORE_TEST_RUN` hook after `testRunStarted`: a `hook`, `testRunHookStarted` and a `FAILED` `testRunHookFinished` with the exception, which Cucumber's HTML formatter, pretty formatter and JUnit formatter all show. A new `application/vnd.autometa.feature-failure+json` attachment on that hook carries the feature's uri, the diagnostic code and the node (`FEATURE_FAILURE_MEDIA_TYPE`, `FeatureFailureRecord`, `featureFailureAttachment`, `FEATURE_FAILURE_SCHEMA`). No test case or pickle is invented.
- f8d81a086: Add `@autometa/messages`: a pure mapping from Autometa's typed events to Cucumber Messages (`meta`, `source`, `gherkinDocument`, `pickle`, `stepDefinition`, `hook`, `parameterType`, `testRunStarted`, `testCase`, `testCaseStarted`, `testStepStarted`, `testStepFinished`, `attachment`, `testCaseFinished`, `testRunHookStarted`, `testRunHookFinished`, `testRunFinished`), an NDJSON file sink, a literal-value redactor, and the reserved media types for Autometa's activity, assertion, HTTP exchange and scenario outcome records, with JSON Schemas for all but the HTTP exchange (which `@autometa/http` owns).
- 317559142: Add `@autometa/messages/testing`, a test-only entry for the owners of reserved media types: `validateRecord(schema, value)` lists what is wrong with a record, `assertValidRecord` throws on it, and `recordsOf(envelopes, mediaType)` reads the records of one media type out of a Messages stream. It checks against a draft 2020-12 JSON Schema with `ajv` (a new optional peer dependency, installed only by packages that import this entry; the main entry never touches it). The scenario-outcome record is now checked against its schema from what the mapper really writes.

  The reserved HTTP exchange record, schema and `httpExchangeAttachment` helper move out of this package: `@autometa/http` owns that record now. `HTTP_EXCHANGE_MEDIA_TYPE` stays, so a reader can still recognise the attachment. Nothing wrote or read the reserved shape, and this package has not been released.

- b4c11870f: The Messages stream now masks with the redactor of `@autometa/env`, so one run has one redactor and one mask. A value declared `.secret()` in any env the run read is masked in `run.ndjson` (as written, URL-encoded, base64 and in a query string) with its key's mask, `‹CAFE_TOKEN›`, as errors, `log` and the HTTP capture already did. Before, the stream knew only environment variables with secret-looking names, and masked them with `***`.

  `--format messages` registers those named variables with the env redactor under their own names (`SERVICE_TOKEN` is masked as `‹SERVICE_TOKEN›`), as the fallback D-55 item 5 keeps. A base64 attachment is masked too, searched as bytes with `redactBytes`.

  `@autometa/messages` drops `createLiteralRedactor`, `REDACTION_MASK`, the `Redactor` type and the `redact` option of the mapper and the formatter. A tool that writes the stream from code calls `registerSecrets({ NAME: value })` from `@autometa/env`. A value shorter than six characters is no longer masked (the floor was three).

  The removals are a public API change, which would be a major bump. The bump is `minor` because `@autometa/messages` is unreleased (0.0.0): nothing published changes.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- e7479cd7a: The Messages writer is more faithful to what ran. Only the step that called `Pending(...)` is `PENDING`; the steps after it stay `SKIPPED`, and the reason is read from the execution result and masked by the redactor in the outcome attachment too. A hook that first runs on a later attempt gets a revised `testCase`. A failure outside every step and hook (a world that will not build or dispose) is written on a synthetic `scenario lifecycle` hook step, so the scenario reads as failed. Outline rows that differ only in a data table or doc string are matched to their own Cucumber pickle. Finishing the stream never throws on a write failure (it warns) and always closes the sink. The unreadable-feature warning starts with `AUTOMETA_MESSAGES_FEATURE_UNREADABLE`, exported as `FEATURE_UNREADABLE_WARNING_CODE`.

  A retry whose plan did not change reuses the written test case's test step ids. A failure to write the end of the stream or to close the sink warns with `AUTOMETA_MESSAGES_FINISH_FAILED` (exported as `FINISH_FAILED_WARNING_CODE`) and names the file.

- Updated dependencies [c97b071b9]
- Updated dependencies [8c26bb0f5]
- Updated dependencies [ae0dfe1bb]
- Updated dependencies [8b7d92250]
- Updated dependencies [3fa9189a2]
- Updated dependencies [6c0c368a1]
- Updated dependencies [018f686e4]
- Updated dependencies [448016fa7]
- Updated dependencies [5b1e84a01]
- Updated dependencies [3bcffc028]
- Updated dependencies [018f686e4]
- Updated dependencies [4705c95d1]
- Updated dependencies [2c356adfd]
- Updated dependencies [5462ca51f]
- Updated dependencies [39a36a488]
- Updated dependencies [b124a885e]
- Updated dependencies [88baf72cf]
- Updated dependencies [606deadc7]
- Updated dependencies [e6b5f88c7]
- Updated dependencies [bce4f5bbe]
- Updated dependencies [52ebafc0b]
- Updated dependencies [c5b0b06fe]
- Updated dependencies [e7ac67526]
  - @autometa/env@0.1.0-rc.0
  - @autometa/events@1.0.0-rc.5
  - @autometa/gherkin@1.0.0-rc.3
