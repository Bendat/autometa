---
"@autometa/report": minor
---

A scenario has a Timeline tab beside its steps: a row for each hook and step on one time axis, with a bar for each HTTP
request a step made, from its start to the end of its response. Three or more requests in a row to one method and path
fold into a row with a tick for each, which unfolds. A bar is read on hover, or from the keyboard. The tab is there when
at least two steps or hooks ran, or one made at least two requests, and it shows nothing the Steps tab does not.
