import type { LegacyConfig } from "./legacy-cli-scoping";

/** One project for the differential run: its config, its feature files and its steps in registration order. */
export interface DifferentialFixture {
  readonly name: string;
  readonly config: LegacyConfig;
  /** Feature files, relative to the project root, with the tags written on the feature. */
  readonly features: readonly { readonly uri: string; readonly tags?: readonly string[] }[];
  /** Registered steps in registration order. `file` is relative to the project root; no file means the root. */
  readonly steps: readonly { readonly id: string; readonly file?: string; readonly expression: string }[];
  /** Feature uris whose placement is an AM2108 error, which the old code threw for. */
  readonly strictErrors?: readonly string[];
  /** Step ids, per feature uri, that the id-string tie-break would have put in a different order. */
  readonly tieBreakChanges?: readonly string[];
}

const groups = {
  "admin-api": {
    root: "src/groups/admin-api",
    modules: [
      "contract-repair",
      { name: "billing", submodules: ["invoices", { name: "refunds", submodules: ["partial"] }] },
    ],
  },
  shop: { root: "src/groups/shop", modules: ["cart", "checkout"] },
} as const;

const scopedModules = {
  stepScoping: "scoped",
  groups,
} as const;

const stepsAcrossTheTree = [
  { id: "step-1", file: "src/steps/root.steps.ts", expression: "the service is up" },
  { id: "step-2", file: "src/groups/admin-api/admin.steps.ts", expression: "an admin signs in" },
  { id: "step-3", file: "src/groups/admin-api/contract-repair/repair.steps.ts", expression: "a contract needs repair" },
  { id: "step-4", file: "src/groups/admin-api/billing/billing.steps.ts", expression: "an invoice is due" },
  { id: "step-5", file: "src/groups/admin-api/billing/invoices/invoices.steps.ts", expression: "an invoice is paid" },
  { id: "step-6", file: "src/groups/admin-api/billing/refunds/partial/partial.steps.ts", expression: "half is refunded" },
  { id: "step-7", file: "src/groups/shop/shop.steps.ts", expression: "a shopper arrives" },
  { id: "step-8", file: "src/groups/shop/cart/cart.steps.ts", expression: "the cart has an item" },
  { id: "step-9", file: "src/groups/shop/checkout/checkout.steps.ts", expression: "the shopper pays" },
  { id: "step-10", expression: "a step with no source" },
  { id: "step-11", file: "node:internal/steps", expression: "a built-in step" },
  { id: "step-12", file: "src/support/helpers.ts", expression: "a helper outside every group" },
] as const;

const featuresAcrossTheTree = [
  { uri: "features/smoke.feature" },
  { uri: "src/groups/admin-api/login.feature" },
  { uri: "src/groups/admin-api/contract-repair/repair.feature" },
  { uri: "src/groups/admin-api/contract-repair/deeper/folder/repair-more.feature" },
  { uri: "src/groups/admin-api/billing/billing.feature" },
  { uri: "src/groups/admin-api/billing/invoices/invoices.feature" },
  { uri: "src/groups/admin-api/billing/refunds/partial/partial.feature" },
  { uri: "src/groups/admin-api/undeclared-module/other.feature" },
  { uri: "src/groups/shop/landing.feature" },
  { uri: "src/groups/shop/cart/cart.feature" },
  { uri: "src/groups/shop/checkout/checkout.feature" },
  { uri: "src/groups/shop-extra/sibling.feature" },
] as const;

