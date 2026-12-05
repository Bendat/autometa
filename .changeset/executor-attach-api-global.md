---
"@autometa/executor": patch
---

Publish `attach` and `tryGetAttachmentContext` on `globalThis` (`__AUTOMETA_EXECUTOR_ATTACH_API__`), next to the attachment context storage that was already there. A package that must not depend on the executor, such as the HTTP ledger in `@autometa/http`, uses it to attach a record to the running step. No change to the executor's exports.
