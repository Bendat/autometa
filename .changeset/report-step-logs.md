---
"@autometa/report": patch
---

A step's log and console entries that follow one another now read as one log, not a row for each. A single short line
is shown beside its name (*Log · the app answered 200*); a longer log is one row, *Log · 3 lines*, closed on a step that
passed and open on one that did not, with console lines marked. Other attachments keep their place between runs of log.
