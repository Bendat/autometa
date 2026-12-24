---
"@autometa/messages": minor
"@autometa/cli": minor
---

A load's step figures say what made slow iterations slow (D-216): each bucket of a step's histogram keeps the summed
time of each operation the step called and of the rest, outside requests, as `bucketParts` in the load-summary
record. It is aggregate, so workers' figures merge bucket by bucket; a bucket's parts over its count is the mean
composition of one iteration in it. A set-up step has none.
