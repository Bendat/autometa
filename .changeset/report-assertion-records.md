---
"@autometa/report": patch
---

The report draws assertion records under their count, before a step's logs and attachments, and draws a failed
comparison's diff once, from the record, with object keys in one order. A `Matcher: check` line names the record's
matcher or is left out, and a row whose record says a value was masked says *values
masked*, a table check draws its compared cells as a table. The error beside a diff no longer
prints the `Expected:` and `Received:` lines, and attachments are named in words (*Log*, *Console*, *Text*),
with the media type on hover. A caught assertion's record
takes nothing out of a different error.
