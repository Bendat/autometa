---
"@autometa/config": minor
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/report": minor
---

`perf.groups` runs several load models side by side (D-220): each group selects its scenarios with a tag
expression and has its own model, `startAt` and `warmUp`. It is exclusive with `perf.model`, which behaves as
before. A scenario that no group or two groups select is refused (AM3610), and limits apply to the peak of the
groups together. The load-summary record holds `groups`, one at least (a load with `perf.model` is one group,
`default`), each with its model, start, warm-up and measured span, and each scenario names its group; the report
reads them, and narrows the scenarios to one.
