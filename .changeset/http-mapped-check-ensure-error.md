---
"@autometa/http": patch
---

A failed check in a mapped HTTP step (`@autometa/http/steps`) is now an `EnsureError` from `@autometa/assertions`, the class every other failed assertion throws. `MappedCheckError` extends it and keeps its message, so `instanceof EnsureError` and the reporters treat a mapped failure like any other, and the error carries the response status as `actual`.
