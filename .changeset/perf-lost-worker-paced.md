---
"@autometa/cli": patch
---

Performance mode: a worker lost before its share was done, with both open and paced groups, no longer has
its paced slots counted as open arrivals.
