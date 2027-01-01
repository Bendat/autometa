---
"@autometa/messages": minor
"@autometa/report": patch
---

A scenario view's hook item says its kind (`hook`, such as `beforeStep`), as its events say it. The report
reads it, so a `BeforeStep` hook after the first step is shown as a set-up hook, not an `After` one. A view
without it, written by an earlier version, shows the hook's label as it is.
