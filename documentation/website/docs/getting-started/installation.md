---
sidebar_position: 2
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Installation

Autometa v1 installs through any Node package manager. The packages published under `@autometa/*` are versioned independently (for example `@autometa/core@1.0.0-rc.5` alongside `@autometa/cli@1.0.0-rc.7`), so install them through the same dist-tag to keep the coordinator, runner, executors, builder, and assertion libraries in sync. See [Release candidates, peer dependencies and module formats](#release-candidates-peer-dependencies-and-module-formats).

## Core packages

Prefer the umbrella package:

- `@autometa/core` – ergonomics-focused entrypoint that re-exports user-facing APIs via subpaths:
	- `@autometa/core/runner`, `@autometa/core/config`, `@autometa/core/assert`, `@autometa/core/http`, etc.

Install the CLI and core:

```bash
pnpm add -D @autometa/cli typescript
pnpm add @autometa/core
```

You can still import specific packages directly if you prefer, but `@autometa/core` keeps imports consistent across examples and reduces boilerplate.

## Configure your runner

Pick the tab that matches your stack. Each snippet mirrors the code in `/examples/<runner>-functions`, so you can copy it verbatim and adapt paths as needed.

Runner integrations are installed separately (they are not bundled into `@autometa/cli`). For example, there is no `@autometa/playwright-runner` package — Playwright support comes from `@autometa/playwright-loader` and `@autometa/playwright-executor`.

<Tabs groupId="runner" defaultValue="jest" values={[{label: 'Jest', value: 'jest'},{label: 'Vitest', value: 'vitest'},{label: 'Playwright', value: 'playwright'}]}>

<TabItem value="jest">

### 1. Install runner dependencies

```bash
pnpm add -D jest ts-jest @types/jest
pnpm add @autometa/jest-executor @autometa/jest-transformer
```

### 2. Create `autometa.config.ts`

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
	default: {
		runner: "jest",
		roots: {
			features: ["./features"],
			steps: ["./src/step-definitions.ts"],
		},
	},
});
```

### 3. Wire the Jest transformer

```js title="jest.config.cjs"
module.exports = {
	transform: {
		"^.+\\.feature$": "@autometa/jest-transformer",
		"^.+\\.tsx?$": [
			"ts-jest",
			{ useESM: true },
		],
	},
	testMatch: ["**/features/**/*.feature"],
	moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json", "feature"],
	extensionsToTreatAsEsm: [".ts"],
	testEnvironment: "node",
};
```

### 4. Run the features

Add `"features": "jest --config jest.config.cjs"` to your `package.json` scripts and execute `pnpm features`.

</TabItem>

<TabItem value="vitest">

### 1. Install runner dependencies

```bash
pnpm add -D vitest
pnpm add @autometa/vitest-executor @autometa/vitest-plugins
```

### 2. Create `autometa.config.ts`

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
	default: {
		runner: "vitest",
		roots: {
			features: ["../.features"],
			steps: ["./src/steps", "./src/step-definitions.ts"],
			parameterTypes: ["./src/support/parameter-types.ts"],
		},
		test: {
			timeout: [30, "s"],
		},
	},
});
```

### 3. Enable the Autometa Vitest plugin

```ts title="vitest.config.ts"
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
	plugins: [autometa()],
	test: {
		environment: "node",
		include: ["../.features/**/*.feature"],
		hookTimeout: 30_000,
		testTimeout: 30_000,
	},
});
```

### 4. Run the features

Execute `pnpm vitest --run` or add `"features": "vitest run"` to stay in sync with the example.

</TabItem>

<TabItem value="playwright">

### 1. Install runner dependencies

```bash
pnpm add -D @playwright/test
pnpm add @autometa/playwright-executor @autometa/playwright-loader
```

