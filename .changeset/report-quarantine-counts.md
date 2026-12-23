---
"@autometa/report": patch
---

A scenario a quarantine entry holds is counted as **Held**, not failed, as the terminal summary counts it: in the
report's ring, totals, bars, tree, filters, scenario and feature pages, history and the `autometa-report` output line.
A run whose only failures are held reads as passed. The history file gains the status letter `h`.
