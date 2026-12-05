---
"@autometa/executor": patch
---

A step whose parameter transforms include an async one that rejects, followed by one that throws, now fails with the thrown error and nothing else. Before, the async transform's rejection went unhandled and Node 22 ended the whole run.
