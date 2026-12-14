---
title: "Installation"
sidebar_label: "Installation"
description: "Install Autometa and set up Jest, Vitest, Playwright or the standalone runtime."
slug: /guide/installation
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Installation

Autometa v1 installs through any Node package manager. The packages published under `@autometa/*` are versioned independently (for example `@autometa/autometa@1.0.0-rc.5` alongside `@autometa/vitest-plugins@1.0.0-rc.6`), so install them through the same dist-tag to keep the runner, the host package and the assertion libraries in sync. See [Release candidates, peer dependencies and module formats](#release-candidates-peer-dependencies-and-module-formats).

## Two packages

A project installs two Autometa packages: `@autometa/autometa`, which you import from, and one host package for the runner you use (`@autometa/vitest-plugins`, `@autometa/jest-transformer` or `@autometa/playwright-loader`). Both live under `@autometa/*`, and `@autometa/core` is not published any more: it was renamed to `@autometa/autometa`.

`@autometa/autometa` is the entry point for everything you write in a project, and it carries the `autometa` command:

- The suite tree and the step vocabulary: `defineSuite`, `defineParameterType`, `defineMatcher`, `slot`, `response`, `defineEnv`, `defineStepPack`, the node types and more.
- Assertions: `ensure` and `is`.
- The HTTP client and everything that goes with it: `HTTP`, its errors, `httpClient`, `httpMatchers`, `capturePlugin`. These are the names `@autometa/http` and `@autometa/http/runner` export, so you import them from the root and install nothing else.
- Subpaths for what you opt into: `@autometa/autometa/config` (`defineConfig`), `@autometa/autometa/http/steps` (the HTTP step packs), `@autometa/autometa/env`, `@autometa/autometa/openapi`, `@autometa/autometa/gherkin` and `@autometa/autometa/events`.

Install it with TypeScript, and the host package of your runner (see [Configure your runner](#configure-your-runner)):

```bash
pnpm add -D @autometa/autometa typescript
```

A step file then imports from the one package:

```ts title="any step file"
import { defineSuite, ensure, httpClient } from "@autometa/autometa";
import { httpSteps } from "@autometa/autometa/http/steps";
import { defineConfig } from "@autometa/autometa/config";
```

`@autometa/http` is still a published package, and `@autometa/autometa` depends on it, so you do not list it. Importing from it directly keeps working, but the documentation teaches the root. One name exists in two packages: `StatusCode` is the union of the status codes `@autometa/status-codes` names, and `@autometa/http` has its own `StatusCode` (any integer from 100 to 599). The root exports the first one as `StatusCode` and the second as `HttpStatusCode`; `@autometa/autometa/http` keeps the second as `StatusCode`.

Your steps import the suite tree from `@autometa/autometa` (and from your own `#groups/*` aliases), never from the internal `@autometa/suite-tree` package.

### What to list

A project lists **`@autometa/autometa`, one host package, and the host**, and then whatever its own files import:

| You run | Your project lists |
| --- | --- |
| The standalone runtime (`autometa run --standalone`) | `@autometa/autometa` |
| Vitest | `@autometa/autometa`, `@autometa/vitest-plugins`, `vitest` |
| Jest | `@autometa/autometa`, `@autometa/jest-transformer`, `jest` |
| Playwright | `@autometa/autometa`, `@autometa/playwright-loader`, `@playwright/test` |

Your own files import only from `@autometa/autometa` and its subpaths, so nothing else of Autometa's is listed, and `typescript` is the one other package every project has.

You do not list `@autometa/http`, `@autometa/env`, `@autometa/openapi`, `@autometa/gherkin`, `@autometa/events`, `@autometa/runner`, `@autometa/executor`, `@autometa/scopes`, the executors (`@autometa/vitest-executor`, `@autometa/jest-executor`, `@autometa/playwright-executor`) or `@autometa/cli`. The host package depends on the executor and the runner its generated module calls, so they install beside it, and `@autometa/autometa` depends on the CLI, so `pnpm exec autometa` works from `@autometa/autometa` alone. Listing the CLI as well is allowed. A project that already lists the others keeps working: the extra entries are unused, and you can drop them.

Why only the host and the host package: the host reads each `.feature` file through the plugin, which writes a small module for it. That module is resolved from the feature file, so as your project. It imports the host (`vitest`, `@jest/globals`, `@playwright/test`), which is yours, and the plugin's own `runtime` module by absolute path. The runtime module imports the executor and the runner, and a package's own dependencies are found from its own file under every package layout. Before this, the generated module imported the executor and the runner from your project, and pnpm's strict layout (and Yarn Plug'n'Play) hid them unless you listed them yourself.

Two things stay yours to check:

- **The host's pattern must cover the feature roots.** `roots.features` in `autometa.config.ts` says where the features are, and the host has its own list: `test.include` in Vitest, `testMatch` in Jest, and on Playwright the spec file that imports each feature. Write the pattern so it matches the folders in `roots.features`, as the tabs below do.
- **One copy of each Autometa package.** Your step files reach `@autometa/runner` through `@autometa/autometa`, and the generated module reaches it through the host package. They are one copy when the versions agree, which they do for packages released together. Upgrade the `@autometa/*` packages together, with the same dist-tag. Two copies with different shared state are [AM1021](../reference/technical/error-codes.md#am1021).

What was measured: CI packs every package, installs the tarballs into a scratch project per host with each project listing exactly the table above, and runs one feature to one passed scenario (`pnpm run verify:consumer-install` in the repository). It does this with **pnpm** (strict layout) and **npm** (hoisted layout), for the standalone runtime, Vitest, Jest and Playwright. Yarn Plug'n'Play was tried once, for the Vitest project, and ran the feature; it is not part of CI, so if it fails for you, set `nodeLinker: node-modules` in `.yarnrc.yml`.

## Tell TypeScript about the `#groups/*` alias

A project written as a [suite tree](./suite-tree.md) imports its groups and modules through one alias, so a step file says `import { Given } from "#groups/orders"` and not `../../../node`. Two small settings make it work:

```json title="package.json"
{
  "type": "module",
  "imports": {
    "#groups/*": "./src/groups/*/node.ts"
  }
}
```

```json title="tsconfig.json"
{
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "Bundler"
  }
}
```

The alias is an `imports` entry, which Node, Vitest, Jest and Playwright all resolve, and TypeScript follows it with `Bundler`, `node16` or `nodenext` resolution. A flat project that has no groups does not need it.

## Configure your runner

Pick the tab that matches your stack. The project is the same on every runner: the root in `src/suite.ts`, a `node.ts` for each group and module, and step files next to them. Only the host's own config differs. [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe) runs one project on all of them, so you can copy a file from it verbatim and adapt the paths.

Runner integrations are installed separately (they are not bundled into `@autometa/autometa`). For example, there is no `@autometa/playwright-runner` package. Playwright support comes from `@autometa/playwright-loader`.

The `autometa.config.ts` below tells the runner where the features and the step files are. Only `runner` changes from tab to tab. For a project with groups, add `modules.groups` as [From scratch](./from-scratch.md#1-pick-a-project-shape-flat-vs-groups) shows.

<Tabs groupId="runner" defaultValue="jest" values={[{label: 'Jest', value: 'jest'},{label: 'Vitest', value: 'vitest'},{label: 'Playwright', value: 'playwright'}]}>

<TabItem value="jest">

### 1. Install runner dependencies

```bash
pnpm add -D jest @types/jest @autometa/jest-transformer
```

The transformer brings the Jest executor and the runner its generated module needs. You list only the transformer and Jest, beside `@autometa/autometa` ([What to list](#what-to-list)).

### 2. Create `autometa.config.ts`

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "jest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: { stepScoping: "scoped" },
  },
});
```

### 3. Wire the Jest transformer

```js title="jest.config.cjs"
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.feature"],
  moduleFileExtensions: ["ts", "js", "json", "feature"],
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.ts$": "<rootDir>/ts-transform.cjs",
  },
};
```

Jest runs your TypeScript through the compiler's own transpiler. The transform is six lines and needs no extra package (`ts-jest` works as well, if you prefer it):

```js title="ts-transform.cjs"
const ts = require("typescript");

module.exports = {
  process(source, path) {
    const out = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    });
    return { code: out.outputText };
  },
};
```

### 4. Run the features

Add `"features": "jest --config jest.config.cjs"` to your `package.json` scripts and execute `pnpm features`.

</TabItem>

<TabItem value="vitest">

### 1. Install runner dependencies

```bash
pnpm add -D vitest @autometa/vitest-plugins
```

The plugin brings the Vitest executor and the runner its generated module needs. You list only the plugin and Vitest, beside `@autometa/autometa` ([What to list](#what-to-list)).

### 2. Create `autometa.config.ts`

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: { stepScoping: "scoped" },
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
    include: ["src/**/*.feature"],
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});
```

