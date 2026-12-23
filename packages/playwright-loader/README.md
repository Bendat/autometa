# @autometa/playwright-loader

Node.js module loader hooks for transforming `.feature` files into Playwright test suites.

## Overview

This package provides the infrastructure to run Gherkin feature files directly with Playwright by leveraging Node.js customization hooks to transform `.feature` imports on-the-fly.

## Installation

```bash
pnpm add -D @autometa/autometa @autometa/playwright-loader @playwright/test
```

A project lists `@autometa/autometa`, this package and Playwright, and whatever its own files import. The loader depends on `@autometa/playwright-executor` and `@autometa/runner`, which the module it generates for a feature file calls, so you do not list them. The generated module imports `@playwright/test` from your project, because Playwright refuses a second copy. See [What to list](https://bendat.github.io/autometa/docs/reference/api/packages-and-imports#what-to-list).

## Usage

### Option 1: Import in playwright.config.ts

```typescript
import '@autometa/playwright-loader/register';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: '**/*.feature',
});
```

### Option 2: Use with NODE_OPTIONS

```bash
NODE_OPTIONS="--import @autometa/playwright-loader/register" npx playwright test
```

### Option 3: Use with autometa CLI

```typescript
// autometa.config.ts
import { defineConfig } from '@autometa/autometa/config';

export default defineConfig({
  runner: 'playwright',
  roots: {
    features: ['features'],
    steps: ['steps'],
  },
});
```

Then run:

```bash
pnpm autometa run
```

## The reporter

`@autometa/playwright-loader/reporter` prints a run the way `autometa run --standalone` does: a scenario that passed is one line, and one that did not pass lists its steps with the error under the step that failed, its code frame and what the step wrote to the console. List it in `playwright.config.ts`, beside Playwright's own `html` reporter if you like:

```typescript
export default defineConfig({
  reporter: [['@autometa/playwright-loader/reporter'], ['html', { open: 'never' }]],
});
```

It prints to the terminal, so it takes the place of `list`, `line` and `dot`. Its options are `logs`, `stack`, `color` and `root`. See [Runners & loaders](https://bendat.github.io/autometa/docs/how-to/running/runners) and [Terminal output](https://bendat.github.io/autometa/docs/reference/technical/terminal-output#under-playwright).

## `page`, `context`, `request` and `browserName`

A scenario's world has Playwright's own fixtures under their names. `request` and `browserName` are always there; a group or module that needs a browser says so, and the types come from one import:

```typescript
import '@autometa/playwright-loader/world';

export const board = root.group('board', { playwright: ['page'] });

board.When('the board is opened', async ({ page }) => {
  await page.goto('/board');
});
```

See [Runners & loaders](https://bendat.github.io/autometa/docs/how-to/running/runners).

## How It Works

1. **Node.js Module Hooks**: The loader uses Node.js's `module.register()` API to intercept `.feature` file imports.

2. **Resolve Hook**: When a `.feature` file is imported, the resolve hook marks it with a custom format.

3. **Load Hook**: The load hook transforms the `.feature` content into a Playwright test module:
   - Parses the Gherkin content
   - Loads step definitions from `autometa.config.ts`
   - Generates `test.describe()` and `test()` blocks

4. **Playwright Integration**: The generated code uses Playwright's fixtures (`page`, `context`, etc.) and assertions.

The features a spec file imports are declared to Playwright in the order of its imports, so they list and run in that order. The loader loads them one after another, so a feature whose step files load slowly is not overtaken by a later import. The order of spec files, `fullyParallel` and several workers remains Playwright's.

## Requirements

- Node.js 22.19+ (module customization hooks)
- Playwright 1.40+
- TypeScript (recommended)

## Architecture

```
.feature file import
        │
        ▼
┌───────────────────┐
│   resolve hook    │ ← Intercepts .feature specifiers
└───────────────────┘
        │
        ▼
┌───────────────────┐
│    load hook      │ ← Transforms to Playwright test code
└───────────────────┘
        │
        ▼
┌───────────────────┐
│  Playwright test  │ ← Native execution with fixtures
└───────────────────┘
```

## License

MIT
