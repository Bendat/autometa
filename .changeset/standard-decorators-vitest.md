---
"@autometa/vitest-plugins": minor
"@autometa/vitest-executor": patch
---

Standard (TC39) decorators and `accessor` fields in step files now compile under Vitest. Vite compiles a project's TypeScript with `target: "esnext"` unless told otherwise, and esbuild leaves decorators as they are for that target, so a decorated step file failed to parse. The `autometa()` plugin now sets `esbuild.target` to `es2022` when the project's Vite config sets none, which makes esbuild lower them (Vite 5.3 or later, which brings esbuild 0.21). A target the project sets, or `esbuild: false`, is left alone.

The supported range widens to Vitest `^4.0.0` and Vite `^7.0.0` (`@autometa/vitest-plugins`: `vite@^5.0.0 || ^6.0.0 || ^7.0.0`, `vitest@^1.0.0 || ^2.0.0 || ^3.0.0 || ^4.0.0`; `@autometa/vitest-executor`: the same `vitest` range). Verified with Vitest 3.2 (Vite 6) and Vitest 4.1 (Vite 7). Vitest 5 (Vite 8) is not admitted: Vite 8 compiles TypeScript with Oxc, which does not lower standard decorators.
