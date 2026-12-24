---
"@autometa/cli": minor
---

`autometa perf --workers <n>` spreads a load over worker processes (PF38): each drives its share of the model with
its own clock and sends what it measured once a second, and the summary, live line and thresholds read the sum. The
smoke iteration runs once in the main process; each worker runs its own set-up. More workers than virtual users is
refused (AM3607), and a worker that ends early stops the load (AM3608).
