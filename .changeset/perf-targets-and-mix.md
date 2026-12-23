---
"@autometa/cli": patch
---

Performance mode keeps a load to its targets and weights its mix: a request to an origin the environment's
`perf.targets` does not list is refused before it is sent and stops the load (AM3601), from a client or a direct
`fetch`. A scenario joins the load with `@perf` or any `@perf:` tag, `@perf:weight=N` sets its share (AM3604 for a
weight that is not a positive number), and an outline's rows share its weight.
