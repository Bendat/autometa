---
"@autometa/cli": patch
"@autometa/vitest-plugins": patch
---

Paths and feature text written into generated modules now have `<`, U+2028 and U+2029 escaped. The values they hold
are unchanged.
