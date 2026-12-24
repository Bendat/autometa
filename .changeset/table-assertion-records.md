---
"@autometa/assertions": patch
---

A passing table check's record now holds the compared table: the subject's rows cut to the expected table's columns,
redacted and capped at 2 KB like any compared value.
