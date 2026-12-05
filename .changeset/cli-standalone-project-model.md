---
"@autometa/cli": minor
---

feat(cli): the standalone runtime places features and picks step files through the project model

`autometa run --standalone` (and `autometa run` when no native runner is found) now asks `featureEntry` from `@autometa/project/runtime`, the function the Vitest, Jest and Playwright adapters call, which node each feature runs on, which events, support and step files that node loads, and which steps environment it runs in. The visibility rules come from `@autometa/project/pure`; the CLI's own step-file discovery, group inference and scoping code is no longer on the default path. Step and support files are still bundled with esbuild, from your `builder` settings, but no file runs until a feature needs it.

- Support roots (`roots.support`, `roots.hooks`, `roots.app`, `roots.parameterTypes`) and `events` still load, as they always have in the standalone runtime.
- `AUTOMETA_MANIFEST` is read as the adapters read it: when it names a manifest, the profile and file lists come from that file. A manifest that lists every step is checked (AM1010) as in the adapters: the bundle's inline source map gives each step the file it was written in. With a custom cache folder or a `builder.sourcemap` other than `inline` the check is skipped for the run.
- `-g` and `-m` still narrow the step roots when the config has `modules.relativeRoots`.
- A step file no feature can see is no longer imported, so one that throws no longer stops the run with `AM1109`. The error now names the file that failed, not every file.
- A group feature whose group exports no steps environment runs in the only environment loaded, instead of stopping with "No steps environment found for group". With several environments and none for the group, the error names the node and the groups that have one.
- A project with features and no step files still runs and reports undefined steps.
- Temporary, for one minor release: `AUTOMETA_STANDALONE_LEGACY=1` goes back to the earlier code.
