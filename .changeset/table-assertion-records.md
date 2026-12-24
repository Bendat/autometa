---
"@autometa/assertions": patch
"@autometa/messages": patch
---

A passing table check's record now also holds the compared table: `compared.cells`, the subject's rows cut to the
expected table's columns, as text, redacted and capped at 2 KB (`truncated`). `columns` and `rows` are unchanged.
