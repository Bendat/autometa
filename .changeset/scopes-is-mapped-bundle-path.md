---
"@autometa/scopes": patch
---

Exports `isMappedBundlePath(file)`: true when a file the CLI bundled sits in a cache folder whose frames call-site capture maps back to the user's own file. The CLI's standalone runtime uses it to know when a step's `source.file` can be trusted for the manifest's AM1010 check.
