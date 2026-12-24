---
"@autometa/executor": minor
"@autometa/messages": minor
"@autometa/cli": minor
"@autometa/report": minor
---

A load tells two scenarios of one name in two features apart (D-217): the executor names a feature's file in its
suite metadata (`uri`), `autometa perf` keys each scenario by its file and full name (in its workers too), and the
load-summary record carries `uri` on each scenario and step. The report's Load tab lists such twins as two rows,
each with its file, and narrows its scenarios to a group or module with the Features tab's picker when the report has
the project's groups.