### 4. Run the features

Execute `pnpm vitest --run` or add `"features": "vitest run"` to your scripts.

</TabItem>

<TabItem value="playwright">

### 1. Install runner dependencies

```bash
pnpm add -D @playwright/test @autometa/playwright-loader
```

The loader brings the Playwright executor and the runner its generated module needs. You list only the loader and Playwright, beside `@autometa/autometa` ([What to list](#what-to-list)). Playwright refuses a second copy of `@playwright/test`, so the generated module imports yours, from your project.

### 2. Create `autometa.config.ts`

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "playwright",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: { stepScoping: "scoped" },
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
  testMatch: "features.spec.ts",
  reporter: "list",
  workers: 1,
  timeout: 30_000,
});
```

Playwright does not discover `.feature` files by itself. Add a lightweight spec, `src/features.spec.ts`, that imports each `.feature` you want to run. The loader transforms those imports into `test.describe` blocks, so you only maintain one Playwright entry point:

```ts title="src/features.spec.ts"
import "./features/ordering.feature";
import "./groups/counter/receipts/receipts.feature";
```

Wire the loader by passing `--import @autometa/playwright-loader/register` to Node (or set `NODE_OPTIONS="--import @autometa/playwright-loader/register"`) when launching Playwright, so the `.feature` imports compile correctly.

### 4. Run the features

```bash
pnpm autometa run
```

The CLI starts `playwright test` with your `playwright.config.ts` and the loader registered, and passes it no feature files: Playwright runs your spec file, and the spec file imports the features. Name features to run only some of them (`pnpm autometa run src/features/ordering.feature`), or use `--tags`, `-g` and `-m`; the loader leaves the others out. Pass Playwright's own flags after `--handover --` (`pnpm autometa run --handover -- --project=api`). See [Playwright](../reference/technical/cli.md#playwright) for how each option reaches it.

To run Playwright yourself, register the loader:

```bash
node --import @autometa/playwright-loader/register ./node_modules/@playwright/test/cli.js test
```

The CLI searches upward from the folder you run it in for `autometa.config.{ts,mts,cts,js,mjs,cjs}` or `autometa.<name>.config.*`, so it also works from a subfolder. The folder that holds the config is the project root, and the config's relative paths resolve against it.
Pass `-c/--config` (or set `AUTOMETA_CONFIG`) to select a specific file when you maintain multiple configs; the Playwright process the CLI starts uses the same file. See [Config discovery and the project root](../reference/technical/cli.md#config-discovery-and-the-project-root).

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

Regardless of the runner you pick, the `autometa` command (it comes with `@autometa/autometa`) keeps the entry point identical. It reads `autometa.config.ts`, imports the root and the node files you listed under `roots.steps`, and decides whether to hand execution off to Jest/Vitest or stay in the standalone runtime.

```bash
pnpm autometa verify          # check the project without running a scenario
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

