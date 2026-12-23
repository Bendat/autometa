# @autometa/autometa

Autometa is a test framework for behaviour written as Gherkin features. `@autometa/autometa` is the one package you install and import from: the suite tree, the step vocabulary, assertions, the HTTP client, configuration and the `autometa` command.

## Installation

```bash
pnpm add -D @autometa/autometa typescript
```

```bash
npm install --save-dev @autometa/autometa typescript
```

```bash
yarn add --dev @autometa/autometa typescript
```

Node.js 22.19 or later is required. Autometa runs on its own standalone runtime, or hands the run to Vitest, Jest or Playwright through a host package: see [Choose a host](https://bendat.github.io/autometa/docs/how-to/running/runners).

## Quick start

Save a feature, then describe the steps it needs. This is the whole of a minimal project. The [Quick start](https://bendat.github.io/autometa/docs/guide/quick-start) builds it from an empty folder.

```gherkin title="src/features/opening.feature"
Feature: Opening the café

  Scenario: The café opens
    Given the café is open
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts"],
    },
  },
});
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given } = root;
```

```ts title="src/steps/opening.steps.ts"
import { Given } from "../suite";

Given("the café is open", ({ log }) => {
  log("the doors are unlocked");
});
```

Run it:

```bash
pnpm exec autometa run --standalone
```

```text
Feature: Opening the café
  ✓ Scenario: The café opens (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

Use `pnpm exec autometa`. The name `npx autometa` runs a different package.

## What is in the package

- **The suite tree**: `defineSuite`, `defineParameterType`, `defineMatcher`, `slot`, `response`, `fixture`, `override`, `packageFixture`, `defineEnv`, `defineStepPack` and the node types. See [Packages and imports](https://bendat.github.io/autometa/docs/reference/api/packages-and-imports).
- **Assertions**: `ensure` and `is`.
- **The HTTP client**: `HTTP`, its errors, `httpClient` and `httpMatchers`.
- **Configuration**: `defineConfig` from `@autometa/autometa/config`. See [Configuration](https://bendat.github.io/autometa/docs/reference/technical/configuration).
- **The `autometa` command**: `run`, `list`, `steps`, `verify`, `env`, `generate` and `coverage`. See [CLI reference](https://bendat.github.io/autometa/docs/reference/technical/cli).

Subpaths are opt-in: `@autometa/autometa/http/steps`, `/env`, `/openapi`, `/gherkin` and `/events`.

## Documentation

- [Guide](https://bendat.github.io/autometa/docs/guide/quick-start): a project built from nothing, one chapter at a time.
- [How-to](https://bendat.github.io/autometa/docs/how-to/running/runners): one task per page, such as running on Vitest, retrying flaky scenarios or checking steps.
- [API reference](https://bendat.github.io/autometa/docs/reference/api/packages-and-imports): what each function takes and returns.
- [Technical reference](https://bendat.github.io/autometa/docs/reference/technical/cli): commands, configuration, files and error codes.
