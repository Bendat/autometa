---
"@autometa/executor": patch
---

Hooks with the same `order` at the same scope depth now run in the order they appear in the plan (registration order, with a group environment's inherited parent hooks first) instead of being sorted by their id strings. Ids are `hook-<n>` strings, so string comparison ran `hook-10` before `hook-9`, and an inherited root hook could run after a group hook depending on registration timing.
