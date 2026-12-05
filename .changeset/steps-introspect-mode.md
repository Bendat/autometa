---
"@autometa/cli": minor
"@autometa/http": minor
"@autometa/project": patch
---

feat(cli): `autometa steps` imports step files in introspection mode, and review fixes

- `autometa steps` loads the project in introspection mode, as the `run` preflight does: importing a step file cannot connect, spawn, listen or write outside the temp and cache folders. What a file did is a warning (AM1101 to AM1105) in the report, printed as in the preflight; `--strict` exits 4 on them. A file stopped half-way is listed under "Not checked" (JSON: `unchecked`), and the undefined steps it may define are left out. A file that throws, or calls a guarded API (AM1108), exits 3 and the message names the file and what it threw.
- `@autometa/http` refuses to send a request while a project is being imported (AM1108), the first caller of `guardIntrospection`'s contract.
- A step file that fails on a module only the runner resolves (a Vite alias, a runner-mapped path) gets an AM1109 detail saying that Autometa imports step files with jiti, not through the runner.
- A feature glob that matches no file now selects nothing instead of the whole project (`autometa steps`, the preflight and the manifest).
- Warnings in the `steps` text report show the definition's file and line (AM2106 and the other plan warnings).
- The loader (`importIntrospected`) now collects unhandled rejections raised while a file is imported, and in the tick after, as that file's findings (AM1108 for a guard refusal, else AM1109) instead of letting Node end the process, then restores the previous listeners. An unawaited `http.poll()` or any async function that calls the guard is covered.
