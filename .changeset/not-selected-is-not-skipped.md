---
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/playwright-loader": minor
"@autometa/project": minor
---

A scenario the tag filter leaves out is **not selected**, not skipped. The standalone terminal report no longer lists one: the summary line counts them (`Not selected: 312`), apart from `Total` and `Skipped`, and `--verbose` lists each one. `AutometaReporter` for Playwright does the same, and lists them with its `notSelected` option. The Messages file and listener events are unchanged.

`autometa env check` calls a node whose `requires` is not met `pending`, the word the run uses for its scenarios, in place of `skipped`: the node status and `counts.pending` of `autometa.env-check/v1` change with it. It no longer counts the scenarios `test.skipTag` skips.

AM1201, an unknown group in `-g`, suggests `-m` when the value names a module.
