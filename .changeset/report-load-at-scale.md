---
"@autometa/report": minor
---

The Load tab stays readable when a step calls many operations (D-217). Where a step's time goes names the four
operations with the most time and outside requests, each once, without the scenario's name over every row, and folds
the rest behind `N other requests · x ms`, which opens them. A step's failed request thresholds are listed and the
passing ones are behind `N passed`. A step's wall-time line folds its operations the same way.

The Scenarios list starts collapsed, and opens on *Needs attention* when any scenario is flagged, worst first:
failed thresholds, then the share of failed iterations, then other flags.
