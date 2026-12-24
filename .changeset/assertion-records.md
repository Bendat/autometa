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

The built-in HTTP status steps record their check ("status is 201").

The stack of a failed matcher now starts at the line that called it, without the matcher's own frames;
`AUTOMETA_STACK=full` keeps them.