### 2. Create `autometa.config.ts`

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
	default: {
		runner: "playwright",
		roots: {
			features: ["../.features"],
			steps: ["./src/autometa/steps.ts", "./src/steps/**/*.steps.*"],
			parameterTypes: ["./src/autometa/parameter-types.ts"],
		},
		test: {
			timeout: [30, "s"],
		},
	},
});
```

### 3. Point Playwright at the loader

```ts title="playwright.config.ts"
import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "./src",
	testMatch: "**/*.spec.ts",
	reporter: "list",
	use: {
		baseURL: process.env.BREW_BUDDY_BASE_URL ?? "http://localhost:4000",
		trace: "on-first-retry",
	},
	timeout: 30_000,
});
```

Add a lightweight spec (e.g., `src/features.spec.ts`) that imports each `.feature` you want to run. The loader transforms those imports into `test.describe` blocks, so you only maintain one Playwright entry point.

Wire the loader by importing `@autometa/playwright-loader/register` inside the spec (or set `NODE_OPTIONS="--import @autometa/playwright-loader/register"` when launching Playwright) so `.feature` imports compile correctly.

### 4. Run the features

Use the CLI to compile `.feature` files and execute them through Playwright:

```bash
pnpm autometa run
```

The CLI searches upward from the folder you run it in for `autometa.config.{ts,mts,cts,js,mjs,cjs}` or `autometa.<name>.config.*`, so it also works from a subfolder. The folder that holds the config is the project root, and the config's relative paths resolve against it.
Pass `-c/--config` (or set `AUTOMETA_CONFIG`) to select a specific file when you maintain multiple configs; the Playwright process the CLI starts uses the same file. See [Config discovery and the project root](../reference/cli.md#config-discovery-and-the-project-root).

### Playwright TypeScript/ESM notes

For smooth TS + ESM interop in Playwright projects, we recommend:

```json title="tsconfig.json"
{
	"compilerOptions": {
		"module": "ESNext",
		"moduleResolution": "Bundler"
	}
}
```

</TabItem>

</Tabs>

## Execute your suite

Regardless of the runner you pick, `@autometa/cli` keeps the entry point identical. It reads `autometa.config.ts`, resolves the step bundle you exported, and decides whether to hand execution off to Jest/VITEST or stay in the standalone runtime.

```bash
pnpm autometa run             # respects the feature roots from autometa.config.ts
pnpm autometa run --watch     # delegates to the native runner when available
pnpm autometa run --dry-run   # resolve every step without running steps or hooks; fails on undefined/ambiguous steps
pnpm autometa run --tags "@smoke and not @slow"   # run only matching scenarios
pnpm autometa run --standalone # force the built-in runtime if you want to bypass Jest/Vitest
```

Pass `-c path/to/autometa.config.ts` when you maintain per-runner config files. Otherwise the CLI searches upward from the folder you run it in and uses the nearest `autometa.config.*` (or `autometa.<name>.config.*`). Its folder becomes the project root: `roots`, group roots and globs in the config resolve against it, wherever you ran the command from.

```bash
cd packages/app/src
pnpm autometa run                                  # nearest config above this folder
pnpm autometa run -c ../../configs/autometa.ci.config.ts   # a specific file; Vitest, Jest and Playwright use it too
```

If you upgrade from a version that resolved those paths against the folder you ran from, the CLI prints an `AM1006` warning when a path exists in both places. See [AM1006](../reference/cli.md#am1006-paths-that-now-resolve-elsewhere).

To choose scenarios by tag or to check that every step is defined before running anything, see [Tag filtering](../reference/cli.md#tag-filtering) and [Dry run](../reference/cli.md#dry-run) in the CLI reference.

## Optional building blocks

### DTO builder for fixtures

```ts
import { DtoBuilder } from "@autometa/dto-builder";

interface CreateOrderDto {
	orderId: string;
	total: number;
	items: Array<{ sku: string; quantity: number }>;
}

const orderFactory = DtoBuilder.forInterface<CreateOrderDto>({
	defaults: {
		orderId: () => crypto.randomUUID(),
		total: 0,
		items: () => [],
	},
});

const order = await orderFactory
	.create()
	.items((list) => list.append({ sku: "sku-1", quantity: 2 }))
	.total((value) => value + 20)
	.assign("currency", "USD")
	.build();
```

Use the builder in world hooks or step definitions to keep fixtures deterministic across runners.

### Assertion plugins with `ensure(...)`

```ts
import {
	createEnsureFactory,
	ensure as baseEnsure,
	type AssertionPlugin,
} from "@autometa/assertions";
import {
	ensureHttp,
	type HttpEnsureChain,
	type HttpResponseLike,
} from "@autometa/http";

type World = { lastResponse?: HttpResponseLike };

const responsePlugin: AssertionPlugin<World, HttpEnsureChain<HttpResponseLike>> =
	({ ensure, isNot }) =>
	(world) => {
		const response = ensure
			.always(world.lastResponse, { label: "last response" })
			.toBeDefined().value;

		return ensureHttp(response, { label: "http response", negated: isNot });
	};

export const useEnsure = createEnsureFactory(baseEnsure, {
	response: responsePlugin,
});

const ensure = useEnsure(world);

