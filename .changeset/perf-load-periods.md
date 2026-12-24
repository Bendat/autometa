---
"@autometa/config": minor
"@autometa/messages": minor
"@autometa/cli": minor
"@autometa/report": minor
---

A load test can name periods, and bound and compare them.

- `perf.periods` names windows on the load's clock (`{ from, to, baseline? }`). An iteration counts in the period the time it was due falls in, and each period keeps its own figures.
- `perf.thresholds.periods.<name>` judges `run`, `scenarios`, `steps` and `operations` bounds on one period's figures.
- The header says the periods, the load-summary record carries them, and the report has a Periods card that compares each with the baseline.
- Periods that overlap, run backwards, name two baselines or pass the load's planned end are refused (AM3611).
