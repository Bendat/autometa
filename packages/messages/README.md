# @autometa/messages

Turns Autometa's typed test events into [Cucumber Messages](https://github.com/cucumber/messages), the canonical record of a run, and writes them as NDJSON.

- `MessagesMapper` is a pure state machine: events in, envelopes out. It reads and writes nothing.
- `startMessagesFormatter` listens on the event bus and writes the stream to an `EnvelopeSink` (`NdjsonFileSink` for a file).
- `ACTIVITY_MEDIA_TYPE`, `ASSERTION_MEDIA_TYPE`, `FEATURE_FAILURE_MEDIA_TYPE`, `HTTP_EXCHANGE_MEDIA_TYPE` and `SCENARIO_OUTCOME_MEDIA_TYPE` name the records Autometa adds as attachments. This package defines the types and JSON Schemas of the activity, assertion, feature-failure and scenario-outcome records; the HTTP exchange record is owned by `@autometa/http`.
- `startMessagesFormatter({ featureFailures })` writes a feature that failed before its scenarios ran (no steps environment for its node) as a failed `BEFORE_TEST_RUN` hook with a feature-failure attachment, which Cucumber's HTML, pretty and JUnit formatters show. It has no test case.
- `@autometa/messages/testing` is a test-only entry for the owner of a record: `validateRecord`, `assertValidRecord` and `recordsOf` check records against a schema and read them from a stream. It needs `ajv` (an optional peer dependency).

The mapping, the record shapes and worked examples are on the [Cucumber Messages reference page](https://bendat.github.io/autometa/docs/reference/messages). Most projects use it through `autometa run --format messages:reports/run.ndjson` and never import this package.
