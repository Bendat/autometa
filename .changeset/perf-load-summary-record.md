---
"@autometa/messages": minor
---

Part of performance mode (`autometa perf`, landing in stages): the load-summary record, one per load, with its media
type (`application/vnd.autometa.load-summary+json`) and JSON schema. The mapper writes records of the run as a whole
as attachments of the test run, just before it finishes. `@autometa/messages/internal` holds wording the cli and the
report share; it is not public API.
