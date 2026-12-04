---
"@autometa/vitest-plugins": patch
"@autometa/vitest-executor": patch
---

Widen the supported Vitest range to `^1.0.0 || ^2.0.0 || ^3.0.0` (and Vite to `^5.0.0 || ^6.0.0` for the plugin), and declare the `vitest` peer on `@autometa/vitest-executor`. Verified against Vitest 1.4, 2.1 and 3.2 (Vite 5 and 6).
