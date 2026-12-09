---
"@autometa/http": minor
---

Add `.path({ ... })` for route templates written with `{placeholders}`, as OpenAPI writes them: `http.route("v1/jobs/{jobId}").path({ jobId })`. The values are percent-encoded into the URL, and the request takes the route as its template, which the ledger records. The compiler checks the keys against the route and refuses the verb until every placeholder has a value; a route built at run time fails with AM4101 or AM4102 instead. `.route(...)` segments written with `{braces}` that `.path` never fills now fail at send with AM4101 rather than going out with the braces in the URL.
