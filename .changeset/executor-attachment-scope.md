---
"@autometa/executor": patch
---

`attach()` records nothing once its step or hook has ended, even from a handler that kept running after a timeout. A failing hook's `durationMs` is measured when the handler settles, before `onError` listeners run. New export: `createAttachmentScope`.

A failing step's `durationMs` is likewise measured before `onError` listeners run.
