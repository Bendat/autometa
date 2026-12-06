---
"@autometa/test-builder": minor
---

A recorded binding of an outline step may list rows the selection skipped (`skipped`). Registering such a row is no longer AM1010 (a stale manifest): nothing is bound for it because it does not run. A row that does run anyway (the worker's selection is not the one the manifest was written for) fails with AM1018 instead of being matched.