export const fixtures: readonly DifferentialFixture[] = [
  {
    name: "scoped: groups, modules, submodules, steps at every level",
    config: { roots: { features: ["src/**/*.feature", "features"] }, modules: scopedModules },
    features: featuresAcrossTheTree,
    steps: stepsAcrossTheTree,
  },
  {
    name: "global: every step visible to every feature",
    config: { roots: { features: ["src/**/*.feature", "features"] }, modules: { ...scopedModules, stepScoping: "global" } },
    features: featuresAcrossTheTree,
    steps: stepsAcrossTheTree,
  },
  {
    name: "scoped with no groups declared falls back to every step",
    config: { roots: { features: ["features"] }, modules: { stepScoping: "scoped" } },
    features: [{ uri: "features/a.feature" }, { uri: "src/groups/admin-api/b.feature" }],
    steps: stepsAcrossTheTree,
  },
  {
    name: "no modules config at all",
    config: { roots: { features: ["features"] } },
    features: [{ uri: "features/a.feature" }],
    steps: stepsAcrossTheTree,
  },
  {
    name: "@scope tags in every spelling, in tag mode",
    config: {
      roots: { features: ["features"] },
      modules: { ...scopedModules, hoistedFeatures: { scope: "tag" } },
    },
    features: [
      { uri: "features/plain.feature" },
      { uri: "features/group-paren.feature", tags: ["@scope(admin-api)"] },
      { uri: "features/module-paren.feature", tags: ["@scope(admin-api:contract-repair)"] },
      { uri: "features/group-colon.feature", tags: ["@scope:shop"] },
      { uri: "features/module-eq.feature", tags: ["@scope=admin-api/billing/invoices"] },
      { uri: "features/module-slash.feature", tags: ["@scope(admin-api/billing/refunds/partial)"] },
      { uri: "features/undeclared-module.feature", tags: ["@scope(shop:wishlist)"] },
      { uri: "features/undeclared-submodule.feature", tags: ["@scope(admin-api:billing:chargebacks)"] },
      { uri: "features/undeclared-group.feature", tags: ["@scope(ghost)"] },
      { uri: "features/two-tags.feature", tags: ["@smoke", "@scope(shop:cart)", "@scope(admin-api)"] },
      { uri: "features/malformed.feature", tags: ["@scope()", "@scoped", "@scope(:)"] },
      { uri: "src/groups/admin-api/contract-repair/keeps-module.feature", tags: ["@scope(admin-api)"] },
      { uri: "src/groups/admin-api/keeps-group.feature", tags: ["@scope(admin-api)"] },
      { uri: "src/groups/admin-api/moves-group.feature", tags: ["@scope(shop)"] },
      { uri: "src/groups/admin-api/contract-repair/moves-module.feature", tags: ["@scope(shop:cart)"] },
    ],
    steps: stepsAcrossTheTree,
  },
  {
    name: "hoisted features by directory, strict",
    config: {
      roots: { features: ["features/**/*.feature"] },
      modules: { ...scopedModules, hoistedFeatures: { scope: "directory", strict: true } },
    },
    features: [
      { uri: "features/top.feature" },
      { uri: "features/admin-api/group.feature" },
      { uri: "features/admin-api/contract-repair/module.feature" },
      { uri: "features/admin-api/billing/invoices/deep.feature" },
      { uri: "features/admin-api/billing/invoices/nested/deeper.feature" },
      { uri: "features/shop/cart/cart.feature" },
      { uri: "features/admin-api/undeclared/module.feature" },
      { uri: "features/ghost/group.feature" },
      { uri: "features/admin-api/tagged.feature", tags: ["@scope(shop)"] },
      { uri: "elsewhere/admin-api/not-under-a-features-root.feature" },
    ],
    steps: stepsAcrossTheTree,
    strictErrors: [
      "features/admin-api/undeclared/module.feature",
      "features/ghost/group.feature",
    ],
  },
  {
    name: "hoisted features by directory, not strict",
    config: {
      roots: { features: ["features", "other-features/**"] },
      modules: { ...scopedModules, hoistedFeatures: { scope: "directory", strict: false } },
    },
    features: [
      { uri: "features/admin-api/undeclared/module.feature" },
      { uri: "features/ghost/group.feature" },
      { uri: "features/shop/checkout/ok.feature" },
      { uri: "other-features/admin-api/contract-repair/x.feature" },
      { uri: "features/admin-api/contract-repair/y.feature" },
    ],
    steps: stepsAcrossTheTree,
  },
  {
    name: "directory mode with a dot-slash feature root and a file root",
    config: {
      roots: { features: ["./features/", "single/one.feature"] },
      modules: { ...scopedModules, hoistedFeatures: { scope: "directory", strict: false } },
    },
    features: [
      { uri: "features/shop/cart/a.feature" },
      { uri: "single/one.feature" },
    ],
    steps: stepsAcrossTheTree,
  },
  {
    name: "the same step text defined in two groups",
    config: { roots: { features: ["src"] }, modules: scopedModules },
    features: [
      { uri: "src/groups/admin-api/a.feature" },
      { uri: "src/groups/shop/b.feature" },
      { uri: "src/groups/shop/cart/c.feature" },
      { uri: "src/root.feature" },
    ],
    steps: [
      { id: "step-1", file: "src/groups/admin-api/steps.ts", expression: "the user signs in" },
      { id: "step-2", file: "src/groups/shop/steps.ts", expression: "the user signs in" },
      { id: "step-3", file: "src/groups/shop/cart/steps.ts", expression: "the user signs in" },
      { id: "step-4", file: "src/steps.ts", expression: "the user signs in" },
    ],
  },
  {
    name: "equal-rank ties: step-9 registered before step-10",
    config: { roots: { features: ["src"] }, modules: scopedModules },
    features: [{ uri: "src/groups/shop/cart/c.feature" }, { uri: "src/groups/shop/d.feature" }],
    steps: [
      { id: "step-8", file: "src/groups/shop/cart/a.steps.ts", expression: "the cart is empty" },
      { id: "step-9", file: "src/groups/shop/cart/b.steps.ts", expression: "the cart is empty" },
      { id: "step-10", file: "src/groups/shop/cart/c.steps.ts", expression: "the cart is empty" },
      { id: "step-11", file: "src/groups/shop/cart/d.steps.ts", expression: "the cart is empty" },
      { id: "step-12", file: "src/groups/shop/e.steps.ts", expression: "the cart is empty" },
      { id: "step-100", file: "src/groups/shop/f.steps.ts", expression: "the cart is empty" },
      { id: "step-99", file: "src/groups/shop/g.steps.ts", expression: "the cart is empty" },
    ],
    tieBreakChanges: ["src/groups/shop/cart/c.feature", "src/groups/shop/d.feature"],
  },
  {
    name: "equal-rank ties already in id-string order change nothing",
    config: { roots: { features: ["src"] }, modules: scopedModules },
    features: [{ uri: "src/groups/shop/cart/c.feature" }],
    steps: [
      { id: "step-1", file: "src/groups/shop/cart/a.steps.ts", expression: "the cart is empty" },
      { id: "step-2", file: "src/groups/shop/cart/b.steps.ts", expression: "the cart is empty" },
      { id: "step-3", file: "src/groups/shop/c.steps.ts", expression: "the cart is empty" },
    ],
  },
  {
    name: "group root is a nested folder with a dot-slash prefix and a module name that is also a folder name elsewhere",
    config: {
      roots: { features: ["apps"] },
      modules: {
        stepScoping: "scoped",
        groups: {
          web: { root: "./apps/web/", modules: ["checkout", { name: "account", submodules: ["checkout"] }] },
        },
      },
    },
    features: [
      { uri: "apps/web/checkout/a.feature" },
      { uri: "apps/web/account/checkout/b.feature" },
      { uri: "apps/web/account/c.feature" },
      { uri: "apps/web/d.feature" },
    ],
    steps: [
      { id: "step-1", file: "apps/web/checkout/steps.ts", expression: "top-level checkout" },
      { id: "step-2", file: "apps/web/account/steps.ts", expression: "account" },
      { id: "step-3", file: "apps/web/account/checkout/steps.ts", expression: "nested checkout" },
      { id: "step-4", file: "apps/web/steps.ts", expression: "web" },
    ],
  },
  {
    name: "a group root outside the project root",
    config: {
      roots: { features: ["features"] },
      modules: { stepScoping: "scoped", groups: { shared: { root: "../shared/groups", modules: ["auth"] } } },
    },
    features: [
      { uri: "../shared/groups/auth/login.feature" },
      { uri: "features/own.feature" },
    ],
    steps: [
      { id: "step-1", file: "../shared/groups/auth/steps.ts", expression: "shared login" },
      { id: "step-2", file: "../shared/groups/steps.ts", expression: "shared group" },
      { id: "step-3", file: "steps/own.ts", expression: "own" },
    ],
  },
  {
    name: "a group root that is an ancestor of the project root",
    config: {
      roots: { features: ["features"] },
      modules: {
        stepScoping: "scoped",
        groups: { everything: { root: "..", modules: ["project", "sibling", { name: "project", submodules: ["steps"] }] } },
      },
    },
    features: [
      { uri: "features/a.feature" },
      { uri: "steps/b.feature" },
      { uri: "../sibling/c.feature" },
      { uri: "../other.feature" },
      { uri: "../../outside.feature" },
    ],
    steps: [
      { id: "step-1", file: "steps/a.ts", expression: "inside the project" },
      { id: "step-2", file: "../sibling/s.ts", expression: "in the sibling" },
      { id: "step-3", file: "../top.ts", expression: "in the ancestor itself" },
      { id: "step-4", file: "../../beyond.ts", expression: "above the ancestor" },
      { id: "step-5", expression: "no source" },
    ],
  },
  {
    name: "a group root two levels above the project root, with a directory-mode feature root",
    config: {
      roots: { features: ["../../shared/features"] },
      modules: {
        stepScoping: "scoped",
        hoistedFeatures: { scope: "directory", strict: false },
        groups: { monorepo: { root: "../..", modules: ["work", { name: "extra", submodules: ["one"] }] } },
      },
    },
    features: [
      { uri: "src/a.feature" },
      { uri: "../../shared/features/monorepo/b.feature" },
      { uri: "../../extra/one/c.feature" },
      { uri: "../../../elsewhere/d.feature" },
    ],
    steps: [
      { id: "step-1", file: "src/a.ts", expression: "in the project" },
      { id: "step-2", file: "../../extra/one/s.ts", expression: "in extra one" },
      { id: "step-3", file: "../../extra/s.ts", expression: "in extra" },
      { id: "step-4", file: "../../top.ts", expression: "in monorepo" },
    ],
  },
  {
    name: "a group root of dot: the group is the project root itself",
    config: {
      roots: { features: ["."] },
      modules: {
        stepScoping: "scoped",
        groups: { app: { root: ".", modules: ["auth", { name: "billing", submodules: ["invoices"] }] } },
      },
    },
    features: [
      { uri: "x.feature" },
      { uri: "auth/a.feature" },
      { uri: "billing/invoices/b.feature" },
      { uri: "elsewhere/c.feature" },
      { uri: "../outside/d.feature" },
    ],
    steps: [
      { id: "step-1", file: "steps.ts", expression: "in the group" },
      { id: "step-2", file: "auth/steps.ts", expression: "in auth" },
      { id: "step-3", file: "billing/invoices/steps.ts", expression: "in invoices" },
      { id: "step-4", file: "../outside/steps.ts", expression: "outside the project" },
    ],
  },
];
