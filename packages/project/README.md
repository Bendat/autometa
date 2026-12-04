# @autometa/project

Finds an Autometa project's config file and says where the project root is. The CLI, the Vitest
plugin, the Jest transformer and the Playwright loader all use it, so they agree on which config
a run uses and where its relative paths point.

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

## Errors and warnings

Findings carry an `AM` code (`ProjectDiagnostic`). Errors are thrown as `ProjectError`, which extends
`AutomationError` and carries `exitCode` 2.

| Code | Severity | Meaning |
|---|---|---|
| `AM1001` | error | No config found, or the file named by `-c` / `AUTOMETA_CONFIG` is missing. |
| `AM1004` | error or warning | A key in `defineConfig` that the schema does not know. |
| `AM1006` | warning | Temporary: a config path now resolves against the config's folder, not the working folder. Printed by the CLI. |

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
