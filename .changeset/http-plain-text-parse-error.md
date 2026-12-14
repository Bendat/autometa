---
"@autometa/http": patch
---

The error for a response body that is not JSON, thrown when plain text responses are off, now quotes the start of the body as plain text. It no longer colours it with `cli-highlight`: an exception message goes to reports, JSON documents and logs, where the colour codes showed as escape sequences. `cli-highlight` is no longer a dependency of `@autometa/http`, which also takes about 100 ms off the time `@autometa/http` takes to load.
