---
sidebar_position: 5
---

# Running without the CLI

`autometa run` is one way to start a test run. You can also start the runner directly, with `pnpm exec vitest run`, from an editor's test panel, or from CI that calls the runner itself. Both ways reach the same answer about which node a feature belongs to and which step files it loads, because both run the same code from `@autometa/project`.

## The manifest

When `autometa run` hands the tests to Vitest, Jest or Playwright, it writes the project as a **manifest** (the project model as JSON, schema `autometa.project/v1`) in the cache folder, in a folder named for the project and named by its `rev` and a hash of its text, and starts the runner with `AUTOMETA_MANIFEST` pointing at that file. Each worker reads the manifest instead of finding the config and listing the roots again. When the [preflight](../getting-started/preflight.md) ran, the manifest also lists every step and hook definition the preflight collected, so the workers can check what they register against it.

```text
node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json
```

```bash
# What autometa run does for you, spelled out:
pnpm exec autometa run                       # writes the manifest, runs the tests
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json pnpm exec vitest run
```

Add `--verbose` to see the file the CLI wrote:

```text
$ pnpm exec autometa run --verbose
[autometa] Detected runner: vitest
[autometa] Wrote project manifest with definitions: /repo/node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json
[autometa] Running: vitest run
```

### What `autometa run` writes

The manifest records what **this run** resolved, not what a worker would work out alone:

| Recorded | Comes from |
| --- | --- |
| The profile (`profile.name`, and how it was chosen: `flag`, `env-var`, `selector` or `default`) | `-e`, else `AUTOMETA_ENVIRONMENT`, else the config's own selector |
| The resolved config (`config.data`), including `test.tagFilter` | the config under that profile, with `--tags` over `AUTOMETA_TAGS` over `CUCUMBER_FILTER_TAGS` over the config's filter |
| The selection (`selection.groups`, `modules`, `tags`, `paths`) | `-g`, `-m`, the tag expression the run uses, and the feature files, folders or globs on the command line (globs expanded, paths relative to the config's folder) |
| The file lists (`files.events`, `support`, `steps`) | the roots in the config; with the definitions manifest below, the step definitions and hooks in them change the `rev`, so a step file that registers something else gives a new manifest |
| The step roots' globs (`files.stepGlobs`) | `roots.steps` in the config, a folder written as its code-file glob, for example `src/steps/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}` |
| The steps and hooks (`steps`, `hooks`, `definitions: true`) | what the preflight imported, when it ran; see [A definitions manifest and a static one](#a-definitions-manifest-and-a-static-one) |

Its `rev` is a hash of all of that, so each profile, each tag filter and each selection gets its own file, and running the same thing twice reuses the file. Two runs in the same project never overwrite each other's manifest.

The file is named `<rev>-<content hash>.json`: the `rev`, then a hash of the manifest's own text. The `rev` alone cannot tell two manifests apart, because the preflight loads without fingerprints, so a feature edited between two runs (a step added, a line moved) leaves it unchanged while the recorded bindings change. Named by the `rev` alone, the second run would replace the first's file under workers that were about to read it, and they would fail with [AM1010](../reference/error-codes.md#am1010) or [AM1018](../reference/error-codes.md#am1018). Hashing the text means that cannot happen, whatever the model comes to hold, and identical runs still write one file.

```bash
pnpm exec autometa run -e staging --tags "@smoke" features/orders/*.feature
```

That run writes a manifest whose profile is `staging`, whose `test.tagFilter` is `@smoke` and whose `selection.paths` lists the matched files. Every Vitest, Jest or Playwright worker it starts reads it:

```ts title="a step or support file"
import { getProject } from "@autometa/project/runtime";

const project = await getProject();
console.log(project.source);               // "manifest"
console.log(project.manifestPath);         // .../manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json
console.log(project.model.profile?.name);  // "staging"
console.log(project.model.selection);      // { groups: [], modules: [], tags: "@smoke", paths: [...] }
```

### A definitions manifest and a static one

`autometa run` writes one of two manifests, depending on whether its preflight ran:

| | Written when | Lists | Checked by workers |
| --- | --- | --- | --- |
| **Definitions manifest** (`definitions: true`) | the [preflight](../getting-started/preflight.md) ran (the default) | the step definitions and hooks every step file registered, each with the id the model gives it, every scenario's steps, and the definition the plan [bound each step to](#recorded-bindings-a-worker-runs-what-the-plan-chose) | yes: [AM1010](../reference/error-codes.md#am1010) when it no longer matches |
| **Static manifest** (`definitions: false`) | `--no-preflight`, `AUTOMETA_PREFLIGHT=0`, `--dry-run`, or a preflight that could not finish | the config, the profile, the selection and the file lists only | no: it lists no steps, so it cannot go stale. It records no bindings either, so a worker matches each step for itself |

The preflight already imports every step file, in introspection mode, to find undefined and ambiguous steps before anything starts. The CLI writes that same model as the manifest: **no step file is imported a second time**, so a definitions manifest costs only the write. A static manifest imports nothing and parses no feature file either (each worker reads its own feature file, and a feature that does not parse fails on its own, not the whole run).

The preflight can leave a file half-loaded: it threw but no selected feature reaches it, or a detector stopped it opening a connection. The definitions that file would have registered are then unknown, and a worker that imported it would find the manifest stale, so the CLI writes a static manifest instead.

```ts title="what a worker can read from either one"
import { getProject } from "@autometa/project/runtime";

const project = await getProject();
console.log(project.model.definitions);                    // true for a definitions manifest, false for a static one
console.log(Object.keys(project.model.steps).length);      // the step definitions, 0 for a static manifest
console.log(project.model.files?.stepGlobs);               // ["src/steps/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"]
```

### Step roots are recorded, so a new step file is stale too

A definitions manifest records each step root's glob (`files.stepGlobs`). Before a worker trusts it, `bind` expands those globs again, once per process, and compares the files they match with the files the manifest lists. A step file added after the manifest was written would otherwise never be imported, and its steps would show as undefined; a file that was deleted would fail to import. Either is [AM1010](../reference/error-codes.md#am1010), naming the file:

```bash
pnpm exec autometa run --verbose                    # writes the manifest, runs the tests
touch src/steps/refunds.steps.ts                    # a step file the manifest does not list
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json pnpm exec vitest run
# AM1010 error: The manifest at ".../3f9c1a7b2d4e.json" is stale: 1 step file matched by the step roots was added since it was written. These files changed since it was written: src/steps/refunds.steps.ts. Run the command through `autometa run` again to write a new manifest.
```

The check is over the whole project, not only the files the worker's feature can see, so the answer does not depend on which feature a worker happens to run first. A static manifest is not checked: it records the globs, but lists no steps to compare. A manifest written before this check existed has no globs, and gets the older check only.

### Recorded bindings: a worker runs what the plan chose

The preflight plans the project: it binds every step of every feature to the one definition that step runs, in this process, once. A definitions manifest records that choice (`bindings`, by the feature's uri and then the step's line), and a worker **executes it instead of matching the step again**. Every worker, the Messages stream and the preflight's plan therefore agree on which definition a step runs, whatever order each worker registered its files in.

```ts title="what the manifest records"
import { getProject } from "@autometa/project/runtime";

const project = await getProject();
console.log(project.model.bindings?.["features/orders/refund.feature"]);
// {
//   4: { step: "3f9a1c0b7d21" },            // "Given a customer has a paid order": this definition
//   5: { step: "a41c88e02f6d" },            // "When the customer asks for a refund"
//   6: { step: null },                      // "Then the refund reaches the card": no definition, reported undefined as before
// }
```

An entry is `{ step: id }` (the definition every example row of the line runs), `{ step: null }` (none does: the step is undefined or out of scope, and fails as an undefined step always has), for an outline step whose example rows bind differently, `{ rows: { "<the row's text>": id | null }, skipped: ["<text>", ...] }` (`skipped` names the rows of an Examples block the selection excludes, which do not run: nothing is bound for them, a worker that registers them does not call them stale, and one that runs them anyway fails with [AM1018](../reference/error-codes.md#am1018)), or `{ unrecorded: true }` for an outline step with more distinct example texts than the model keeps (25): the plan saw only a sample of its rows, so that one step is matched by the worker as it always has been. Two definitions that tie at the same rank (the plan reports it as ambiguous) record the first registered, which is the one a run has always taken. The bindings cover the whole project, not only the selected scenarios, because a worker builds a feature's whole plan before it filters scenarios.

A binding that cannot be honoured is never replaced by a second match. Each case has a code:

| What the worker finds | Code | What happens |
| --- | --- | --- |
| The manifest has bindings for the feature but none for a step line (the feature was edited after the manifest was written) | [AM1010](../reference/error-codes.md#am1010) | the feature stops while it is registered, naming the manifest, the feature and the step |
| The recorded definition is not in this scenario's steps environment (its file was not imported by this runner, or the environment does not register it) | [AM1018](../reference/error-codes.md#am1018) | the scenario fails at that step with the code, and the rest of the file runs |
| The recorded definition's keyword is not the step's (a `Given` edited into a `Then`), or its expression does not match the step's text (the feature was edited so its lines moved) | [AM1018](../reference/error-codes.md#am1018) | as above |

```bash
pnpm exec autometa run                                  # writes the manifest, with its bindings
printf '    And the customer is emailed\n' >> features/orders/refund.feature   # a step line the manifest has no binding for
AUTOMETA_MANIFEST=node_modules/.cache/autometa/manifests/8d41c06e7a2b95f3/3f9c1a7b2d4e.json pnpm exec vitest run
# AM1010 error: the manifest at ".../3f9c1a7b2d4e.json" is stale: it records no binding for "And the customer is emailed" (features/orders/refund.feature:10), so the feature changed after it was written. Run the command through `autometa run` again to write a new manifest.
```

A feature file the manifest does not list at all (added after it was written, or run by an explicit path the roots never listed, such as a file under a dot folder) has no recorded bindings, and a worker matches its steps itself, as it always has. Only a feature the manifest does know can be stale.

The bindings are written only when there is something to bind: a [static manifest](#a-definitions-manifest-and-a-static-one), a model with no definitions, and a manifest written when a file was half-loaded carry none, and then a worker matches each step itself, as it does without the CLI.

### When no manifest is written

- **You set `AUTOMETA_MANIFEST` yourself.** The CLI leaves it alone: it loads and writes nothing, and the runner reads your file. Use this to run against a manifest produced earlier, for example once per CI pipeline and shared by several jobs. A path that does not exist stops every worker with [AM1011](../reference/error-codes.md#am1011).

  ```bash
  AUTOMETA_MANIFEST=ci/project.json pnpm exec autometa run   # the runner reads ci/project.json
  ```

- **`--standalone`, or no native runner is found.** The built-in runtime runs in the CLI process that ran the preflight, so it takes the preflight's model, recorded bindings included, directly instead of reading a file (see [The standalone runtime](#the-standalone-runtime)). It reads a manifest too, when you name one with `AUTOMETA_MANIFEST`.
- **`--watch`.** A manifest is fixed when it is written, while a watching worker must see step files that are added or removed, so in watch mode each worker resolves the project itself, as it does without the CLI.
- **The manifest could not be written** (a read-only cache folder, for example). The CLI prints [AM1013](../reference/error-codes.md#am1013) as a warning and carries on: the runner resolves the project itself.

### Where it goes, and clearing it

The folder is the one the CLI uses for its compiled modules, under `manifests/`: `node_modules/.cache/autometa` in the nearest `node_modules` at or above the config's folder (a sub-folder per project when that `node_modules` is shared in a monorepo), otherwise an OS cache folder. `--cache-dir`, `AUTOMETA_CACHE_DIR` and `AUTOMETA_HOME` move it, for the CLI and for anything that calls `writeManifest` or `resolveProjectCacheDir` from `@autometa/project`, because both use the same rule.

Inside `manifests/` each project has its own folder, named by a hash of its root (`projectCacheKey` in `@autometa/project`). The `rev` leaves the root out so that it means the same on every machine, which means two checkouts with identical files have the same `rev`; the folder is what stops them sharing a manifest (which records the absolute root) when they share a cache folder through `AUTOMETA_CACHE_DIR` or `AUTOMETA_HOME`.

Writing a manifest **prunes** the project's folder: only the newest ten manifests (by modification time) stay, the one just written always among them. Every profile, tag filter, selection and edit to a step file makes a new `rev`, so without this the folder would grow by a file per run. Other projects' folders, and files in the folder that are not named `<rev>-<hash>.json` (or the older `<rev>.json`), are never touched. Delete the `manifests/` folder at any time; the next `autometa run` writes what it needs again. A manifest that a long run is still reading can be pruned by ten newer runs of the same project, which is the one reason to point `AUTOMETA_MANIFEST` at a copy outside the cache folder for a job that outlives that many runs.

```ts title="pruning from your own code"
import { loadProject, resolveLoadedProject, writeManifest } from "@autometa/project";

const model = resolveLoadedProject(await loadProject({ definitions: true }));
writeManifest(model, { keep: 3 });   // keep the newest three instead of ten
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

A manifest that lists step definitions is checked against what a worker registers, against the step roots' globs, and (when it records bindings) against the feature it is asked to run. If a step file changed, was added or was deleted after the manifest was written, the worker stops with [AM1010](../reference/error-codes.md#am1010) and exit code 3 naming the files; so it does for a feature the manifest has no bindings for. A binding the worker cannot honour is [AM1018](../reference/error-codes.md#am1018): it fails that one scenario, an ordinary test failure with exit code 1 under every runner, and the rest of the run goes ahead. A manifest that is missing, is not JSON or names another schema is [AM1011](../reference/error-codes.md#am1011). The fix for both is to run through `autometa run` again, or to unset `AUTOMETA_MANIFEST`.

A static manifest (config and file lists only) lists no steps. Workers then compute what each feature can see from the step definitions they registered, with the same `visibleSteps` rule, so nothing is left unchecked that was ever checked.

## Definition and hook ids are the same everywhere

The builder numbers each step and hook as its file runs (`step-12`, `hook-3`), so two processes that registered different files first disagree about which number a definition has. A worker therefore never hands those numbers on. The plan a feature runs against carries the id the project model gives each definition: a short hash of its node, keyword and expression (a hook's: node, kind, description and tags), with `-2`, `-3` on a repeat in the same node. It is the id in the manifest's `steps` and `hooks`, in `planProject`'s output, in `definitionId` and `hookId` on the executor's events, and in the `stepDefinition` and `hook` messages of `--format messages`.

```ts title="the same id in two processes"
import { featureEntry } from "@autometa/project/runtime";

const entry = await featureEntry("src/features/orders/refund.feature", (file) => import(file));
console.log(entry.visibleSteps.map((step) => step.id));      // ["3f9a1c0b7d21", ...]: the model's ids
console.log([...entry.plan.hooksById.keys()]);               // ["a41c88e02f6d", ...]
console.log([...entry.environment.getPlan().stepsById.keys()]);   // ["step-1", ...]: the builder's own, per process
```

Run that in two workers that loaded different files first, or in the CLI and in a worker, and the first two lines print the same ids.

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

The conformance kit (`@autometa/project/testing`) holds ten small projects: config naming, profiles, step roots, scoped and global groups, hoisted directories and the order of equal-rank steps. A test in `packages/vitest-plugins` writes each to disk and runs a real Vitest process over it four ways: the old transform, the new transform with no manifest, with a static manifest and with a manifest that lists every step. The new modes must report the same scenarios and the same trace of step handlers as the old one.

| Case | legacy | no manifest | static manifest | definitions manifest |
| --- | --- | --- | --- | --- |
| `resolution/named-config` | pass | pass | pass | pass |
| `resolution/profile-default` | pass | pass | pass | pass |
| `resolution/profile-env-var` | pass | pass | pass | pass |
| `resolution/support-root` | known | pass | pass | pass |
| `scope/scoped-groups` | pass | pass | pass | pass |
| `scope/global-groups` | pass | pass | pass | pass |
| `scope/hoisted-directory` | pass | pass | pass | pass |
| `scope/equal-rank-tie` | pass | pass | pass | pass |
| `scope/single-environment` | known | pass | pass | pass |
| `hooks/order` | known | pass | pass | pass |
| `hooks/teardown-unwinds-setup` | pass | pass | pass | pass |

`known` in the legacy column is a case the old transform gets wrong: it never imports `roots.support`, it runs a group's feature in the only environment whatever its node, and it runs hooks in the order the files registered them. The new modes pass all eleven.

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
- **Support roots load.** The earlier transformer never required `roots.support`; the new one does, between the events and the steps, as every runner now does.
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
| `resolution/support-root` | known | pass | pass | pass |
| `scope/scoped-groups` | known | pass | pass | pass |
| `scope/global-groups` | known | pass | pass | pass |
| `scope/hoisted-directory` | known | pass | pass | pass |
| `scope/equal-rank-tie` | known | pass | pass | pass |
| `scope/single-environment` | known | pass | pass | pass |
| `hooks/order` | known | pass | pass | pass |
| `hooks/teardown-unwinds-setup` | pass | pass | pass | pass |

`known` in the legacy column is a case the earlier transformer gets wrong: `named-config` and `equal-rank-tie` list a step folder with no `index` file, which it could not load, and the three scope cases list globs it skipped and have no scoping. `hooks/order`, `single-environment` and `support-root` are known in the legacy column too: legacy runs hooks in file order, uses the only environment for any group, and never loads support roots. `hooks/teardown-unwinds-setup` passes in the legacy column too: it needs only the reversed teardown, which every path shares. The two cases where both agree (`profile-default`, `profile-env-var`) give identical scenarios and traces. The `examples/jest-functions` suite, run as a dry run, reports the same 54 tests with the same statuses under both.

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
- **Support roots load.** The earlier bridge never imported `roots.support`; the new one does, between the events and the steps, as every runner now does.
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
| `resolution/support-root` | known | pass | pass | pass |
| `scope/scoped-groups` | known | pass | pass | pass |
| `scope/global-groups` | known | pass | pass | pass |
| `scope/hoisted-directory` | known | pass | pass | pass |
| `scope/equal-rank-tie` | pass | pass | pass | pass |
| `scope/single-environment` | known | pass | pass | pass |
| `hooks/order` | known | pass | pass | pass |
| `hooks/teardown-unwinds-setup` | pass | pass | pass | pass |

`known` in the legacy column is a case the previous bridge gets wrong: the scope cases (no scoping, one environment, and no placement of the feature in an undeclared group). `hooks/order`, `single-environment` and `support-root` are known in the legacy column too, for the same reasons as under Jest. Where both agree, including `named-config` (the previous bridge expands folders, unlike the Jest transformer's), scenarios and traces are identical. The `examples/playwright-functions` suite, listed as a dry run, reports the same 16 tests with the same statuses under both.

## The standalone runtime

`autometa run --standalone`, and `autometa run` when no Vitest, Jest or Playwright is found, use the CLI's own runtime. It is the fourth host on this path: for each feature file it calls `featureEntry` from `@autometa/project/runtime`, the function the three adapters call, to learn

1. which **node** the feature runs on (its folder, hoisted directory or `@scope` tag),
2. which **events, support and step files** that node loads, and in which order, and
3. which **steps environment** it runs in and which steps it can use (`visibleSteps`, the rule from `@autometa/project/pure`).

Then it hands the plan to the CLI's own executor runtime. What stays in the CLI is what only this runtime does: reading feature files by the patterns you typed or `roots.features` (and by `-g`/`-m`), bundling step files with esbuild from your `builder` settings, and reporting.

```bash
pnpm exec autometa run --standalone                       # every feature
pnpm exec autometa run --standalone -g backoffice         # the backoffice group's modules
pnpm exec autometa run --standalone features/orders/*.feature
```

The step files are bundled once, before any feature is registered, and a file runs only when a feature that can see it is registered. So a project with `stepScoping: "scoped"` and two groups imports the root's files and the group a feature belongs to, and not the other group's:

```text
groups/api/login.feature   -> steps/root.steps.ts, groups/api/autometa.steps.ts
groups/shop/browse.feature -> steps/root.steps.ts, groups/shop/autometa.steps.ts
```

The conformance kit's `resolution/support-root` case passes under every runner. This runtime has always loaded the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other root besides `features` and `steps`) and still does. `featureEntry` (its `files` and `visibleStepIds`) and `explain`, both from `@autometa/project`, show which files a feature loads and which steps it can use.

### The preflight's model and its bindings

When the run's [preflight](../getting-started/preflight.md) ran, the runtime is handed its model (the definitions it imported and the plan's [recorded bindings](#recorded-bindings-a-worker-runs-what-the-plan-chose)) instead of resolving the project again, so each step runs the definition the plan bound it to, as under the three adapters. With `--no-preflight` there is no model to hand over: the runtime resolves the project from the config it has already loaded and matches each step for itself, as it did before. If the bundle does not map steps back to your files (a `builder.sourcemap` other than `inline`), the ids the run registers would not be the model's, so the runtime drops the bindings for that run as it drops the AM1010 check.

### Reading a manifest

The runtime resolves the project from the config it has already loaded, so the config file is not run a second time. When `AUTOMETA_MANIFEST` names a manifest, the profile, the file lists and the recorded bindings come from it instead, as under the adapters:

```bash
AUTOMETA_MANIFEST=ci/project.json pnpm exec autometa run --standalone
```

The runtime still uses the resolved config of the run for the executor (tag filter, timeouts, `builder`), because a manifest carries the config as JSON, without functions. The file lists are the manifest's as written: `-g` and `-m` do not narrow them, as they do when the runtime resolves the project itself.

A manifest that lists every step is checked as the adapters check it: if a step file changed, was added or was deleted after the manifest was written (the step roots' globs are expanded again, [as above](#step-roots-are-recorded-so-a-new-step-file-is-stale-too)), the run stops with [AM1010](../reference/error-codes.md#am1010) and exit code 3 naming the files. The check compares the file each registered step was written in with the manifest's. The runtime bundles your step files with an inline source map, and the step's call site is mapped back through it to your own file and line, so the files agree.

```bash
# write a manifest that lists every step, then edit a step's expression
AUTOMETA_MANIFEST=ci/project.json pnpm exec autometa run --standalone
# AM1010 error: The manifest at "ci/project.json" is stale: 1 step definition it lists was not registered, ...
```

The mapping does not depend on where the bundle is: any compiled file that carries an inline source map is mapped, so a `--cache-dir` (or `AUTOMETA_CACHE_DIR`) of your own behaves exactly like the default folder, and AM1010 is checked the same way:

```bash
AUTOMETA_CACHE_DIR=ci/autometa-cache AUTOMETA_MANIFEST=ci/project.json pnpm exec autometa run --standalone
```

The one exception is a `builder.sourcemap` other than `inline`: every step would report the bundle as its file and a current manifest would read as stale, so the runtime skips the AM1010 check for that run; the file lists, profile and scope rules are still the manifest's. The same limit applies to the step location in an ambiguous-step message (see [dry runs](../reference/cli.md#dry-run)). A project folder that happens to be called `packages/runner` or `packages/scopes` is your code, not Autometa's: only the real `@autometa/scopes` and `@autometa/runner` packages are skipped when the location is recorded.

### What differs from the earlier runtime

- **A step file that no feature can see is not imported.** The earlier runtime bundled and ran every file up front, so a group's step file that throws at import stopped a run in which no feature of that group was selected (`AM1109`). Now it runs only when a feature needs it. A file that fails to compile still stops the run, as before, and the message names the file that threw instead of every file in the bundle.
- **The node decides, even with one environment.** Under `stepScoping: "scoped"` a group's feature runs in that group's steps environment, and a project that exports a single environment is judged the same way as one that exports many. The environment is the group's when it was made with `baseRunner.group("backoffice")` or when its step files sit in the group's folder; an environment made with `CucumberRunner.builder()...steps()` and registered from a group folder is the root's, and the group's features do not find one. The run stops with this message, and `autometa steps` warns about the cause first ([AM2105](../reference/error-codes.md#am2105)):

  ```text
  Autometa could not find a steps environment for this feature (node "api"). Groups with an environment: shop. If you are using per-group environments, ...
  ```

  Fix it by creating the environment with `.group("<name>")`:

  ```ts title="src/groups/backoffice/autometa.steps.ts"
  const runner = CucumberRunner.builder<BackofficeWorld>().withWorld({ state: {} }).derivable();

  export const stepsEnvironment = runner.group("backoffice").steps();
  ```

  This is why `examples/modules-optional-roots` registers on its group. Without scoping the single environment still serves every node.
- **A feature outside the project root** has the uri `../shared/a.feature` in plans and messages, as every other host writes it; the earlier runtime wrote the absolute path.
- **`-g` and `-m` are unchanged.** They narrow the step roots (when the config has `modules.relativeRoots`) and, without explicit paths, the feature roots to the selected groups; the runtime passes them to the project load. A native runner still loads every module's roots and uses scoping to keep them apart.
- **A group's feature with no steps environment ([AM2112](../reference/error-codes.md#am2112)) fails that feature and the run goes on**, as under Vitest, Jest and Playwright. The earlier runtime stopped the whole run; the console report names the feature as a failed entry titled by its uri, the exit code is 1, and `--format messages` writes it as a [failed test-run hook](../reference/messages.md#a-feature-that-fails-before-its-scenarios-run).
- **A feature that cannot be placed ([AM2108](../reference/error-codes.md#am2108)) fails that feature and the run goes on**, as under the adapters. The earlier runtime stopped the whole run with exit code 2; that is still what `AUTOMETA_STANDALONE_LEGACY=1` does. The console report names it as a failed entry titled by its uri, the exit code is 1, and `--format messages` writes it as a [failed test-run hook](../reference/messages.md#a-feature-that-fails-before-its-scenarios-run). The conformance kit's `scope/hoisted-directory` passes on this host.
- **A project with features and no step files** still runs and reports each step as undefined.

### Going back for one release

The earlier discovery and scoping code is kept for one minor release:

```bash
AUTOMETA_STANDALONE_LEGACY=1 pnpm exec autometa run --standalone
```

`1`, `true`, `yes` and `on` select it; anything else leaves the project model on. If you need the switch, please open an issue saying why: the old path will be removed.

### How the two are checked against each other

A test in `packages/cli` writes each conformance project to disk and runs the built CLI (`autometa run --standalone`, as you would) three ways: the earlier code, the project model with no manifest, and the project model reading a static manifest. Each run's scenarios come from its own Cucumber Messages output (`--format messages`) and its step handlers' trace. The new modes must meet each project's expectations and report the same scenarios, the same trace and the same exit code as the earlier code.

| Case | legacy | no manifest | static manifest |
| --- | --- | --- | --- |
| `resolution/named-config` | pass | pass | pass |
| `resolution/profile-default` | pass | pass | pass |
| `resolution/profile-env-var` | pass | pass | pass |
| `resolution/support-root` | pass | pass | pass |
| `scope/scoped-groups` | pass | pass | pass |
| `scope/global-groups` | pass | pass | pass |
| `scope/hoisted-directory` | known | known | known |
| `scope/single-environment` | known | pass | pass |
| `scope/equal-rank-tie` | pass | pass | pass |
| `hooks/order` | known | pass | pass |
| `hooks/teardown-unwinds-setup` | pass | pass | pass |

`known` is a feature that cannot run. In `scope/hoisted-directory` it is an unplaceable feature: the run stops before any scenario instead of failing one feature, in the earlier code and in the new. In `scope/single-environment` it is the legacy column only: the earlier runtime stops the whole run when a group has no steps environment, where the project model fails that group's feature and runs the rest. `hooks/order` is known in the legacy column only: the earlier runtime runs hooks in the order the files registered them, where the project model runs the root's, then the group's, then the module's, and unwinds them in teardown. The same test covers what the kit does not: `-g` narrowing, a step file no feature can see, a group that shares the root's environment, a project with no step files, `--dry-run` and `--tags`.
