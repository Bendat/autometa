# @autometa/project

Finds an Autometa project's config file and says where the project root is, and (in `@autometa/project/pure`)
decides which node of the project each feature runs on, which steps it can see and what a selection
leaves in. The CLI, the Vitest plugin, the Jest transformer and the Playwright loader use the
discovery half, so they agree on which config a run uses and where its relative paths point. The CLI's
standalone runtime uses the pure half.

```bash
pnpm add @autometa/project
```

## Finding the config

```ts
import { findConfig, requireConfig, resolveProjectRoot } from "@autometa/project";

const found = findConfig({ cwd: process.cwd() });
// { path: "/repo/app/autometa.config.ts", dir: "/repo/app", source: "search" }  or undefined

const required = requireConfig({ cwd: process.cwd(), configPath: "../other/autometa.ci.config.ts" });
// throws ProjectError (AM1001, exit code 2) when the file is missing

resolveProjectRoot(required.path); // "/repo/other": the folder holding the config
```

`findConfig` tries these in order and stops at the first hit:

1. `options.configPath`, the CLI's `-c/--config`. Relative paths resolve against `cwd`.
2. The `AUTOMETA_CONFIG` environment variable. The CLI sets it for the Vitest, Jest and Playwright processes it starts.
3. A search upward from `cwd`, at most 50 folders. In each folder: `autometa.config.<ext>`, then the
   shortest `autometa.<name>.config.<ext>` (alphabetical on a tie), then the parent folder.

`<ext>` is `ts`, `mts`, `cts`, `js`, `mjs` or `cjs`, tried in that order. A path from 1 or 2 must
name an existing file; if it does not, that is AM1001 and nothing is searched.

`findConfig` returns `undefined` when nothing is found; `requireConfig` throws AM1001 listing where
it looked.

## The project root

`resolveProjectRoot(configPath)` is the folder holding the config file. Every relative path in the
config (feature, step and other roots, module group roots, globs) resolves against it, wherever the
command runs from. The working folder only decides where the search for the config starts.

### Reading the root from a step file

Autometa records the root before it imports a project's step files, on every host. A file that runs during a
run reads it with `projectRoot()` and `fromProject(...segments)`, which `@autometa/autometa` exports too:

```ts
import { fromProject, projectRoot } from "@autometa/project/runtime";

projectRoot();                 // "/repo/app", whatever folder the command was started from
fromProject("data/menu.json"); // "/repo/app/data/menu.json"
```

Both throw AM1111 outside a run, when no root has been recorded.

## Errors and warnings

Findings carry an `AM` code (`ProjectDiagnostic`). Errors are thrown as `ProjectError`, which extends
`AutomationError` and carries `exitCode` 2.

| Code | Severity | Meaning |
|---|---|---|
| `AM1001` | error | No config found, or the file named by `-c` / `AUTOMETA_CONFIG` is missing. |
| `AM1004` | error or warning | A key in `defineConfig` that the schema does not know. |
| `AM1006` | warning | Temporary: a config path now resolves against the config's folder, not the working folder. Printed by the CLI. |
| `AM1111` | error | `projectRoot()` or `fromProject()` was called outside a run, before a root was recorded. |
| `AM1201` | error | A group named in the selection (`-g`) is not declared. |
| `AM1202` | error | A module named in the selection (`-m`) is not declared. |
| `AM1203` | error | A module suffix matches more than one module. |
| `AM1204` | warning | An explicit path is entirely outside the selected groups and modules. |
| `AM1205` | warning | The selection matches no scenarios. |
| `AM2108` | error or warning | A feature cannot be placed on the node its directory or `@scope` tag names. |

## Unknown config keys

The config schema drops keys it does not know, so a misspelt option used to do nothing, silently.
`checkUnknownKeys` reads the raw `defineConfig` input (kept on `Config.source`) and reports each one.

