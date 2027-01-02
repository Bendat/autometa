---
"@autometa/project": minor
"@autometa/cli": minor
---

Performance mode: `@perf` and `@perf:weight=<number>` are no longer reserved tags. A scenario tagged with them runs in
an ordinary run as any other, and joins a load under `autometa perf`. A `@perf:` tag the load does not read warns
(AM1028) with the tag it likely meant. A weight that is not a number above 0 is an integrity error (AM3604): `verify`
lists it, the preflight of `autometa run` prints it while the run goes on, and `--strict` stops the run on it.
