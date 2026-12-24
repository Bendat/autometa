---
"@autometa/cli": patch
---

A load ignores the quarantine file, as designed: a quarantined `@perf` scenario that fails now fails the smoke pass,
and every failed iteration counts in the figures and thresholds. The header says
`quarantine is ignored under load: <scenario>` for each.