If you upgrade from a version that resolved those paths against the folder you ran from, the CLI prints an `AM1006` warning when a path exists in both places. See [AM1006](../reference/technical/cli.md#am1006-paths-that-now-resolve-elsewhere).

To choose scenarios by tag or to check that every step is defined before running anything, see [Tag filtering](../reference/technical/cli.md#tag-filtering) and [Dry run](../reference/technical/cli.md#dry-run) in the CLI reference, or run [`autometa verify`](../how-to/checking/verify-your-project.md).

## Optional building blocks

### Test data with `Builder`

Test data is written once, as a whole valid value, and a scenario states only what differs. `Builder.of<T>(defaults)` takes that value, checked against `T`, and returns a class. A function in the defaults makes a fresh value for each builder (an id, a timestamp):

```ts
import { Builder } from "@autometa/autometa";

interface Order {
  id: number;
  customer: string;
  drink: string;
  size: "small" | "large";
  extras: string[];
}

let lastOrderId = 0;

export class OrderBuilder extends Builder.of<Order>({
  id: () => ++lastOrderId,
  customer: "Ada",
  drink: "flat white",
  size: "small",
  extras: [],
}) {
  large() {
    return this.with({ size: "large" });
  }
  withExtra(extra: string) {
    return this.edit((order) => {
      order.extras.push(extra);
    });
  }
}

new OrderBuilder().build();                                    // the default order
new OrderBuilder().large().withExtra("oat milk").build();      // a scenario states what differs
```

`with` replaces fields, `edit` changes a copy in plain JavaScript, a variant such as `large()` is a method, and `build()` returns plain data. Each call returns a new builder, so a builder you keep in a constant is never changed by a scenario.

A data table feeds `with`. A typed row is a `Partial<Order>` when its columns are the fields of `Order`, so one row becomes one order:

```gherkin
Given these orders exist:
  | customer | drink      | size  |
  | Ada      | flat white | small |
  | Grace    | cortado    | large |
```

```ts
Given(
  "these orders exist:",
  { table: tableOf({ customer: "string", drink: "string", size: "orderSize" }) },
  ({ table, state }) => {
    state.orders = table.hashes().map((row) => new OrderBuilder().with(row).build());
  }
);
```

`orderSize` is a parameter type your suite defines (`"small" | "large"`), so the column is checked against the contract. [Builder](../reference/api/dto-builder.md) has the rest: the seed, generic shapes, library types and what a builder holds.

### Your own matchers on `ensure(...)`

The `ensure` a step receives knows `toBe`, `toEqual` and the matchers you declare on a node. A matcher is a function that says whether a value passes, and a node lists it under `assertions`:

```ts title="src/suite.ts"
import { defineMatcher, defineSuite } from "@autometa/autometa";

const MENU = ["espresso", "latte", "cortado"] as const;

const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: (MENU as readonly string[]).includes(actual) }),
});

export const root = defineSuite({ assertions: { matchers: { toBeOnTheMenu } } });
export const { Then } = root;

Then("{word} is on the menu", (name: string, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});
```

Matchers are visible on the node that declares them and every node below it. [Assertion plugins](../how-to/assertions/assertion-plugins.md) covers `is`, soft assertions and facets.

## Release candidates, peer dependencies and module formats

### Installing the release candidate (`rc` dist-tag)

v1 is currently published as release candidates (`1.0.0-rc.N`, and `2.0.0-rc.N` for `@autometa/http`). Every
release candidate is published under the `rc` dist-tag, and publishing a release candidate never moves `latest`.
Install with `@rc` to get the newest release candidate of each package:

```bash
pnpm add -D @autometa/autometa@rc

# runner integration, for example Vitest
pnpm add -D @autometa/vitest-plugins@rc
```

```bash
npm install -D @autometa/autometa@rc @autometa/vitest-plugins@rc
yarn add -D @autometa/autometa@rc @autometa/vitest-plugins@rc
```

Because packages are versioned independently, use the tag rather than one version number for every package. To see
what a tag currently points at:

```bash
npm view @autometa/autometa dist-tags
# { rc: '1.0.0-rc.5', latest: '1.0.0-rc.5' }
```

`latest` is not updated by release candidates, so a plain `pnpm add @autometa/autometa` can install an older release
candidate than `@rc`. Upgrade with the tag too: `pnpm up "@autometa/*@rc"`.

### Vitest peer dependencies

`@autometa/vitest-plugins` and `@autometa/vitest-executor` use the Vitest (and, for the plugin, Vite) installed in
your project, through peer dependencies. From the release candidates published after `@autometa/vitest-plugins@1.0.0-rc.5`
and `@autometa/vitest-executor@1.0.0-rc.4` the ranges are:

| Package | Peer dependency | Supported range |
| --- | --- | --- |
| `@autometa/vitest-plugins` | `vitest` | `^1.0.0 \|\| ^2.0.0 \|\| ^3.0.0` |
| `@autometa/vitest-plugins` | `vite` | `^5.0.0 \|\| ^6.0.0` |
| `@autometa/vitest-executor` | `vitest` | `^1.0.0 \|\| ^2.0.0 \|\| ^3.0.0` |

`@autometa/vitest-plugins@1.0.0-rc.5` and earlier declare `vitest ^1.0.0` and `vite ^5.0.0` only, and
`@autometa/vitest-executor@1.0.0-rc.4` and earlier declare no `vitest` peer, so with those versions a newer Vitest
installs with a peer warning.

Vitest 1.4, 2.1 and 3.2, with Vite 5 and 6, have been verified. Vite 7 is not supported yet. Vitest installs a
compatible Vite itself, so you normally only add `vitest`:

```bash
pnpm add -D vitest@^3 @autometa/vitest-plugins@rc
```

npm (7+) and pnpm (8+, with the default `auto-install-peers`) install missing peers for you. An unmet `vitest` or
`vite` peer warning means your Vitest or Vite major is outside the ranges above. Releases up to
`@autometa/vitest-plugins@1.0.0-rc.6` and `@autometa/jest-transformer@1.0.0-rc.8` also declared `@autometa/runner` and the
host's executor as peers, and the project had to list them; from the next release they are dependencies of the package
and nothing is listed for them.

### ES modules and CommonJS

Autometa packages are ES modules (`"type": "module"`) that also ship a CommonJS build, selected through the
`exports` conditions:

```ts
// ESM: TypeScript with "module": "ESNext"/"NodeNext", .mjs files, or "type": "module" projects
import { defineSuite } from "@autometa/autometa";
import { defineConfig } from "@autometa/autometa/config";
```

```js
// CommonJS: .cjs files such as jest.config.cjs, or projects without "type": "module"
const { defineSuite } = require("@autometa/autometa");
```

Things to know:

- The entry points load in plain Node, without a bundler or a Vitest `deps.inline` / `server.deps.inline`
  workaround. Every subpath (`@autometa/autometa/config`, `@autometa/autometa/http`, ...) of every package is loaded with
  both `import()` and `require()` in CI before release.
- `require()` resolves to the CommonJS build, so it doesn't depend on Node's own `require()` of ES modules.
- Import from the package name and its documented subpaths (`@autometa/autometa/config`), not from files inside `dist/`. `@autometa/autometa/http` is `@autometa/http` plus the runner's `httpClient`, `httpMatchers` and `capturePlugin`, the same names the root exports.
- Every subpath in a package's `exports` is public API, except one named `internal` (`@autometa/executor/internal`, `@autometa/suite-tree/internal`). An `internal` subpath carries no semver promise: it may change or disappear in any release, a patch included. Don't import it from your own code.
- Release candidates up to `@autometa/autometa@1.0.0-rc.5` and `@autometa/cli@1.0.0-rc.7` can fail in plain Node with
  errors such as
  `Named export 'isValidDate' not found` (from the date helpers `@autometa/autometa` then re-exported),
  `does not provide an export named 'ExecuteFeatureOptions'` (`@autometa/autometa`),
  `ERR_MODULE_NOT_FOUND` for `source-map-support/register` (`@autometa/cli`), or
  `module is not defined in ES module scope` when requiring `@autometa/types`. If you see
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
import { defineConfig } from "@autometa/autometa/config";
import { toPosix } from "@autometa/project/pure";
import { HTTP } from "@autometa/autometa";

// Compiled to require("@autometa/autometa/config"), typed from dist/config.d.cts.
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
import { defineConfig } from "@autometa/autometa/config";
import { HTTP } from "@autometa/autometa";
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

**Classic Node resolution** (`"moduleResolution": "node"`, also written `node10`) ignores `exports` and reads `types` and `typesVersions` from `package.json`. Both are set, so subpaths such as `@autometa/autometa/config` and `@autometa/executor/internal` resolve here too:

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
| `TS2307: Cannot find module '@autometa/autometa/config'` with `"moduleResolution": "node"` | The package version predates the `typesVersions` entries for its subpaths. Upgrade with `@rc`, or switch to `node16`, `nodenext` or `Bundler`. |
| `TS2834` or `TS2835` inside `node_modules/@autometa/*/dist/*.d.ts`, or exports typed as `any` under `node16` from an ES module | Declarations from before explicit `.js` extensions in relative imports. Upgrade with `@rc`. |
