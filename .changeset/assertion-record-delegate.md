---
"@autometa/assertions": patch
"@autometa/executor": patch
"@autometa/messages": patch
"@autometa/suite-tree": patch
"@autometa/report": patch
---

The assertion record has an optional `delegate` field (`playwright`), for a check Autometa hands to
another library, and a custom matcher's context has `annotate(notes)` to say what its record holds.
The report reads `toContainText` as "contains text".
