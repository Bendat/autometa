---
"@autometa/report": patch
---

The Steps tab folds three or more HTTP exchanges in a row to one method and path into one line, as the Timeline does:
`GET /orders/{id} × 40`, with the slowest call's time, how many ended with an error status or no response, and Show calls
to unfold them. The line also says how many panel notes are inside it. A log, screenshot or other attachment between two calls keeps them apart.
A record or a coverage file that names a method or a path
is now masked once it is parsed, so a secret-shaped value written as a JSON escape is not shown by any view.