ensure.response.toHaveStatus(200);
ensure.not.response.toHaveStatus(500);
```

Plugins let you attach domain helpers (API verifiers, database checks, schema matchers) directly to the assertion chain. Because the factory is world-aware, your facets transparently access shared context without leaking globals.

## Release candidates, peer dependencies and module formats

### Installing the release candidate (`rc` dist-tag)

v1 is currently published as release candidates (`1.0.0-rc.N`, and `2.0.0-rc.N` for `@autometa/http`). Every
release candidate is published under the `rc` dist-tag, and publishing a release candidate never moves `latest`.
Install with `@rc` to get the newest release candidate of each package:

```bash
pnpm add @autometa/core@rc
pnpm add -D @autometa/cli@rc

# runner integration, for example Vitest
pnpm add @autometa/vitest-executor@rc @autometa/vitest-plugins@rc
```

```bash
npm install @autometa/core@rc && npm install -D @autometa/cli@rc
yarn add @autometa/core@rc && yarn add -D @autometa/cli@rc
```

Because packages are versioned independently, use the tag rather than one version number for every package. To see
what a tag currently points at:

```bash
npm view @autometa/core dist-tags
# { rc: '1.0.0-rc.5', latest: '1.0.0-rc.5' }
```

`latest` is not updated by release candidates, so a plain `pnpm add @autometa/core` can install an older release
candidate than `@rc`. Upgrade with the tag too: `pnpm up "@autometa/*@rc"`.

### Vitest peer dependencies

`@autometa/vitest-plugins` and `@autometa/vitest-executor` use the Vitest (and, for the plugin, Vite) installed in
your project, through peer dependencies. From the release candidates published after `@autometa/vitest-plugins@1.0.0-rc.5`
and `@autometa/vitest-executor@1.0.0-rc.4` the ranges are:

| Package | Peer dependency | Supported range |
| --- | --- | --- |
| `@autometa/vitest-plugins` | `vitest` | `^1.0.0 \|\| ^2.0.0 \|\| ^3.0.0` |
| `@autometa/vitest-plugins` | `vite` | `^5.0.0 \|\| ^6.0.0` |
| `@autometa/vitest-plugins` | `@autometa/runner`, `@autometa/gherkin`, `@autometa/vitest-executor` | the exact versions released with it |
| `@autometa/vitest-executor` | `vitest` | `^1.0.0 \|\| ^2.0.0 \|\| ^3.0.0` |

`@autometa/vitest-plugins@1.0.0-rc.5` and earlier declare `vitest ^1.0.0` and `vite ^5.0.0` only, and
`@autometa/vitest-executor@1.0.0-rc.4` and earlier declare no `vitest` peer, so with those versions a newer Vitest
installs with a peer warning.

Vitest 1.4, 2.1 and 3.2, with Vite 5 and 6, have been verified. Vite 7 is not supported yet. Vitest installs a
compatible Vite itself, so you normally only add `vitest`:

```bash
pnpm add -D vitest@^3
pnpm add @autometa/vitest-executor@rc @autometa/vitest-plugins@rc
```

npm (7+) and pnpm (8+, with the default `auto-install-peers`) install missing peers for you. If your package manager
reports an unmet peer for `@autometa/runner` or `@autometa/gherkin`, add them with the same tag
(`pnpm add @autometa/runner@rc @autometa/gherkin@rc`). An unmet `vitest` or `vite` peer warning means your Vitest
or Vite major is outside the ranges above.

### ES modules and CommonJS

Autometa packages are ES modules (`"type": "module"`) that also ship a CommonJS build, selected through the
`exports` conditions:

```ts
// ESM: TypeScript with "module": "ESNext"/"NodeNext", .mjs files, or "type": "module" projects
import { CucumberRunner } from "@autometa/core/runner";
import { defineConfig } from "@autometa/core/config";
```

```js
// CommonJS: .cjs files such as jest.config.cjs, or projects without "type": "module"
const { CucumberRunner } = require("@autometa/core/runner");
```

Things to know:

- The entry points load in plain Node, without a bundler or a Vitest `deps.inline` / `server.deps.inline`
  workaround. Every subpath (`@autometa/core/runner`, `@autometa/core/config`, ...) of every package is loaded with
  both `import()` and `require()` in CI before release.
- `require()` resolves to the CommonJS build, so it doesn't depend on Node's own `require()` of ES modules.
- Import from the package name and its documented subpaths (`@autometa/core/runner`), not from files inside `dist/`.
- Release candidates up to `@autometa/core@1.0.0-rc.5` and `@autometa/cli@1.0.0-rc.7` can fail in plain Node with
  errors such as
  `Named export 'isValidDate' not found` (`@autometa/datetime`),
  `does not provide an export named 'ExecuteFeatureOptions'` (`@autometa/core`),
  `ERR_MODULE_NOT_FOUND` for `source-map-support/register` (`@autometa/cli`), or
  `module is not defined in ES module scope` when requiring `@autometa/types` or `@autometa/overloaded`. If you see
  one of these, upgrade to a later release candidate with `@rc` and remove any inlining workaround you added for it.

### TypeScript module settings

Every package ships two sets of declarations next to its two builds, and each `exports` condition points at its own:

| Condition | Runtime file | Declarations |
| --- | --- | --- |
| `import` | `dist/index.js` | `dist/index.d.ts` |
| `require` | `dist/index.cjs` | `dist/index.d.cts` |

The same holds for every subpath, for example `@autometa/executor/internal` resolves to `dist/internal.d.ts` from an ES module and `dist/internal.d.cts` from a CommonJS file. So TypeScript types a `require()` of a package as CommonJS, and an `import` as an ES module, under every `moduleResolution` setting below.

**CommonJS project** (no `"type": "module"` in your `package.json`, or `.cts` files):

```json title="tsconfig.json"
{
	"compilerOptions": {
		"module": "node16",
		"moduleResolution": "node16",
		"target": "ES2022",
		"strict": true,
		"esModuleInterop": true
	}
}
```

```ts title="src/steps.cts"
import { defineConfig } from "@autometa/core/config";
import { toPosix } from "@autometa/project/pure";
import { HTTP } from "@autometa/http";

