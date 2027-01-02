---
"@autometa/report": minor
---

Performance mode: the report draws a run's load summary in a new Load tab. The Overview has a line for it, and a run
with a load and no scenarios of its own opens on it.

- **Verdict:** a gate line that says what failed without quoting names ("1 of 4 thresholds failed: a step's p95."),
  the failed thresholds as rows, worst first, and the held ones folded to one line. Pressing a failed row shows its
  evidence. The card also names a `stopOnFail` bound or a worker that stopped the load, a worker the grace ended, and
  the iterations abandoned. The full thresholds table is under Run details as "All thresholds".
- **Over time:** completed iterations a second per group against the planned rate, and the p95 of each bounded
  target against its bound, on one time axis, readable from the keyboard.
- **Periods:** a card that compares each period with the baseline, failed targets first.
- **Scenarios and steps:** the Scenarios list opens on _Needs attention_ when anything is flagged, worst first. Rows
  carry at most three chips (`Failed · step p95 1.55 s`, `Errors · 9`) and the p95 against a scenario's own bound.
  Same-named scenarios of two features are two rows, each with its file, and the Features tab's picker narrows the
  list to a group or module.
- **Where a step's time goes:** the operations with the most time and the time outside requests, the rest folded
  behind `N other requests`. For a slow or failed step, two bars compare its typical iterations with its slowest 5%,
  or with those over its bound, part by part. A request threshold that several steps call says "Called by N steps".
- **Examples:** a scenario's and an error group's example iterations, each opening as a scenario view with its steps,
  HTTP exchanges and logs. A failed bound's card, and a stopped load's, links to one.
- **Run details:** whether every iteration recorded its assertions, so latencies include the cost, and whether the
  generator or the command's own process fell behind.
- Red marks only what failed, amber a flag, and green a pass. Sections with nothing in them are left out, and long
  summaries are clamped to two lines, shown whole on hover or focus.
- Two streams that each hold a load are refused when combined into one report.
