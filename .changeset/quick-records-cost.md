---
"@autometa/assertions": patch
---

Assertion records cost much less: a call site is resolved once for each place in the code, and is
read only for a row that is written. Records are unchanged.
