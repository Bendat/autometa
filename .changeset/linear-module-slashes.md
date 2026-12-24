---
"@autometa/config": patch
---

Trimming slashes from module paths and `--module` selectors now takes linear time. A long run of slashes inside one
could stall config resolution for minutes.
