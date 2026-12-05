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
- Under Playwright, `autometa run` passes an argument that names an existing file as an anchored, regex-escaped path, so a file such as `case+1.feature` matches only itself.
