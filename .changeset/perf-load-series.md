---
"@autometa/messages": minor
"@autometa/cli": minor
"@autometa/report": minor
---

A load now shows how it went over time.

- The load summary has a `series`: windows of one width on the load's clock, 600 at most, each with every group's arrivals, completed, errors, dropped and active users, and the p95 of each target a threshold bounds and of each scenario (up to 40 scenarios).
- The report's Load tab has an **Over time** section: completed a second per group with the planned rate, and p95 per gated target with its bound, over one time axis, readable from the keyboard.
- The perf worker protocol is version 4.
