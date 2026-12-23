---
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/report": minor
---

A standalone run records the environment (profile) it used in its Messages stream, as a run-level `application/vnd.autometa.run+json` attachment `{ "version": 1, "environment": "component" }` on `testRunStarted` (`default` when none is named). `@autometa/messages` exports its media type, schema and `runAttachment`, and `startMessagesFormatter` takes `environment`.

`autometa-report` reads it. Streams of different environments, or one with an environment and one without, are no longer combined as shards of one run (AM3413, naming both files); streams that record none combine as before. A history point records the environment, and appending a run whose environment differs from the latest point's is the warning AM3414 (the run is still appended). `buildReport` returns `warnings`. A history written without the field reads and appends as before.
