---
"@autometa/messages": minor
"@autometa/cli": patch
---

A load-summary step carries `totalMs`, `meanMs` and `operations`: the HTTP calls made in that step by operation,
with their count and time, so a step's time outside requests (test code, fixtures, assertions, waits) can be told
from its requests'.
