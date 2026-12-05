---
sidebar_position: 5
---

# Running without the CLI

`autometa run` is one way to start a test run. You can also start the runner directly, with `pnpm exec vitest run`, from an editor's test panel, or from CI that calls the runner itself. Both ways reach the same answer about which node a feature belongs to and which step files it loads, because both run the same code from `@autometa/project`.

## The manifest

When `autometa run` starts, it resolves the project once and writes the result as a **manifest**: the project model as JSON, in the cache folder, named by its `rev`.

```text
node_modules/.cache/autometa/manifests/3f9c1a7b2d4e.json
```

It then starts the runner with `AUTOMETA_MANIFEST` pointing at that file. Each worker reads the manifest instead of working the project out again. `AUTOMETA_CACHE_DIR` moves the cache folder.

```bash
# What autometa run does for you, spelled out:
pnpm exec autometa run                       # writes the manifest, runs the tests
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/3f9c1a7b2d4e.json pnpm exec vitest run
```

## No manifest

With no `AUTOMETA_MANIFEST`, a worker resolves the project itself, from the config alone: it finds `autometa.config.ts` (or the file `AUTOMETA_CONFIG` names), runs it under the profile in `AUTOMETA_ENVIRONMENT`, expands the roots to file lists and resolves. It imports no step file and parses no feature for this, and it remembers the result until the config file changes.

```ts
import { getProject } from "@autometa/project/runtime";

const project = await getProject();
console.log(project.source);   // "in-process"
console.log(project.model.nodes.map((node) => node.id));
```

Because both paths run the same functions, a feature has the same node, the same visible steps and the same files either way. The conformance kit runs every host over the same fixture projects, with and without a manifest, to hold that true.

## Stale and unreadable manifests

A manifest that lists step definitions is checked against what a worker registers. If a step file changed after the manifest was written, the worker stops with [AM1010](../reference/error-codes.md#am1010) and exit code 3 naming the files. A manifest that is missing, is not JSON or names another schema is [AM1011](../reference/error-codes.md#am1011). The fix for both is to run through `autometa run` again, or to unset `AUTOMETA_MANIFEST`.

A manifest written for a static project (config and file lists only) lists no steps. Workers then compute what each feature can see from the step definitions they registered, with the same `visibleSteps` rule, so nothing is left unchecked that was ever checked.

## Registering a feature from a host

A runner adapter turns one feature file into a registered suite with `featureEntry`:

```ts
import { featureEntry } from "@autometa/project/runtime";

const entry = await featureEntry("src/features/admin-api/get-admin.feature", (file) => import(file));
console.log(entry.node, entry.files, entry.visibleStepIds);
```

The `load` function you pass imports each file, so the host's own transforms and caches apply. See the [project API reference](../reference/project-api.md#registering-a-feature-featureentry) for the options.

## Vitest

The Vitest plugin (`@autometa/vitest-plugins`) is the first runner adapter on this path. For each `.feature` file it generates a small module that:

1. hands Vite one lazy `import()` for every events and step file the project lists (no `import.meta.glob`),
2. calls `loadFeature`, which runs `featureEntry` from `@autometa/project/runtime`: the feature is placed on its node and only the step files that node can see are imported, through Vite, so its transforms and aliases apply,
3. registers the feature with `coordinateRunnerFeature` and `execute`, using the config the manifest carries.

```ts title="vitest.config.ts"
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["**/*.feature"] },
});
```

Nothing else changes for you. `pnpm exec vitest run` and `pnpm exec autometa run` load the same files for the same feature.

Two behaviours differ from the earlier transform:

- A feature's uri (shown in dry-run output) is relative to the project root, the folder holding the config, not to the Vite root. They are the same unless the config sits above the Vite root.
- The list of step files is read when the dev server starts and refreshed when a file is added or removed while it watches. A step file added while a worker is running is picked up on that worker's next run.

### Going back for one release

The earlier transform, which reads the config inside the Vite process and loads every step file with `import.meta.glob`, is kept for one minor release. Use either switch:

```ts title="vitest.config.ts"
export default defineConfig({
  plugins: [autometa({ legacy: true })],
});
```

```bash
AUTOMETA_VITEST_LEGACY=1 pnpm exec vitest run
```

The option wins over the variable, so `autometa({ legacy: false })` stays on the new path. If you need the switch, please open an issue saying why: the old path will be removed.

### How the two are checked against each other

The conformance kit (`@autometa/project/testing`) holds eight small projects: config naming, profiles, step roots, scoped and global groups, hoisted directories and the order of equal-rank steps. A test in `packages/vitest-plugins` writes each to disk and runs a real Vitest process over it four ways: the old transform, the new transform with no manifest, with a static manifest and with a manifest that lists every step. The new modes must report the same scenarios and the same trace of step handlers as the old one.

| Case | legacy | no manifest | static manifest | definitions manifest |
| --- | --- | --- | --- | --- |
| `resolution/named-config` | pass | pass | pass | pass |
| `resolution/profile-default` | pass | pass | pass | pass |
| `resolution/profile-env-var` | pass | pass | pass | pass |
| `resolution/support-root` | known | known | known | known |
| `scope/scoped-groups` | pass | pass | pass | pass |
| `scope/global-groups` | pass | pass | pass | pass |
| `scope/hoisted-directory` | pass | pass | pass | pass |
| `scope/equal-rank-tie` | pass | pass | pass | pass |

`known` is a case Vitest has never handled: step files in the `support` root are not imported by the Vitest adapter. The kit records it as a known failure, so it does not fail CI until a later change fixes it and removes the entry.
