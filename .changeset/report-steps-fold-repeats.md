---
"@autometa/report": patch
---

The Steps tab folds three or more HTTP exchanges in a row to one method and path into one line, as the Timeline does:
`GET /orders/{id} × 40`, with the slowest call's time, how many ended with an error status or no response, and Show calls
to unfold them. A log, screenshot or other attachment between two calls keeps them apart.
