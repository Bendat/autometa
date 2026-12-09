---
"@autometa/http": minor
---

Add `res.expect(...)`, a hard precondition on a response's status. It takes a status (`202`), a status class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`) or a list of these, returns the response when the status matches, and otherwise throws an `HTTPStatusError` (AM4103) with the method, URL and status (masked like the request it holds) and the exchange attached. A status, a class or a list narrows `res.status` and `res.data` on a request typed by `.returns({ ... })`. A response with the wrong status still resolves, so a step that never checks it passes; `.expect` is how it checks. An expectation that is not one fails with AM4104. The HTTP error classes move to their own module and are re-exported unchanged.
