---
"@autometa/http": patch
---

The HTTP steps declare the table and the doc string they read, as suite-tree steps now must: `the headers are:`, `the query parameters are:`, `the request body is:`, `the response matches:`, `the response contains:`, and every mapped action and check. Each is optional, so a step that needs one and finds none still fails with its own `AM4505`. A doc string on the world is read as its `content` and `contentType`. Nothing changes for a feature.