// Compiled to require("@autometa/core/config"), typed from dist/config.d.cts.
export default defineConfig({ default: { runner: "vitest" } });

// Subpath exports resolve the same way: @autometa/project/pure -> dist/pure/index.d.cts.
export const shown = toPosix("features\\login.feature");

// The require() form is typed from the same .d.cts files.
import http = require("@autometa/http");
export const client: http.HTTP = HTTP.create();
```

**ES module project** (`"type": "module"` in your `package.json`, or `.mts` files). Relative imports in your own code need their `.js` extension under `node16`/`nodenext`; imports of Autometa packages do not:

```json title="tsconfig.json"
{
	"compilerOptions": {
		"module": "node16",
		"moduleResolution": "node16",
		"target": "ES2022",
		"strict": true
	}
}
```

```ts title="src/steps.ts"
import { defineConfig } from "@autometa/core/config";
import { HTTP } from "@autometa/http";
import { world } from "./world.js"; // your own file: explicit extension
```

`"module": "nodenext"` with `"moduleResolution": "nodenext"` behaves the same as `node16` for these packages.

**Bundler or test runner** (Vite, Vitest, esbuild, webpack, `tsx`):

```json title="tsconfig.json"
{
	"compilerOptions": {
		"module": "ESNext",
		"moduleResolution": "Bundler"
	}
}
```

`"moduleResolution": "Bundler"` needs TypeScript 5.0 or newer.

**Classic Node resolution** (`"moduleResolution": "node"`, also written `node10`) ignores `exports` and reads `types` and `typesVersions` from `package.json`. Both are set, so subpaths such as `@autometa/core/runner` and `@autometa/executor/internal` resolve here too:

```json title="tsconfig.json"
{
	"compilerOptions": {
		"module": "commonjs",
		"moduleResolution": "node"
	}
}
```

These combinations are checked on every change: CI packs each published package, installs the tarballs into a scratch project and compiles a small consumer for each setting above against them (`pnpm run verify:consumer-types` in the repository).

#### Troubleshooting types

| Error | Cause and fix |
| --- | --- |
| `TS1479: The current file is a CommonJS module whose imports will produce 'require' calls; however, the referenced file is an ECMAScript module` on an `@autometa/*` import | You have a release candidate that predates the `.d.cts` declarations. Upgrade with `@rc`. If it names a third-party package such as `@cucumber/messages`, that package is ES-module-only; set `"skipLibCheck": true` or use TypeScript 5.8 or newer, which allows `require` of an ES module. Types still resolve. |
| `TS2307: Cannot find module '@autometa/core/runner'` with `"moduleResolution": "node"` | The package version predates the `typesVersions` entries for its subpaths. Upgrade with `@rc`, or switch to `node16`, `nodenext` or `Bundler`. |
| `TS2834` or `TS2835` inside `node_modules/@autometa/*/dist/*.d.ts`, or exports typed as `any` under `node16` from an ES module | Declarations from before explicit `.js` extensions in relative imports. Upgrade with `@rc`. |
