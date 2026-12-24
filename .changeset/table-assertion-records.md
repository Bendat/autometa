---
"@autometa/assertions": patch
"@autometa/messages": patch
---

A passing table check's record now holds the compared table as cells: `compared: { columns, rows }`, where `rows` is
the subject's rows cut to the expected table's columns, redacted and capped at 2 KB (`truncated`). `rows` was a count.
