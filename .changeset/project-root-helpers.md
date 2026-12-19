---
"@autometa/project": minor
"@autometa/autometa": minor
---

`projectRoot()` and `fromProject(...segments)` give a step file, a hook or a step the project's folder, the one that holds `autometa.config.ts`, on the standalone runtime, Vitest, Jest and Playwright, whatever folder the command was started from. Autometa already recorded the folder before it imports a project's step files; these two functions read it, so a file that needs `data/menu.json` no longer walks up from `process.cwd()` or guesses with `__dirname` (undefined under Playwright, a cache folder on the standalone runtime) or `import.meta.url` (a syntax error under Jest). `fromProject` resolves its segments against the folder with `path.resolve`. Both are exported from `@autometa/autometa`, and from `@autometa/project` and `@autometa/project/runtime`. Called before a run has recorded the folder, they throw the new diagnostic AM1111, which says to call them during a run.
