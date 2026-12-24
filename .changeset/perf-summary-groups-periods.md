---
"@autometa/cli": minor
---

`autometa perf`'s end-of-load summary now says a load's groups and periods. With two or more groups, a `Groups`
block has a line for each, worded as the report's Run details rows, with its iterations and errors. With
`perf.periods`, a `Periods` block compares each target with the baseline, the largest change first, or sets the
periods' figures side by side when there is no baseline. A target whose period threshold failed is marked `✗`.
