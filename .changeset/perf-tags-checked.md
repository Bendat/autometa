---
"@autometa/project": minor
"@autometa/cli": minor
---

Performance mode: `@perf` and `@perf:weight=<number>` are no longer reserved tags. A scenario tagged with them runs
in an ordinary run as any other, and joins a load under `autometa perf`. A `@perf:` tag the load does not read warns
(AM1028) with the tag it likely meant, and a weight it cannot use is an integrity error (AM3604), which `verify` lists
and `--strict` stops a run on.
