---
"@autometa/http": minor
"@autometa/env": minor
"@autometa/config": minor
"@autometa/report": minor
"@autometa/cli": minor
"@autometa/project": minor
---

feat(http): record redirect hops and mask by name. The fetch transport now follows redirects itself (at most 10, as fetch does for the method, the body and the credential headers a hop to another origin drops), records each hop on `response.redirects` and in the ledger's record, and shows hops in failed checks, the `capture` attachment and the report ("2 redirects", collapsed). `redirects: "manual"` (on the client, `.redirects("manual")` or one request) returns the 3xx as the response. A chain of more than 10 redirects, or a `Location` that cannot be followed, is `AM4113`.

`mask` on the HTTP client (and `reporting.mask` in the config) masks headers, query parameters and JSON field paths by name wherever an exchange is recorded: `mask: { headers, query, fields }`, with `*` and `**` in field paths (`**.password`). The signed-URL query parameters (`X-Goog-Signature`, `X-Amz-Signature`, `sig` and the other cloud ones) are masked without being asked. Scopes: the config, then the client, then a rule with `where` (an operationId or `"METHOD /path/{param}"`), then one request's own `mask`; the most specific wins, and `reveal` shows a name a wider scope masks (the config takes none: `AM4115`; the report marks the value "shown by rule"). A declared secret is never revealed. An option that is not valid is `AM4114`.
