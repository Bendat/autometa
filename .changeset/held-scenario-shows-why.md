---
"@autometa/messages": patch
---

The terminal report shows why a held (quarantined) scenario failed. Under the `◇` line it now writes the scenario's steps
and the last error, as for a failed scenario, in `autometa run --standalone` and the Playwright `AutometaReporter` alike.
