---
"@autometa/cli": patch
"@autometa/messages": minor
---

A load measures its generator: the event loop's delay a window a second and the CPU it took. When the p99 delay
stays at 50 ms or more for five seconds, the summary says the generator may be the bottleneck, and the load-summary
record holds the figures in an optional `generator`.
