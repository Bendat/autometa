---
"@autometa/cli": patch
"@autometa/messages": patch
"@autometa/report": patch
---

A load counts an iteration as a late start only when it started more than 50 ms after it was due, the loop delay
generator health holds healthy. Before, any start more than 1 ms late counted, so ordinary timer jitter was flagged on
a healthy run: a sample load on loopback showed about 550 late starts of 970 iterations. The terminal summary says
`N iterations started more than 50 ms late`, and the report's Late starts flag and the load-summary record's `late`
follow the same rule. A late start's latency still counts from when it was due.
