---
"@autometa/cli": patch
---

`abortOnFail` on a load's threshold stops the load: the bound is checked once a second on the figures so far,
once its `delay` has passed (30 seconds unless set), and the first failure stops new iterations, prints the
figures so far with the threshold that stopped it, and exits with 8.
