---
"@autometa/executor": patch
---

A step that times out now runs its step-end finalizers before it fails. Previously the handler was simply abandoned, so an awaited `ensure.eventually` kept polling to its own budget after the step had already failed, and soft failures and un-awaited assertion checks from that step were never reported. The step still fails with the timeout error as the primary error; an error from the finalizers is attached as its `cause`.
