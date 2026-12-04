---
"@autometa/datetime": patch
---

Fix the ESM build failing under plain Node with "Named export 'isValidDate' not found". `iso-datestring-validator` is a CommonJS package, so it is now loaded through its namespace/default export instead of named imports.
