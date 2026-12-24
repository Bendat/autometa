---
"@autometa/cli": patch
---

`perf.warmUp` runs the load's model unmeasured for that long after the smoke gate, so connection pools and caches
are warm before anything is measured; the measured load then starts from the beginning of the model with the
same pick sequence for its seed. The warm-up counts toward `perf.limits.duration`.
