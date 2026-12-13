---
"@autometa/config": minor
---

New config key `reporting.report.accent`: the accent colour of Autometa Report, one of `indigo` (the default), `blue`, `cyan`, `ink`, `plum`, `magenta` and `orange`. It is an enum validated when the config loads, so an unknown name fails with the usual error that lists the valid ones. An environment can override it, and one that says nothing keeps the default's. `REPORT_ACCENTS`, `ReportAccentSchema` and the `ReportAccent` type are exported.
