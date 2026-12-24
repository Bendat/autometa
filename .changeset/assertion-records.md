---
"@autometa/assertions": minor
"@autometa/messages": minor
"@autometa/report": minor
"@autometa/http": minor
---

Every `ensure` assertion is now recorded on the step or hook it ran in, and the report lists a step's assertions in order:
a quiet count on a step that passed, open rows on one that did not. A passing record holds the matcher, label, place and
expected text, never the value checked beyond the `compared` summary; a failing one holds the redacted diff. The built-in
HTTP body, attribute and header steps record their assertions without values.

A matcher's error keeps the caller's line: recording makes room in `Error.stackTraceLimit` while a matcher runs, so a
stack can show a few more of Autometa's own frames than before.
