---
"@autometa/report": minor
---

The Load tab's verdict card holds the gate line (D-218 L3): a sentence that never quotes a name ("1 of 4 thresholds
failed: a step's p95."), the failed thresholds as rows worst first (five, then "N more failed"), the held ones folded
to one line, and the run's flags in one quiet amber line. Pressing a failed row picks the evidence the lead card shows,
which loses its "and N more failed" picker and gains a failed step's slow-against-typical bars. The thresholds table
moves to Run details as "All thresholds". `VerdictCard`, `GateLine`, `Row` and `FoldList` are in the shared
design-language module.
