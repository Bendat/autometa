---
"@autometa/config": minor
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/report": minor
---

`perf.groups` runs several load models side by side (D-220): each group selects its scenarios with a tag
expression and has its own model, `startAt` and `warmUp`. It is exclusive with `perf.model`, which behaves as
before. A scenario that no group or two groups select is refused (AM3610), limits apply to the peak of the groups
together, the load-summary record lists the groups and each scenario's group, and the report narrows the
scenarios to one.
