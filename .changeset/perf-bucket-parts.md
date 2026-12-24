---
"@autometa/messages": minor
"@autometa/cli": minor
---

A load's step figures say what made slow iterations slow (D-216, D-217): workers keep, per histogram bucket, the
summed time of each operation a step called and of the rest, outside requests, and merge them bucket by bucket. The
load-summary record keeps them per chart bar as `parts` (arrays aligned with the step's `operations`, to 0.01 ms),
and the exact mean parts of the typical iterations and the slow ones as `bands` (`p40-p60`, and `past-p95` or
`over-bound`). Histograms are kept as `offset` and `counts`, from the first bucket that holds a value to the last, and
`histogram.bucketsPerBar` says how many buckets a bar spans. A set-up step has no parts.
