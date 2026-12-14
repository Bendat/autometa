---
"@autometa/suite-tree": minor
"@autometa/autometa": minor
---

A matcher's verdict may carry `actual` and `expected`. When a check returns them, a failure prints `Received:` and `Expected:` from those, instead of the whole subject, so a matcher on a large or sensitive subject (an HTTP response with its request's headers) never prints it. A check that returns neither fails as before. `defineMatcher` takes a third type parameter, `Narrowing` (default `never`, so existing matchers are unchanged), for a matcher that proves something about its subject: on a hard, positive chain the subject is narrowed after it passes, under `.not` and on a soft chain it is not, and the node's own matchers stay on the narrowed chain. `Narrowing` and `MatcherVerdict` are exported from `@autometa/autometa`. A matcher that names a `Narrowing` must have a synchronous `check`.
