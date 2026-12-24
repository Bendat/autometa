---
"@autometa/http": minor
"@autometa/config": minor
"@autometa/cli": patch
---

During a load, a client created without a transport sends with the undici transport (D-210, D-213): `perf.transport`
takes `"undici"` (the default) or `"fetch"`, and the header names it. A client given its own transport keeps it. The
seam is internal shared state (in `@autometa/http/internal`, not public API) that only `autometa perf` installs, restored (and
its connections closed) however the load ends. `@autometa/cli` depends on `undici` directly.