```ts
import { checkUnknownKeys } from "@autometa/project";

const findings = checkUnknownKeys(config, { strict: false, configPath: "/repo/autometa.config.ts" });
// [{ code: "AM1004", severity: "error",
//    message: 'Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?',
//    key: "default.modules.stepScopping", suggestion: "default.modules.stepScoping", ... }]
```

- A key close to a known key (case ignored; within a third of the longer name in edits, at most 3; or two
  neighbouring letters swapped) is an **error** with a "did you mean" hint.
- Any other unknown key is a **warning**: it is ignored, and may be deliberate.
- With `strict: true` (the CLI's `--strict`) every unknown key is an error.

`suggestKey(key, known)` exposes the matching rule on its own.

## The pure core: `@autometa/project/pure`

The scope rules with no file-system access and no Node-only import. Give it the config's scope settings,
the features and the registered steps (paths relative to the project root, forward slashes) and it gives
back plain data.

```ts
import { resolveProject, explain, formatExplanation } from "@autometa/project/pure";

const step = (source: string, file: string) => ({
  keyword: "Given" as const,
  expression: { kind: "cucumber" as const, source },
  source: { file, line: 1 },
});

const model = resolveProject(
  {
    root: "/repo",
    config: {
      roots: { features: ["features", "src/groups"] },
      modules: {
        stepScoping: "scoped",
        groups: {
          "admin-api": { root: "src/groups/admin-api", modules: ["contract-repair"] },
          shop: { root: "src/groups/shop", modules: ["cart"] },
        },
      },
    },
    features: [
      { uri: "src/groups/admin-api/contract-repair/repair.feature", name: "Contract repair" },
      { uri: "features/audit.feature", name: "Audit trail", tags: ["@scope(admin-api)"] },
    ],
    steps: [
      step("the service is up", "src/steps/common.steps.ts"),
      step("an admin signs in", "src/groups/admin-api/auth.steps.ts"),
      step("a contract needs repair", "src/groups/admin-api/contract-repair/repair.steps.ts"),
      step("a shopper adds {int} items", "src/groups/shop/cart/cart.steps.ts"),
    ],
  },
  { groups: ["admin-api"] }                       // optional: -g, -m, tags, paths
);

model.features.map((f) => [f.uri, f.node, f.nodeOrigin]);
// [["src/groups/admin-api/contract-repair/repair.feature", "admin-api/contract-repair", "path"],
//  ["features/audit.feature", "admin-api", "scope-tag"]]

console.log(formatExplanation(explain(model, "features/audit.feature")!));
// features/audit.feature runs on group "admin-api".
//   Its @scope tag names group "admin-api".
//   ...
//   Steps it sees, in the order they are tried (2):
//     Given "an admin signs in"  [admin-api]  (src/groups/admin-api/auth.steps.ts:1)
//     Given "the service is up"  [root]  (src/steps/common.steps.ts:1)
```

- `resolveProject(input, selection?)` places every feature on a node (and records which rule decided),
  derives ids for steps and scenarios, lists each node's visible steps most specific first, and marks
  nodes, features and scenarios selected or not. Findings come back in `model.diagnostics`.
- `explain(model, uri)` answers "why does this feature run here, and which steps does it see?".
- The rules are exported one by one: `createScopeIndex`, `nodeForFile`, `nodeForFeature`, `isVisible`,
  `visibleSteps`, `parseScopeTag`, `selectNodes`, `deriveStepId`, `deriveScenarioId`.
- Step ids are `sha1(node | keyword | expression kind | expression source)` shortened to 12 characters,
  with `-2`, `-3` for repeats on one node. They never come from a counter.
- Equal-rank steps keep the order they were registered in.

See the [project API reference](https://bendat.github.io/autometa/docs/concepts/for-tool-authors/project-api) and
[How Autometa decides what runs](https://bendat.github.io/autometa/docs/concepts/how-autometa-decides-what-runs)
for every function, the model's shape and worked examples.
