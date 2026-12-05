---
"@autometa/project": minor
---

A definitions manifest records each step root's glob (`files.stepGlobs`), and `bind` (with `root`, which `featureEntry` passes) expands it again once per process: a step file added after the manifest was written, or listed and gone, is AM1010 naming the file, instead of going unseen and showing its steps as undefined. `writeManifest` prunes the project's folder to the newest ten manifests (`keep`, `MANIFESTS_KEPT`), never the one just written. Definition and hook ids no longer depend on the process: `featureEntry`'s plan (`entry.plan`, `entry.visibleSteps`) carries the ids the model gives each step and hook, not the builder's `step-<n>` and `hook-<n>` counter, so every worker, the plan and the Messages stream name a definition the same way. New: `deriveHookIds` (`/pure`, and the root entry), `withStableIds` and `LiveDefinitions.hookIdOf` (`/rc`).
