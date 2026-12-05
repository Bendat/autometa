---
sidebar_position: 5
---

# Running without the CLI

`autometa run` is one way to start a test run. You can also start the runner directly, with `pnpm exec vitest run`, from an editor's test panel, or from CI that calls the runner itself. Both ways reach the same answer about which node a feature belongs to and which step files it loads, because both run the same code from `@autometa/project`.

## The manifest

When `autometa run` hands the tests to Vitest, Jest or Playwright, it first loads the project once, writes the result as a **manifest** (the project model as JSON, schema `autometa.project/v1`) in the cache folder, named by its `rev`, and starts the runner with `AUTOMETA_MANIFEST` pointing at that file. Each worker reads the manifest instead of finding the config and listing the roots again.

```text
node_modules/.cache/autometa/manifests/3f9c1a7b2d4e.json
```

```bash
# What autometa run does for you, spelled out:
pnpm exec autometa run                       # writes the manifest, runs the tests
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/3f9c1a7b2d4e.json pnpm exec vitest run
```

Add `--verbose` to see the file the CLI wrote:

```text
$ pnpm exec autometa run --verbose
[autometa] Detected runner: vitest
[autometa] Wrote project manifest: /repo/node_modules/.cache/autometa/manifests/3f9c1a7b2d4e.json
[autometa] Running: vitest run
```

### What `autometa run` writes

The manifest records what **this run** resolved, not what a worker would work out alone:

