# Vitest modules scoping example (hoisted features)

This example demonstrates **hoisted feature scoping** with Autometa when running via the **Vitest plugin**. The project is a suite tree: a root, an `api` group and two modules under it.

- **Tag-based** scoping using `@scope(group:modulePath)` (default)
- **Directory-based** scoping for hoisted features, inferred from the feature path under the configured feature roots

## Layout

- Tree nodes (each imports its parent):
  - Root: `src/suite.ts` (`defineSuite`, the root steps and hooks, and the `lifecycle` fixture)
  - Group: `src/groups/api/node.ts` (`root.group("api")`), with its steps and hooks in `src/groups/api/api.steps.ts`
  - Modules: `src/groups/api/example/node.ts` and `src/groups/api/other/node.ts` (`api.module(...)`)
- Module step definitions:
  - `src/groups/api/example/steps/example.steps.ts`
  - `src/groups/api/other/steps/example.steps.ts` (intentionally same step text; should not be visible to `api/example`)
- Hoisted features:
  - Tag-based: `src/features/hoisted-tag.feature`
  - Directory-based: `src/features/api/example/hoisted-directory.feature`
- Negative case (expected to fail, not run by `test:tags` / `test:directory`): `src/negative/group-step-at-root.feature`
- `autometa.config.ts` lists the root, then every `node.ts`, then the step files in `roots.steps`, and gives the `api` group's folder and modules in `modules.groups`.

## Run

From the repo root:

- Tag-based (no directory inference):
  - `pnpm --filter @autometa/examples-vitest-modules-scoping test:tags`
- Directory-based (infer group/module from `src/features/<group>/<modulePath>/...`):
  - `pnpm --filter @autometa/examples-vitest-modules-scoping test:directory`
- Integration playbook (both of the above, plus a negative case; runs in CI):
  - `pnpm --filter @autometa/examples-vitest-modules-scoping test:integration`

## What this demonstrates (group environments under the Vitest plugin)

`integration/modules-scoping-playbook.test.mjs` runs Vitest with each config and
checks exit codes, test counts and the reported error for the negative case.

| Behaviour | Where it is shown | Checked by |
| --- | --- | --- |
| Root steps are available to a feature that runs in the `api` group | `src/suite.ts` (`a root step exists`) | both hoisted features pass (tag and directory scoping) |
| The root `Before` hook runs in the group, once per scenario, before the group's own hook | `src/suite.ts` and `src/groups/api/api.steps.ts` hooks, both pushing to the `lifecycle` fixture | `the root hook ran once`, `the api setup ran after the root setup` |
| Module scoping still applies to inherited and group steps | `api/other` defines the same text as `api/example` and throws | the `api/example` features pass |
| Inheritance is one way: group steps are not visible to a root feature | `src/negative/group-step-at-root.feature` via `vitest.negative.config.ts` (expected to fail) | exit code 1, `AM2101: No step definition matched` for `the api group steps are loaded` |

## Minimal adoption code

The root declares what every node below it sees. A group or module imports its parent node and declares what is local to it:

```ts
// src/suite.ts: the root
import { defineSuite, slot } from "@autometa/autometa";

export const root = defineSuite({
  state: { rootSeen: slot<boolean>() },
  fixtures() {
    return { lifecycle: (): string[] => [] }; // built per scenario, so every scenario starts empty
  },
});
export const { Given, Then, Before } = root;

Before(({ app }) => {
  app.lifecycle.push("root:before");
});
```

```ts
// src/groups/api/node.ts: a group. It inherits the root's steps, hooks, state and fixtures.
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

export const api = root.group("api", {
  state: { apiSeen: slot<boolean>() },
});
export const { Given, Then, Before } = api;
```

```ts
// src/groups/api/example/node.ts: a module of the api group. It sees its own steps, the group's and the root's.
import { slot } from "@autometa/autometa";
import { api } from "../node";

export const example = api.module("example", {
  state: { exampleSeen: slot<boolean>() },
});
export const { Given } = example;
```

The config lists the nodes before the steps that use them, and says where the group's folder and modules are:

```ts
// autometa.config.ts
roots: {
  steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
},
modules: {
  stepScoping: "scoped",
  groups: { api: { root: "src/groups/api", modules: ["example", "other"] } },
},
```
