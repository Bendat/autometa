---
"@autometa/cli": patch
---

The standalone runtime checks a definitions manifest (AM1010) and reports step locations in a custom `--cache-dir` or `AUTOMETA_CACHE_DIR` as it does in the default cache folder; it only skips the check when `builder.sourcemap` is not `inline`.
