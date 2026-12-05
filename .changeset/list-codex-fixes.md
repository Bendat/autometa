---
"@autometa/cli": patch
"@autometa/project": patch
---

fix(cli): `autometa list` fixes from review

- A tag on an `Examples` block now keeps its outline in `-t` selections (and so in the listing and matrix), as a run does. `@autometa/project` gives `ScenarioInput` an optional `exampleTags`, one list per Examples block, and `resolveProject` uses it.
- `-m` on a nested module (`-m api/cities/districts`) no longer reports its group as empty or drops its job from a `--by module` matrix.
- A group's `args` repeat the `-m` the listing was narrowed with, so the job runs only what was counted.
- An invalid `list` option now has a code, AM1016, and still exits 2.
- Shard weight counts only the example rows of the Examples blocks a tag expression keeps (`ScenarioInput.exampleRows`, `ScenarioModel.selectedExamples`).
- Feature paths with glob characters are escaped in the arguments `list` gives to `run`.
- Under Jest and Playwright, `autometa run` expands each feature argument (glob, relative to the working folder) and passes every file as an anchored, regex-escaped expression for exactly that file, so `case+1.feature` and the glob-escaped `case[[]1[]].feature` match only themselves. An argument that matches no file passes unchanged.
- `autometa run` starts Jest, Playwright and Vitest with Node from the runner's own JavaScript entry file, with the arguments as an array and no shell, so a regular-expression feature filter is not rewritten by `sh` or `cmd.exe`. Without a resolvable entry it falls back to the `.bin` command (through a shell on Windows only).
- `autometa list` also escapes `+` in a feature path (`case[+]1.feature`), which the glob expansion reads as a quantifier.
