# Vitest modules scoping example (hoisted features)

This example demonstrates **hoisted feature scoping** with Autometa when running via the **Vitest plugin**:

- **Tag-based** scoping using `@scope(group:modulePath)` (default)
- **Directory-based** scoping for hoisted features, inferred from the feature path under the configured feature roots

## Layout

- Hoisted features:
  - Tag-based: `src/features/hoisted-tag.feature`
  - Directory-based: `src/features/api/example/hoisted-directory.feature`
- Root steps environment: `src/autometa/root.steps.ts` (steps and a hook inherited by the `api` group)
- Group steps environment: `src/groups/api/autometa.steps.ts`
- Negative case (expected to fail, not run by `test:tags` / `test:directory`): `src/negative/group-step-at-root.feature`
- Module step definitions:
  - `src/groups/api/example/steps/example.steps.ts`
  - `src/groups/api/other/steps/example.steps.ts` (intentionally same step text; should not be visible to `api/example`)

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
| Root steps on `baseRunner.steps()` are available to a feature that runs in the `api` group environment | `src/autometa/root.steps.ts` (`a root step exists`) | both hoisted features pass (tag and directory scoping) |
| The root `BeforeScenario` hook runs in the group, once per scenario, before the group's own hook | `root.steps.ts` and `src/groups/api/autometa.steps.ts` hooks | `the root hook ran once`, `the api setup ran after the root setup` |
| Module scoping still applies to inherited and group steps | `api/other` defines the same text as `api/example` and throws | the `api/example` features pass |
| Inheritance is one way: group steps are not visible to a root feature | `src/negative/group-step-at-root.feature` via `vitest.negative.config.ts` (expected to fail) | exit code 1, `No step definition matched` for `the api group steps are loaded` |

Minimal adoption code:

```ts
// src/autometa/root.steps.ts
export const stepsEnvironment = baseRunner.steps();
stepsEnvironment.BeforeScenario("record root setup", ({ world }) => { /* ... */ });

// src/groups/api/autometa.steps.ts: inherits the root steps and hooks
export const stepsEnvironment = baseRunner.group("api").steps();
```

