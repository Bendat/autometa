---
"@autometa/executor": minor
---

feat(executor): export `hookMatchesTags`, the rule that decides whether a hook runs for a set of tags

A hook's `tags` entries are each a tag expression and the hook runs when any one matches; with none, or only blank ones, it always runs. The CLI reads a hook's model entry with this same function when it decides which features a saved file reaches, so the answer cannot drift from what a run does. It takes anything with an `options.tags` list.
