# @autometa/messages

Turns Autometa's typed test events into [Cucumber Messages](https://github.com/cucumber/messages), the canonical record of a run, and writes them as NDJSON.

- `MessagesMapper` is a pure state machine: events in, envelopes out. It reads and writes nothing.
- `startMessagesFormatter` listens on the event bus and writes the stream to an `EnvelopeSink` (`NdjsonFileSink` for a file).
- `ACTIVITY_MEDIA_TYPE`, `ASSERTION_MEDIA_TYPE`, `HTTP_EXCHANGE_MEDIA_TYPE` and `SCENARIO_OUTCOME_MEDIA_TYPE` name the records Autometa adds as attachments, with their types and JSON Schemas.

The mapping, the record shapes and worked examples are on the [Cucumber Messages reference page](https://bendat.github.io/autometa/docs/reference/messages). Most projects use it through `autometa run --format messages:reports/run.ndjson` and never import this package.
