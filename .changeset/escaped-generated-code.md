---
"@autometa/cli": patch
"@autometa/jest-transformer": patch
"@autometa/playwright-loader": patch
---

Paths and feature text written into generated code now have `<`, U+2028 and U+2029 escaped. The values they hold are
unchanged.
