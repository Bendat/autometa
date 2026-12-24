---
"@autometa/cli": patch
---

While a load runs, `autometa perf` shows a live line on a terminal, rewritten every second: virtual users, iterations
a second, p95 and error rate so far, and how far the load has got. It is cleared before the summary and left out
when the output is not a terminal.