| Recorded | Comes from |
| --- | --- |
| The profile (`profile.name`, and how it was chosen: `flag`, `env-var`, `selector` or `default`) | `-e`, else `AUTOMETA_ENVIRONMENT`, else the config's own selector |
| The resolved config (`config.data`), including `test.tagFilter` | the config under that profile, with `--tags` over `AUTOMETA_TAGS` over `CUCUMBER_FILTER_TAGS` over the config's filter |
| The selection (`selection.groups`, `modules`, `tags`, `paths`) | `-g`, `-m`, the tag expression the run uses, and the feature files, folders or globs on the command line (globs expanded, paths relative to the config's folder) |
| The file lists (`files.events`, `support`, `steps`) | the roots in the config; a hash of each file's contents goes into the `rev`, so a changed step file gives a new manifest |

Its `rev` is a hash of all of that, so each profile, each tag filter and each selection gets its own file, and running the same thing twice reuses the file. Two runs in the same project never overwrite each other's manifest.

```bash
pnpm exec autometa run -e staging --tags "@smoke" features/orders/*.feature
```

That run writes a manifest whose profile is `staging`, whose `test.tagFilter` is `@smoke` and whose `selection.paths` lists the matched files. Every Vitest, Jest or Playwright worker it starts reads it:

```ts title="a step or support file"
import { getProject } from "@autometa/project/runtime";

const project = await getProject();
console.log(project.source);               // "manifest"
console.log(project.manifestPath);         // .../manifests/3f9c1a7b2d4e.json
console.log(project.model.profile?.name);  // "staging"
console.log(project.model.selection);      // { groups: [], modules: [], tags: "@smoke", paths: [...] }
```

The manifest is **static**: no step file is imported to write it, so it lists no step definitions (`definitions: false`), and no feature file is parsed, so it lists no features either (each worker reads its own feature file, and a feature that does not parse fails on its own, not the whole run). Workers compute what each feature can see from the definitions they register. A static manifest is never stale: editing a step file after it was written does not stop anything.

### When no manifest is written

- **You set `AUTOMETA_MANIFEST` yourself.** The CLI leaves it alone: it loads and writes nothing, and the runner reads your file. Use this to run against a manifest produced earlier, for example once per CI pipeline and shared by several jobs. A path that does not exist stops every worker with [AM1011](../reference/error-codes.md#am1011).

  ```bash
  AUTOMETA_MANIFEST=ci/project.json pnpm exec autometa run   # the runner reads ci/project.json
  ```

- **`--standalone`, or no native runner is found.** The built-in runtime loads the project itself.
- **`--watch`.** A manifest is fixed when it is written, while a watching worker must see step files that are added or removed, so in watch mode each worker resolves the project itself, as it does without the CLI.
- **The manifest could not be written** (a read-only cache folder, for example). The CLI prints [AM1013](../reference/error-codes.md#am1013) as a warning and carries on: the runner resolves the project itself.

### Where it goes, and clearing it

The folder is the one the CLI uses for its compiled modules, under `manifests/`: `node_modules/.cache/autometa` in the nearest `node_modules` at or above the config's folder (a sub-folder per project when that `node_modules` is shared in a monorepo), otherwise an OS cache folder. `--cache-dir`, `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` move it, for the CLI and for anything that calls `writeManifest` or `resolveProjectCacheDir` from `@autometa/project`, because both use the same rule.

Manifests are small, but they are not deleted when a newer one is written. Delete the `manifests/` folder at any time; the next `autometa run` writes what it needs again.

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

A runner adapter turns one feature file into a registered suite with `featureEntry`, or with `featureEntrySync` where the host collects tests without being able to wait (Jest, and Playwright when it loads CommonJS):

```ts
import { featureEntry } from "@autometa/project/runtime";

const entry = await featureEntry("src/features/admin-api/get-admin.feature", (file) => import(file));
console.log(entry.node, entry.files, entry.visibleStepIds);
```

```ts
import { featureEntrySync } from "@autometa/project/runtime";

// `require` is the module's own, so the host's transforms and registry apply.
const entry = featureEntrySync("src/features/admin-api/get-admin.feature", (file) => require(file));
```

The two run the same code in the same order; only the file lists are read with the synchronous glob and `load` must return the module itself, not a promise. `getProjectSync` is the matching form of `getProject`.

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

## Jest

The Jest transformer (`@autometa/jest-transformer`) is the second adapter on this path. For each `.feature` file it generates a module that requires `loadFeature` from the transformer's own `runtime` file, calls it with Jest's `require`, and registers the result with `coordinateRunnerFeature` and `execute`. Jest collects tests synchronously, so `loadFeature` is `featureEntrySync`.

```js title="jest.config.cjs"
module.exports = {
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.tsx?$": ["ts-jest", { useESM: true }],
  },
  testMatch: ["**/*.feature"],
};
```

`pnpm jest` and `pnpm exec autometa run` load the same files for the same feature. Without `AUTOMETA_MANIFEST` every test file resolves the project itself (Jest gives each test file its own module registry), which costs one config load and one directory listing per feature. Run through `autometa run`, or point `AUTOMETA_MANIFEST` at a static manifest, to skip that.

Behaviour that differs from the earlier transformer:

- **Step roots are expanded.** The earlier transformer required each `roots.steps` entry as written. A glob such as `groups/**/steps/*.steps.ts` matched nothing, and a folder failed unless it held an `index` file. The new one loads every file the roots match, as the CLI and Vitest do. A project that listed a single file is unchanged.
- **Scoping applies.** With `stepScoping: "scoped"` a feature loads only the root's step files and its own group's, and runs in its group's steps environment, as the config always said. A step that lives in another group is now an undefined step (`AM2103`) instead of silently available. With `"global"` every file loads but the feature still runs in its group's environment.
- **A feature's uri is relative to the project root** (the config's folder), not to Jest's `rootDir`. They are the same unless the config sits above `rootDir`. The uri shows in dry-run output and in pickles.
- **The config is read when the feature loads, not when it is transformed.** A missing config (`AM1001`) or manifest (`AM1011`) fails the suite when Jest runs it; `transformerConfig.configPath` and `AUTOMETA_CONFIG` still pick the file.
- **Support roots are not loaded**, as before. The kit records `resolution/support-root` as a known failure for Jest, as it does for Vitest.
- **Unplaceable features fail with `AM2108`**, naming the group a `@scope` tag or folder names that the config does not declare.

### Going back for one release

The earlier transformer is kept for one minor release. Use either switch:

```js title="jest.config.cjs"
"^.+\\.feature$": ["@autometa/jest-transformer", { legacy: true }],
```

```bash
AUTOMETA_JEST_LEGACY=1 pnpm jest
```

The option wins over the variable. The two transformers keep separate Jest cache entries.

### How the two are checked against each other

A test in `packages/jest-transformer` writes each conformance project to disk and runs a real Jest process over it four ways, as the Vitest test does: the earlier transformer, and the new one with no manifest, with a static manifest and with a manifest that lists every step. For every project the new modes must meet the project's expectations and report the same scenarios and trace as each other. Where the earlier transformer reports something else, the test records how, and fails if it ever stops differing.

| Case | legacy | no manifest | static manifest | definitions manifest |
| --- | --- | --- | --- | --- |
| `resolution/named-config` | known | pass | pass | pass |
| `resolution/profile-default` | pass | pass | pass | pass |
| `resolution/profile-env-var` | pass | pass | pass | pass |
| `resolution/support-root` | known | known | known | known |
| `scope/scoped-groups` | known | pass | pass | pass |
| `scope/global-groups` | known | pass | pass | pass |
| `scope/hoisted-directory` | known | pass | pass | pass |
| `scope/equal-rank-tie` | known | pass | pass | pass |

`known` in the legacy column is a case the earlier transformer gets wrong: `named-config` and `equal-rank-tie` list a step folder with no `index` file, which it could not load, and the three scope cases list globs it skipped and have no scoping. `known` in the other columns is `support-root`, which neither transformer loads. The two cases where both agree (`profile-default`, `profile-env-var`) give identical scenarios and traces. The `examples/jest-functions` suite, run as a dry run, reports the same 54 tests with the same statuses under both.

## Playwright

The Playwright loader (`@autometa/playwright-loader`) is the third adapter. Its Node hooks turn each `.feature` import into an ES module that imports `loadFeature` from the loader's own `runtime` file (by file URL), calls it, and registers the result with `test.describe` and `execute`. Because the bridge is an ES module it uses `featureEntry`, the asynchronous form, with `import()` as `load`: the top-level `await` it needs was already how the previous bridge worked, so no synchronous entry is involved.

```ts title="src/features.spec.ts"
import "@autometa/playwright-loader/register";

import "../features/login.feature";
import "../features/checkout.feature";
```

`pnpm playwright test` and `pnpm exec autometa run` load the same files for the same feature. With no `AUTOMETA_MANIFEST` the worker resolves the project from `process.cwd()`, the folder Playwright runs from.

Behaviour that differs from the previous bridge:

- **Scoping applies.** With `stepScoping: "scoped"` a feature loads only the root's step files and its own group's, and runs in its group's steps environment, as the config always said. A step that lives in another group is now an undefined step (`AM2103`). The previous bridge loaded every step file and registered each feature in the first steps environment it found, so a group's features lost their steps and out-of-scope steps were visible. With `"global"` every file loads but the feature still runs in its group's environment.
- **The config reaches the executor.** The previous bridge ran with an empty config, so `test.tagFilter` and `test.timeout` in `autometa.config.ts` were ignored under Playwright. They now apply, as they do under Vitest and Jest. `AUTOMETA_TAGS` and `CUCUMBER_FILTER_TAGS` still override the tag filter at run time.
- **No config is an error.** With no `autometa.config.*` the previous bridge fell back to guessed step folders (`src/steps`, `src/step-definitions`, `steps`, then `src`). The new one stops with `AM1001`, as every other runner does.
- **A feature's uri is relative to the project root** (the config's folder), not to `process.cwd()`. They are the same unless the config sits above the folder Playwright runs from.
- **Step files load in directory order.** The previous bridge imported `step-definitions.*` files first, then `index.*`, then the rest. The new one imports in the order the roots list them (sorted by path), the same order every runner uses. It matters only when two definitions tie in rank, where the first registered wins.
- **Files that are not step files are still skipped:** anything under `node_modules` and any file named `*.spec.*` or `*.test.*`, as the previous globs ignored them.
- **The bridge's debug output is gone.** `AUTOMETA_BRIDGE_DEBUG` used to print the step patterns and plan summary. Call `featureEntry` (or `explain`, both from `@autometa/project`) to see which files a feature loads and which steps it can use.
- **Support roots are not loaded**, as before. The kit records `resolution/support-root` as a known failure for Playwright, as it does for Vitest and Jest.
- **Unplaceable features fail with `AM2108`.**

### Going back for one release

The previous bridge is kept for one minor release. The loader is registered without options, so there is one switch, the variable:

```bash
AUTOMETA_PLAYWRIGHT_LEGACY=1 pnpm playwright test
```

### How the two are checked against each other

A test in `packages/playwright-loader` writes each conformance project to disk and runs a real Playwright process over each of its features, four ways as for Jest: the previous bridge, and the new one with no manifest, with a static manifest and with a manifest that lists every step. The new modes must meet the project's expectations and report the same scenarios and trace as each other; where the previous bridge reports something else the test records how, and fails if it ever stops differing.

| Case | legacy | no manifest | static manifest | definitions manifest |
| --- | --- | --- | --- | --- |
| `resolution/named-config` | pass | pass | pass | pass |
| `resolution/profile-default` | pass | pass | pass | pass |
| `resolution/profile-env-var` | pass | pass | pass | pass |
| `resolution/support-root` | known | known | known | known |
| `scope/scoped-groups` | known | pass | pass | pass |
| `scope/global-groups` | known | pass | pass | pass |
| `scope/hoisted-directory` | known | pass | pass | pass |
| `scope/equal-rank-tie` | pass | pass | pass | pass |

`known` in the legacy column is a case the previous bridge gets wrong: the scope cases (no scoping, one environment, and no placement of the feature in an undeclared group). `known` in the other columns is `support-root`, which neither bridge loads. Where both agree, including `named-config` (the previous bridge expands folders, unlike the Jest transformer's), scenarios and traces are identical. The `examples/playwright-functions` suite, listed as a dry run, reports the same 16 tests with the same statuses under both.
