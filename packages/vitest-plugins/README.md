# @autometa/vitest-plugins

Vite plugin for Autometa: it turns each `.feature` file into a Vitest test suite.

## Installation

```bash
pnpm add -D @autometa/autometa @autometa/vitest-plugins vitest
```

A project lists `@autometa/autometa`, this package and Vitest, and whatever its own files import. The plugin depends on `@autometa/vitest-executor` and `@autometa/runner`, which the module it generates for a feature file calls, so you do not list them. Vitest's `test.include` must cover the folders in `roots.features`. See [What to list](https://bendat.github.io/autometa/docs/reference/api/packages-and-imports#what-to-list).

## Usage

```ts
// vitest.config.ts
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["src/**/*.feature"] },
});
```

The plugin reads `autometa.config.ts` (or `.js`, `.mjs`, and so on) to find the step files, and generates a module for each feature file. That module imports `vitest` from your project and everything else from this package's own `runtime` module.

## License

MIT
