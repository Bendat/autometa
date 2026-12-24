---
"@autometa/cli": patch
---

A global dispatcher a suite sets during a load, in a `BeforeAll`, a hook or an earlier step, is now put
behind the targets guard, so undici's `request()` through it is checked. Before, only the next `fetch`
call guarded it.
