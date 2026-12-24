---
"@autometa/cli": patch
---

Under a load, undici's redirect interceptor composed onto the global dispatcher no longer follows a
redirect without the targets being checked: the `3xx` response comes back to the caller.
