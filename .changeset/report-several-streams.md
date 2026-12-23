---
"@autometa/report": minor
---

`autometa-report` builds one report, and one history point, from several Messages files, so a suite that ran in shards gets one report: `autometa-report reports/shard-*.ndjson`. `buildReport` and `readReport` take an array of paths too, and the run lists what each file said as `run.shards`. Files that are not one run (a scenario in two of them, a feature file that differs, another repository or revision) are the new AM3413.
