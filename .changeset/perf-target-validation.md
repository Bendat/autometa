---
"@autometa/config": patch
---

`perf.targets` refuses, as a config error, a port over 65535, a `*.` wildcard on an IP address and a
host no URL can hold. The load used to start and fail on them with `Invalid URL`.
