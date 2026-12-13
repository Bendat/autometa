---
"@autometa/http": patch
"@autometa/suite-tree": patch
"@autometa/scopes": patch
"@autometa/project": patch
---

A step of a `defineHttpSteps(...)` mapping is now located in your mapping file, at the line of the `defineHttpSteps(` call. It was a line of `@autometa/http`, the same one for every mapped step, so `autometa steps` (AM2102, AM2107), the step definitions the executor reports and the failure of a check all named the package and not your file. The `mapped in …` location of a failed check and the location in front of an `AM43xx` / `AM45xx` message also named the package, rather than your file, when `@autometa/http` was an installed copy or a split `dist/chunk-*` file, because the frames were skipped by their path text; they are now judged by the owning package's name, as the other call sites are. The path is relative to the project root, with `/`, worked out when a message is built: a host imports step files before the tree knows the project, so `@autometa/project` now records the root (shared state `@autometa/project/root`) before it imports them, in `featureEntry`, `featureEntrySync` and `loadProject`. `captureCallSite` in `@autometa/scopes` takes a `through` option (package names whose files are skipped, source or built), and `@autometa/suite-tree/internal` gains `captureSourceOutside` and `withStepSource` for a library that registers steps on a project's behalf.
