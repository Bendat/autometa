---
"@autometa/cli": patch
---

The load's allow-list guard no longer uses a `Proxy` over the dispatcher, so one with private fields, such
as undici's `RetryAgent`, closes under a load. A request that names no absolute URL is refused (AM3601),
as is a dispatch that names no origin, and a `Request` carrying a dispatcher of its own has its redirects
checked.
