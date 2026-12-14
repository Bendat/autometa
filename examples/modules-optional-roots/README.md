# Modules without `roots`

This example proves that `autometa.config.ts` can omit `roots` when the project is a suite tree. The config names the
modules and their groups, and the tree is found through them:

- `modules.relativeRoots.features` is set, so each module's features are found in its own `.features` folder.
- `modules.relativeRoots.steps` is set, so each module loads the group's node file and its own step files.

The root is not named in the config at all. It is loaded because the group's node imports it.

## The tree

```text
src/
  suite.ts                          the root: defineSuite()
  groups/backoffice/
    node.ts                         the group, its two modules, and the group's steps
    reports/
      .features/reports.feature
      steps/reports.steps.ts        steps of the reports module
    orders/
      .features/orders.feature
      steps/orders.steps.ts         steps of the orders module
```

`src/suite.ts` declares nothing. `src/groups/backoffice/node.ts` imports it, declares the group and both modules, and
defines the group's `Given` and `Then`:

```ts
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

export const backoffice = root.group("backoffice", {
  state: { loaded: slot<boolean>() },
});

export const reports = backoffice.module("reports", {
  state: { reportsSeen: slot<boolean>() },
});

export const orders = backoffice.module("orders", {
  state: { ordersSeen: slot<boolean>() },
});

export const { Given, Then } = backoffice;

Given("the backoffice steps are loaded", ({ state }) => {
  state.loaded = true;
});
```

A module's step file imports its own node and defines its steps on it:

```ts
import { reports } from "../../node";

const { Given, Then } = reports;

Given("the reports module is discoverable", ({ state }) => {
  state.reportsSeen = true;
});
```

The config lists the group's node file and the module's step files:

```ts
modules: {
  stepScoping: "scoped",
  relativeRoots: {
    features: [".features/**/*.feature"],
    steps: ["../node.ts", "steps/**/*.steps.ts"],
  },
  groups: {
    backoffice: { root: "src/groups/backoffice", modules: ["reports", "orders"] },
  },
},
```

## Why both modules are declared in the group's node

A run with `-g backoffice -m reports` loads the group's node file and the reports module's step files, and nothing else.
If `orders` were declared in its own `orders/node.ts`, that file would not be loaded on that run, so the tree would not
contain the sibling module that `modules.groups` lists. Declaring both modules in the group's node means every run builds
the same group and modules; only the module's own step files change between runs.

## Try it

```sh
corepack pnpm install
corepack pnpm --filter @autometa/examples-modules-optional-roots test
```

Or run a single module:

```sh
corepack pnpm --filter @autometa/examples-modules-optional-roots exec \
  env AUTOMETA_CACHE_DIR=.autometa-cache \
  autometa run --standalone -g backoffice -m reports
```

`test` runs three commands: the whole group, then each module on its own. Each reports its scenarios; all pass.

## Notes

- The group's steps are in the group's node, so a scenario of either module can use them. Each module's steps are
  visible to that module's features only.
- The step files use `state` slots, which a scenario starts empty. The group's `loaded` slot and each module's
  `...Seen` slot replace the shared `world.state` record of the old environment.
