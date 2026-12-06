---
"@autometa/messages": minor
---

A feature that fails before any of its scenarios run is now written to the Messages stream. Pass `featureFailures` to `startMessagesFormatter` (or `MessagesMapper.start`) and each one becomes a failed `BEFORE_TEST_RUN` hook after `testRunStarted`: a `hook`, `testRunHookStarted` and a `FAILED` `testRunHookFinished` with the exception, which Cucumber's HTML formatter, pretty formatter and JUnit formatter all show. A new `application/vnd.autometa.feature-failure+json` attachment on that hook carries the feature's uri, the diagnostic code and the node (`FEATURE_FAILURE_MEDIA_TYPE`, `FeatureFailureRecord`, `featureFailureAttachment`, `FEATURE_FAILURE_SCHEMA`). No test case or pickle is invented.
