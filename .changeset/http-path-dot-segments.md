---
"@autometa/http": patch
---

`.path({ ... })` refuses a value that would make a whole URL segment `.` or `..` (or `%2e` in either case), with AM4108, instead of sending a request that a URL resolves to a parent path. `jobs/{id}` is checked as `jobs` and `{id}`; `a.b`, `..a` and `v1.2` are still sent.
