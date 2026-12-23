import type { ConformanceProject } from "./types";

/**
 * The kit's fixture projects. Each isolates one behaviour and carries what every host must report.
 * The files are plain text so a project can be materialised anywhere below a `node_modules` that
 * holds the packages the step files import.
 */

const TRACE = `import { appendFileSync } from "node:fs";

/** Records which definition ran. The conformance harness sets AUTOMETA_KIT_TRACE. */
export const trace = (label: string): void => {
  const file = process.env.AUTOMETA_KIT_TRACE;
  if (file) {
    appendFileSync(file, label + "\\n");
  }
};
`;

/** The root of a project written as a suite tree: one `defineSuite` call, imported by every node and step file. */
const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;
`;

const config = (body: string): string =>
  `import { defineConfig } from "@autometa/config";\n\nexport default defineConfig(${body});\n`;

const feature = (header: string, scenarios: readonly (readonly [title: string, steps: readonly string[]])[]): string =>
  `${header}\n\n${scenarios
    .map(([title, steps]) => `  Scenario: ${title}\n${steps.map((step) => `    ${step}`).join("\n")}\n`)
    .join("\n")}`;

/** The steps and nodes every "groups" project shares: a root, two groups and a module in each, every step on the node its file declares. */
const groupFiles = {
  "support/trace.ts": TRACE,
  "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given } = root;

Given("the service is up", () => trace("root:service-up"));
Given("a user is signed in", () => trace("root:signed-in"));
`,
  "groups/api/node.ts": `import { root } from "../../suite";

export const api = root.group("api", {});
export const { Given } = api;
`,
  "groups/api/api.steps.ts": `import { trace } from "../../support/trace";
import { Given } from "./node";

Given("an api admin signs in", () => trace("api:admin"));
Given("a user is signed in", () => trace("api:signed-in"));
`,
  "groups/api/billing/node.ts": `import { api } from "../node";

export const billing = api.module("billing", {});
export const { Given } = billing;
`,
  "groups/api/billing/billing.steps.ts": `import { trace } from "../../../support/trace";
import { Given } from "./node";

Given("an invoice is due", () => trace("api/billing:invoice-due"));
`,
  "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const { Given } = shop;
`,
  "groups/shop/shop.steps.ts": `import { trace } from "../../support/trace";
import { Given } from "./node";

Given("a shopper arrives", () => trace("shop:shopper"));
Given("a user is signed in", () => trace("shop:signed-in"));
`,
  "groups/shop/cart/node.ts": `import { shop } from "../node";

export const cart = shop.module("cart", {});
export const { Given } = cart;
`,
  "groups/shop/cart/cart.steps.ts": `import { trace } from "../../../support/trace";
import { Given } from "./node";

Given("the cart has an item", () => trace("shop/cart:item"));
`,
} as const;

const groupsConfig = (scoping: "scoped" | "global", hoisted: "tag" | "directory", features: readonly string[]): string =>
  config(`{
  default: {
    runner: "vitest",
    roots: {
      features: ${JSON.stringify(features)},
      steps: ["suite.ts", "groups/**/node.ts", "groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "${scoping}",
      hoistedFeatures: { scope: "${hoisted}", strict: true },
      groups: {
        api: { root: "groups/api", modules: ["billing"] },
        shop: { root: "groups/shop", modules: ["cart"] },
      },
    },
  },
}`);

/** Features placed by their folder: one at the root, two in a group, one in a module of each group. */
const placedFeatures = {
  "features/smoke.feature": feature("Feature: Smoke", [
    ["root steps run at the root", ["Given the service is up", "And a user is signed in"]],
  ]),
  "features/leak.feature": feature("Feature: Leak", [
    ["a root feature cannot use a group's step", ["Given an api admin signs in"]],
  ]),
  "groups/api/login.feature": feature("Feature: Api login", [
    [
      "a group's own step wins over the root's",
      ["Given the service is up", "And an api admin signs in", "And a user is signed in"],
    ],
  ]),
  "groups/api/billing/invoice.feature": feature("Feature: Invoices", [
    [
      "a module sees its group and the root",
      ["Given an invoice is due", "And an api admin signs in", "And the service is up"],
    ],
  ]),
  "groups/shop/browse.feature": feature("Feature: Browse", [
    ["the other group's own step is used", ["Given a shopper arrives", "And a user is signed in"]],
  ]),
  "groups/shop/cart/cart.feature": feature("Feature: Cart", [
    ["a module of the other group", ["Given the cart has an item", "And a shopper arrives"]],
  ]),
  "groups/shop/crossover.feature": feature("Feature: Crossover", [
    ["a group cannot use a sibling group's step", ["Given an api admin signs in"]],
  ]),
} as const;

const hoistedTag = feature("@scope(api:billing)\nFeature: Hoisted by tag", [
  ["a tag moves a root feature into a module", ["Given the service is up", "And an invoice is due"]],
]);

const groupScenarios = [
  { file: "features/hoisted.feature", title: "a tag moves a root feature into a module", status: "passed" },
  { file: "features/leak.feature", title: "a root feature cannot use a group's step", status: "failed" },
  { file: "features/smoke.feature", title: "root steps run at the root", status: "passed" },
  { file: "groups/api/billing/invoice.feature", title: "a module sees its group and the root", status: "passed" },
  { file: "groups/api/login.feature", title: "a group's own step wins over the root's", status: "passed" },
  { file: "groups/shop/browse.feature", title: "the other group's own step is used", status: "passed" },
  { file: "groups/shop/cart/cart.feature", title: "a module of the other group", status: "passed" },
  { file: "groups/shop/crossover.feature", title: "a group cannot use a sibling group's step", status: "failed" },
] as const;

const groupTrace = [
  // features/hoisted.feature
  "root:service-up",
  "api/billing:invoice-due",
  // features/smoke.feature
  "root:service-up",
  "root:signed-in",
  // groups/api/billing/invoice.feature
  "api/billing:invoice-due",
  "api:admin",
  "root:service-up",
  // groups/api/login.feature
  "root:service-up",
  "api:admin",
  "api:signed-in",
  // groups/shop/browse.feature
  "shop:shopper",
  "shop:signed-in",
  // groups/shop/cart/cart.feature
  "shop/cart:item",
  "shop:shopper",
] as const;

/**
 * Under global scoping every step is visible to every feature, and the tree runs it: the root feature that uses an
 * api step and the shop feature that does too both pass, where under scoped scoping each fails with AM2103.
 */
const globalScenarios = groupScenarios.map((scenario) => ({ ...scenario, status: "passed" as const }));

const globalTrace = [
  ...groupTrace,
  // features/leak.feature and groups/shop/crossover.feature, each running the api group's step
  "api:admin",
  "api:admin",
] as const;

const groupPlacement = {
  "features/hoisted.feature": { node: "api/billing", origin: "scope-tag" },
  "features/leak.feature": { node: "root", origin: "root" },
  "features/smoke.feature": { node: "root", origin: "root" },
  "groups/api/billing/invoice.feature": { node: "api/billing", origin: "path" },
  "groups/api/login.feature": { node: "api", origin: "path" },
  "groups/shop/browse.feature": { node: "shop", origin: "path" },
  "groups/shop/cart/cart.feature": { node: "shop/cart", origin: "path" },
  "groups/shop/crossover.feature": { node: "shop", origin: "path" },
} as const;

const scopedGroups: ConformanceProject = {
  name: "scope/scoped-groups",
  group: "scope",
  platformDelta:
    "group and module come from nested directories, and step files are found under groups/**, so path separators and globbing decide what each node sees",
  summary:
    "stepScoping scoped: a module sees its group's and the root's steps, a group never sees a sibling's, and the same sentence defined in the root and two groups runs the feature's own. Written as a suite tree: a root, two groups and a module in each, every step on the node its file declares.",
  files: {
    ...groupFiles,
    "autometa.config.ts": groupsConfig("scoped", "tag", ["features", "groups"]),
    ...placedFeatures,
    "features/hoisted.feature": hoistedTag,
  },
  expect: {
    model: {
      features: groupPlacement,
      visible: {
        root: ["the service is up", "a user is signed in"],
        api: ["an api admin signs in", "a user is signed in", "the service is up", "a user is signed in"],
        "api/billing": [
          "an invoice is due",
          "an api admin signs in",
          "a user is signed in",
          "the service is up",
          "a user is signed in",
        ],
        shop: ["a shopper arrives", "a user is signed in", "the service is up", "a user is signed in"],
        "shop/cart": [
          "the cart has an item",
          "a shopper arrives",
          "a user is signed in",
          "the service is up",
          "a user is signed in",
        ],
      },
      // The two failing scenarios are the two out-of-scope steps: a root feature and a group each
      // use a step that another node defines. The plan finds them before anything runs.
      plan: {
        unresolved: {
          "features/leak.feature": ["out-of-scope: Given an api admin signs in"],
          "groups/shop/crossover.feature": ["out-of-scope: Given an api admin signs in"],
        },
        diagnostics: ["AM2103", "AM2103"],
      },
    },
    scenarios: groupScenarios,
    trace: groupTrace,
  },
};

const globalGroups: ConformanceProject = {
  name: "scope/global-groups",
  group: "scope",
  summary:
    "stepScoping global: every step is visible to every feature and runs for it, the feature's own node's first, so a root feature can use a group's step.",
  files: {
    ...groupFiles,
    "autometa.config.ts": groupsConfig("global", "tag", ["features", "groups"]),
    ...placedFeatures,
    "features/hoisted.feature": hoistedTag,
  },
  expect: {
    model: {
      features: groupPlacement,
      visible: {
        // The root's own steps first, then every other node's in the order the step files register them.
        root: [
          "the service is up",
          "a user is signed in",
          "an api admin signs in",
          "a user is signed in",
          "an invoice is due",
          "the cart has an item",
          "a shopper arrives",
          "a user is signed in",
        ],
      },
    },
    scenarios: globalScenarios,
    trace: globalTrace,
  },
};

const hoistedDirectory: ConformanceProject = {
  name: "scope/hoisted-directory",
  group: "scope",
  platformDelta:
    "the first folder under a features root names the group and the next ones the module, so path splitting decides where a feature is placed",
  summary:
    "hoistedFeatures.scope directory: the first folder under a features root names the group and the next ones the module; a folder naming an undeclared group is an error while strict is on.",
  files: {
    ...groupFiles,
    "autometa.config.ts": groupsConfig("scoped", "directory", ["features"]),
    "features/dir-root.feature": feature("Feature: Directory root", [["a root feature", ["Given the service is up"]]]),
    "features/api/dir-api.feature": feature("Feature: Directory group", [
      ["a group by folder", ["Given an api admin signs in", "And a user is signed in"]],
    ]),
    "features/api/billing/dir-billing.feature": feature("Feature: Directory module", [
      ["a module by folder", ["Given an invoice is due", "And the service is up"]],
    ]),
    "features/ghost/ghost.feature": feature("Feature: Ghost", [["an undeclared group", ["Given the service is up"]]]),
  },
  expect: {
    model: {
      features: {
        "features/api/billing/dir-billing.feature": { node: "api/billing", origin: "hoisted-directory" },
        "features/api/dir-api.feature": { node: "api", origin: "hoisted-directory" },
        "features/dir-root.feature": { node: "root", origin: "root" },
        // An undeclared group is an error (AM2108) and the feature stays on the root.
        "features/ghost/ghost.feature": { node: "root", origin: "root" },
      },
      diagnostics: ["AM2108"],
      // No scenario here uses the shop group's steps, or the second "a user is signed in".
      plan: {
        unused: ["a shopper arrives", "a user is signed in", "a user is signed in", "the cart has an item"],
      },
    },
    scenarios: [
      { file: "features/api/billing/dir-billing.feature", title: "a module by folder", status: "passed" },
      { file: "features/api/dir-api.feature", title: "a group by folder", status: "passed" },
      { file: "features/dir-root.feature", title: "a root feature", status: "passed" },
      // The feature file fails while it is collected, so the host reports the file, not a scenario.
      { file: "features/ghost/ghost.feature", title: "features/ghost/ghost.feature", status: "failed" },
    ],
    trace: ["root:service-up", "api:admin", "api:signed-in", "api/billing:invoice-due", "root:service-up"],
  },
};

const singleEnvironment: ConformanceProject = {
  name: "scope/single-environment",
  group: "scope",
  summary:
    "A group the config declares and the suite tree gives no node is an empty node (D-100 item 7): a feature placed on it runs on the nearest declared node, here the root, with that node's steps, and the plan warns with AM2532. It replaces the builder's AM2112, where the feature failed.",
  files: {
    "support/trace.ts": TRACE,
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given } = root;

Given("the service is up", () => trace("root:service-up"));
`,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: { api: { root: "groups/api", modules: ["billing"] } },
    },
  },
}`),
    "features/smoke.feature": feature("Feature: Smoke", [["the root's node serves the root", ["Given the service is up"]]]),
    "groups/api/login.feature": feature("Feature: Api login", [
      ["a group without a node runs on the root's", ["Given the service is up"]],
    ]),
  },
  expect: {
    model: {
      features: {
        "features/smoke.feature": { node: "root", origin: "root" },
        "groups/api/login.feature": { node: "api", origin: "path" },
      },
      definitionsDiagnostics: ["AM2532"],
    },
    scenarios: [
      { file: "features/smoke.feature", title: "the root's node serves the root", status: "passed" },
      { file: "groups/api/login.feature", title: "a group without a node runs on the root's", status: "passed" },
    ],
    trace: ["root:service-up", "root:service-up"],
  },
};

const HOOK_NAMES = ["BeforeFeature", "Before", "BeforeStep", "AfterStep", "After", "AfterFeature"] as const;

/** One file's hooks, each tracing `<hook>:<node>`; `node` is the node they register on. */
const hookFile = (nodeImport: string, nodeName: string, label: string, traceImport: string): string => `${nodeImport}
${traceImport}

const { ${HOOK_NAMES.join(", ")} } = ${nodeName};

${HOOK_NAMES.map((name) => `${name}(() => trace("${name}:${label}"));`).join("\n")}
`;

const hookOrder: ConformanceProject = {
  name: "hooks/order",
  group: "hooks",
  summary:
    "Setup hooks run root, group, module and teardown hooks unwind them: module, group, root (D-53 item 5, D-63). The module's hook file loads first and the root's last, so registration order alone would give the opposite; it holds for the feature, scenario and step hooks, before and after.",
  files: {
    "support/trace.ts": TRACE,
    "suite.ts": SUITE,
    "steps/root-hooks.ts": hookFile(`import { root } from "../suite";`, "root", "root", `import { trace } from "../support/trace";`),
    "groups/api/node.ts": `import { root } from "../../suite";

export const api = root.group("api", {});
`,
    "groups/api/hooks.ts": hookFile(`import { api } from "./node";`, "api", "group", `import { trace } from "../../support/trace";`),
    "groups/api/billing/node.ts": `import { api } from "../node";

export const billing = api.module("billing", {});
`,
    "groups/api/billing/billing.steps.ts": `import { billing } from "./node";
import { trace } from "../../../support/trace";

const { Given, ${HOOK_NAMES.join(", ")} } = billing;

${HOOK_NAMES.map((name) => `${name}(() => trace("${name}:module"));`).join("\n")}
Given("an invoice is due", () => trace("step:invoice-due"));
`,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: {
      features: ["groups"],
      // The module's file is listed first and the root's last: registration order alone would run
      // the module's hooks before the group's and the root's.
      steps: [
        "groups/api/billing/billing.steps.ts",
        "groups/api/billing/node.ts",
        "groups/api/hooks.ts",
        "groups/api/node.ts",
        "steps/root-hooks.ts",
        "suite.ts",
      ],
    },
    modules: {
      stepScoping: "scoped",
      groups: { api: { root: "groups/api", modules: ["billing"] } },
    },
  },
}`),
    "groups/api/billing/invoice.feature": feature("Feature: Invoices", [["hooks run root, group, module and unwind", ["Given an invoice is due"]]]),
  },
  expect: {
    model: { features: { "groups/api/billing/invoice.feature": { node: "api/billing", origin: "path" } } },
    scenarios: [{ file: "groups/api/billing/invoice.feature", title: "hooks run root, group, module and unwind", status: "passed" }],
    ordered: true,
    trace: [
      "BeforeFeature:root",
      "BeforeFeature:group",
      "BeforeFeature:module",
      "Before:root",
      "Before:group",
      "Before:module",
      "BeforeStep:root",
      "BeforeStep:group",
      "BeforeStep:module",
      "step:invoice-due",
      "AfterStep:module",
      "AfterStep:group",
      "AfterStep:root",
      "After:module",
      "After:group",
      "After:root",
      "AfterFeature:module",
      "AfterFeature:group",
      "AfterFeature:root",
    ],
  },
};

const globalScopingHooks: ConformanceProject = {
  name: "hooks/global-scoping",
  group: "hooks",
  summary:
    "Hooks follow the steps' rule (D-46 item 7): under stepScoping global every hook applies to every feature, so a root feature that uses a group's step also gets the group's Before and After hooks, nested inside the root's. Under scoped (hooks/order and scope/scoped-groups) a group's hooks stay with its own features.",
  files: {
    "support/trace.ts": TRACE,
    "suite.ts": SUITE,
    "steps/root-hooks.ts": `import { root } from "../suite";
import { trace } from "../support/trace";

const { Before, After } = root;

Before(() => trace("Before:root"));
After(() => trace("After:root"));
`,
    "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
`,
    "groups/shop/shop.steps.ts": `import { shop } from "./node";
import { trace } from "../../support/trace";

const { Given, Before, After } = shop;

Before(() => trace("Before:shop"));
After(() => trace("After:shop"));
Given("a shop step runs", () => trace("step:shop"));
`,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["groups/shop/node.ts", "groups/shop/shop.steps.ts", "steps/root-hooks.ts", "suite.ts"],
    },
    modules: {
      stepScoping: "global",
      groups: { shop: { root: "groups/shop" } },
    },
  },
}`),
    "features/till.feature": feature("Feature: Till", [["a root feature using a group's step", ["Given a shop step runs"]]]),
  },
  expect: {
    model: { features: { "features/till.feature": { node: "root", origin: "root" } } },
    scenarios: [{ file: "features/till.feature", title: "a root feature using a group's step", status: "passed" }],
    ordered: true,
    trace: ["Before:root", "Before:shop", "step:shop", "After:shop", "After:root"],
  },
};

const teardownUnwindsSetup: ConformanceProject = {
  name: "hooks/teardown-unwinds-setup",
  group: "hooks",
  summary:
    "A group's Before hook uses a resource the root's Before hook opened, so the group's After hook has to run before the root's After hook closes it (D-63). Under the earlier order, the root's After ran first, closed the resource, and the group's After found it gone and failed the scenario.",
  files: {
    "support/trace.ts": TRACE,
    "support/connection.ts": `/** A stand-in for a connection: opened by the root's setup and used by the group's. */
export const connection = { open: false };
`,
    "suite.ts": SUITE,
    "steps/root-hooks.ts": `import { root } from "../suite";
import { connection } from "../support/connection";
import { trace } from "../support/trace";

const { Before, After } = root;

Before(() => {
  connection.open = true;
  trace("root:open");
});
After(() => {
  connection.open = false;
  trace("root:close");
});
`,
    "groups/api/node.ts": `import { root } from "../../suite";

export const api = root.group("api", {});
export const { Given } = api;
`,
    "groups/api/hooks.ts": `import { api } from "./node";
import { connection } from "../../support/connection";
import { trace } from "../../support/trace";

const { Before, After } = api;

Before(() => {
  if (!connection.open) throw new Error("the connection is not open yet");
  trace("api:use");
});
After(() => {
  if (!connection.open) throw new Error("the connection was closed before the group's teardown");
  trace("api:flush");
});
`,
    "groups/api/steps/api.steps.ts": `import { Given } from "../node";
import { trace } from "../../../support/trace";

Given("an order is placed", () => trace("api:order"));
`,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: {
      features: ["groups"],
      // The group's hook file is listed first and the root's last, so registration order alone would
      // run the root's teardown first.
      steps: [
        "groups/api/steps/api.steps.ts",
        "groups/api/hooks.ts",
        "groups/api/node.ts",
        "steps/root-hooks.ts",
        "suite.ts",
      ],
    },
    modules: {
      stepScoping: "scoped",
      groups: { api: { root: "groups/api", modules: ["billing"] } },
    },
  },
}`),
    "groups/api/orders.feature": feature("Feature: Orders", [["the group tears down before the root", ["Given an order is placed"]]]),
  },
  expect: {
    model: { features: { "groups/api/orders.feature": { node: "api", origin: "path" } } },
    scenarios: [{ file: "groups/api/orders.feature", title: "the group tears down before the root", status: "passed" }],
    ordered: true,
    trace: ["root:open", "api:use", "api:order", "api:flush", "root:close"],
  },
};

const equalRankTie: ConformanceProject = {
  name: "scope/equal-rank-tie",
  group: "scope",
  summary:
    "Two definitions of one sentence at the same rank: the one registered first wins (D-49), also when it is registered after nine others, where ids that are counters (step-9, step-10) would stop sorting in registration order as text.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
}`),
    "steps/suite.ts": SUITE,
    "steps/ties.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";

Given("a tied step", () => trace("tie:first"));
Given("a tied step", () => trace("tie:second"));
Given("filler 1", () => trace("filler"));
Given("filler 2", () => trace("filler"));
Given("filler 3", () => trace("filler"));
Given("filler 4", () => trace("filler"));
Given("filler 5", () => trace("filler"));
Given("filler 6", () => trace("filler"));
Given("a late tied step", () => trace("late:first"));
Given("a late tied step", () => trace("late:second"));
`,
    "features/ties.feature": feature("Feature: Ties", [
      ["the first registered definition runs", ["Given a tied step"]],
      ["a late pair is ordered the same way", ["Given a late tied step"]],
    ]),
  },
  expect: {
    model: {
      features: { "features/ties.feature": { node: "root", origin: "root" } },
      // The run takes the first definition (D-49); the plan reports the tie, and the twins themselves.
      plan: {
        unresolved: {
          "features/ties.feature": ["ambiguous: Given a late tied step", "ambiguous: Given a tied step"],
        },
        unused: ["filler 1", "filler 2", "filler 3", "filler 4", "filler 5", "filler 6"],
        diagnostics: ["AM2102", "AM2102", "AM2107", "AM2107"],
      },
    },
    scenarios: [
      { file: "features/ties.feature", title: "a late pair is ordered the same way", status: "passed" },
      { file: "features/ties.feature", title: "the first registered definition runs", status: "passed" },
    ],
    trace: ["late:first", "tie:first"],
  },
};

const profileFiles = {
  "support/trace.ts": TRACE,
  "autometa.config.ts": config(`{
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/suite.ts", "steps/default.steps.ts"] } },
  environments: { alt: { roots: { steps: ["steps/suite.ts", "steps/alt.steps.ts"] } } },
}`),
  "steps/suite.ts": SUITE,
  "steps/default.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";

Given("a profile step", () => trace("profile:default"));
`,
  "steps/alt.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";

Given("a profile step", () => trace("profile:alt"));
`,
  "features/profile.feature": feature("Feature: Profile", [["the profile picks the step files", ["Given a profile step"]]]),
} as const;

const profileScenarios = [
  { file: "features/profile.feature", title: "the profile picks the step files", status: "passed" },
] as const;

const profileDefault: ConformanceProject = {
  name: "resolution/profile-default",
  group: "resolution",
  summary: "With no profile chosen the config's default roots load.",
  files: profileFiles,
  expect: {
    model: {
      features: { "features/profile.feature": { node: "root", origin: "root" } },
      profile: "default",
    },
    scenarios: profileScenarios,
    trace: ["profile:default"],
  },
};

const profileEnvVar: ConformanceProject = {
  name: "resolution/profile-env-var",
  group: "resolution",
  platformDelta:
    "the profile's roots come from AUTOMETA_ENVIRONMENT, which must reach the host's child process (Windows environment names are case-insensitive)",
  summary:
    "AUTOMETA_ENVIRONMENT picks the profile in every process that resolves the config, so a runner started by the CLI with -e loads the profile's roots.",
  files: profileFiles,
  env: { AUTOMETA_ENVIRONMENT: "alt" },
  expect: {
    model: {
      features: { "features/profile.feature": { node: "root", origin: "root" } },
      profile: "alt",
    },
    scenarios: profileScenarios,
    trace: ["profile:alt"],
  },
};

const namedConfig: ConformanceProject = {
  name: "resolution/named-config",
  group: "resolution",
  platformDelta:
    "config discovery by file name, and the config's folder becomes the project root",
  summary: "A config named autometa.<name>.config.ts is found without -c, and its folder is the project root.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.e2e.config.ts": config(`{
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
}`),
    "steps/suite.ts": SUITE,
    "steps/named.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";

Given("the named config was found", () => trace("named:found"));
`,
    "features/named.feature": feature("Feature: Named config", [["a named config is discovered", ["Given the named config was found"]]]),
  },
  expect: {
    model: { features: { "features/named.feature": { node: "root", origin: "root" } } },
    scenarios: [{ file: "features/named.feature", title: "a named config is discovered", status: "passed" }],
    trace: ["named:found"],
  },
};

const supportRoot: ConformanceProject = {
  name: "resolution/support-root",
  group: "resolution",
  platformDelta:
    "a second steps root beside the project's own, found and loaded by path before the scenarios",
  summary:
    "A step file under roots.support is loaded before the scenarios run, under every host (D-53 item 6): Vitest, Jest, Playwright and the standalone runtime import the support roots between the events and the steps.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/suite.ts", "steps/root.steps.ts"], support: ["support-steps"] },
  },
}`),
    "steps/suite.ts": SUITE,
    "steps/root.steps.ts": `import { Given } from "./suite";
import { trace } from "../support/trace";

Given("a step from the steps root", () => trace("steps:root"));
`,
    "support-steps/extra.steps.ts": `import { Given } from "../steps/suite";
import { trace } from "../support/trace";

Given("a step from the support root", () => trace("support:extra"));
`,
    "features/support.feature": feature("Feature: Support root", [
      ["a support root's steps are registered", ["Given a step from the steps root", "And a step from the support root"]],
    ]),
  },
  expect: {
    model: { features: { "features/support.feature": { node: "root", origin: "root" } } },
    scenarios: [
      { file: "features/support.feature", title: "a support root's steps are registered", status: "passed" },
    ],
    trace: ["steps:root", "support:extra"],
  },
};

/**
 * What a suite tree's world gives a step and a hook: parameter types, matchers, `ensure`, `is`, `cleanup`,
 * `scenario`, `step`, `current()` and the hooks that wrap a scenario. Every host must run it the same way.
 */
const treeWorld: ConformanceProject = {
  name: "behaviour/tree-world",
  group: "behaviour",
  platformDelta:
    "a smoke check of the host bridge: hooks, fixtures, parameter types and an environment variable through a real host process",
  env: { AUTOMETA_ENVIRONMENT: "alt", CAFE_ROAST: "light" },
  summary:
    "a suite tree's world: its parameter types and matchers, ensure and is, cleanup after the After hooks (a feature hook's after the AfterFeature hooks), fixtures of each scope a host can keep (a scenario's torn down after its After hooks, a feature's after its AfterFeature hooks, a worker's when the host ends) with the BeforeAll and AfterAll hooks that read them, scenario and step info, a failing assertion failing the scenario, state slots that hold a value within a scenario and start empty in the next, step packs (one attached at the root with private state that its own steps share and a hand-written step reads through the pack's handle, never on the world; one attached at a group, whose steps convert with that group's types), a step of another group converting with that group's parameter types under global scoping, and a typed env resolved once from the layered .env files, the profile and the process, with a secret that reads by name and never lists, under a requirement set named in the config.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts", "groups/orders/node.ts", "groups/orders/orders.steps.ts"] },
    modules: {
      stepScoping: "global",
      groups: { orders: { root: "groups/orders", modules: ["stock"] } },
    },
    env: { requirements: { cafe: { allOf: ["CAFE_BEAN", "CAFE_ROAST"] } } },
  },
  environments: { alt: {} },
}`),
    ".env": "CAFE_BEAN=arabica\nCAFE_ROAST=dark\nCAFE_TOKEN=bean-token-4711\n",
    ".env.alt": "CAFE_BEAN=geisha\n",
    "suite.ts": `import { defineEnv, defineMatcher, defineParameterType, defineSuite, e, slot } from "@autometa/suite-tree";
import { tally } from "./packs/tally";
import { trace } from "./support/trace";

const size = defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text.toUpperCase() });
const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });

// The files set the bean (.env.alt, the profile's, wins), the process sets the roast over .env, and the cups are a default.
const cafeEnv = defineEnv({
  CAFE_BEAN: e.string(),
  CAFE_ROAST: e.enum(["light", "dark"] as const),
  CAFE_CUPS: e.int().default(12),
  CAFE_TOKEN: e.string().secret(),
  CAFE_VOUCHER: e.string().optional(),
});

export const root = defineSuite({
  env: cafeEnv,
  requires: "cafe",
  parameterTypes: [size],
  assertions: { matchers: { toBeEven } },
  state: { counted: slot<number>() },
  use: [tally],
  fixtures({ fixture }) {
    return {
      // One per scenario, built on first read and torn down with the scenario.
      till: ({ cleanup }) => {
        trace("fixture:till");
        cleanup.add("close the till", () => trace("fixture-down:till"));
        return "till";
      },
      // One per feature file, torn down after its AfterFeature hooks.
      menu: fixture(({ cleanup }) => {
        trace("fixture:menu");
        cleanup.add("close the menu", () => trace("fixture-down:menu"));
        return "menu";
      }, { scope: "feature" }),
      // One per worker: a host ends it after its last test. The run's fixtures and hooks are in behaviour/tree-run-scope,
      // because a host whose process is not the whole run refuses them (D-109).
      db: fixture(({ cleanup }) => {
        trace("fixture:db");
        cleanup.add("close the db", () => trace("fixture-down:db"));
        return "db";
      }, { scope: "worker" }),
    };
  },
});
export const { Given, When, Then, Before, After, BeforeFeature, AfterFeature, BeforeAll, AfterAll, current } = root;

BeforeAll(({ app }) => trace(\`before-all:\${app.db}\`));
AfterAll(({ app }) => trace(\`after-all:\${app.db}\`));

Before(() => trace("before"));
After(() => trace("after"));

BeforeFeature(({ cleanup }) => {
  trace("before-feature");
  cleanup.add("close the shop", () => trace("feature-cleanup:shop"));
  cleanup.add("shut the till", () => trace("feature-cleanup:till"));
});
AfterFeature(() => trace("after-feature"));

Given("a {size} cup", (size: string, { cleanup }) => {
  trace(\`size:\${size}\`);
  cleanup.add("rinse the cup", () => trace("cleanup"));
});

When("the cup holds {int} shots", (shots: number, { ensure, is, scenario, step }) => {
  ensure(shots).toBeEven();
  ensure({ shots }).toEqual({ shots: is.toBeEven() });
  trace(\`scenario:\${scenario.name}\`);
  trace(\`step:\${step.text}\`);
});

Then("the world is the one the helper sees", (world) => {
  trace(current() === world ? "current:same" : "current:different");
});

Then("the cup holds an odd number of shots", ({ ensure }) => {
  ensure(3).toBeEven();
});

Given("the till is ready", ({ app }) => {
  trace(\`till:\${app.till}\`);
});

Given("the menu is ready", ({ app }) => {
  trace(\`menu:\${app.menu}\`);
});

Then("the worker's database is the one the hooks opened", ({ app }) => {
  trace(\`db:\${app.db}\`);
});

Given("the barista counts {int} cups", (cups: number, { state }) => {
  state.counted = cups;
});

Then("the count is kept", ({ state }) => {
  trace(\`counted:\${state.counted}\`);
});

Then("no count is kept", ({ state, ensure }) => {
  trace(\`has:\${state.has("counted")}\`);
  ensure(state.has("counted")).toBe(false);
});

// Hand-written code reaches a pack's slot through the pack's handle, never through the world.
Then("the root reads the tally through the pack's handle", () => {
  trace(\`handle:\${tally.state.cups.get()}\`);
});

Then("the world has no tally", ({ state }) => {
  trace(\`world-has-tally:\${"cups" in state}\`);
});

Then("the env comes from the files, the profile and the process", ({ env }) => {
  trace(\`env-bean:\${env.CAFE_BEAN}\`);
  trace(\`env-roast:\${env.CAFE_ROAST}\`);
  trace(\`env-cups:\${env.CAFE_CUPS}\`);
  trace(\`env-voucher:\${env.CAFE_VOUCHER}\`);
});

Then("the token reads by name and is hidden when the env is listed", ({ env }) => {
  trace(\`token-length:\${env.CAFE_TOKEN.length}\`);
  trace(\`listed:\${Object.keys(env).sort().join(",")}\`);
  trace(\`serialized-has-token:\${JSON.stringify(env).includes(env.CAFE_TOKEN)}\`);
});
`,
    // A pack lives outside the step roots: the node file that uses it imports it.
    "packs/tally.ts": `import { defineStepPack, need, slot } from "@autometa/suite-tree";
import { trace } from "../support/trace";

// Keeps a count of its own: the pack's steps share it within a scenario, and nothing else can see it but the pack's handle.
export const tally = defineStepPack(
  "tally",
  { requires: { world: need<{ env: { CAFE_BEAN: string } }>() }, state: { cups: slot<number>() } },
  ({ Given, Then, state }) => {
    Given("the tally starts at {int}", (cups: number) => {
      state.cups.set(cups);
    });
    Then("the tally is {int}", (cups: number, { env, ensure }) => {
      ensure(state.cups.get()).toBe(cups);
      trace(\`tally:\${state.cups.get()}:\${env.CAFE_BEAN}\`);
    });
    Then("the tally is empty", () => {
      trace(\`tally-has:\${state.cups.has()}\`);
    });
  }
);
`,
    "groups/orders/roast.ts": `import { defineParameterType } from "@autometa/suite-tree";

export const roast = defineParameterType({ name: "roast", regexp: /dark|light/, transformer: (text) => text.toUpperCase() });
`,
    "groups/orders/refills.ts": `import { defineStepPack } from "@autometa/suite-tree";
import { trace } from "../../support/trace";
import { roast } from "./roast";

// Attached to a group: its steps are the group's, so they convert with the group's types.
export const refills = defineStepPack("refills", { requires: { parameterTypes: [roast] } }, ({ Given }) => {
  Given("a {roast} top-up from the pack", (roast: string, { log }) => {
    log("the pack tops up");
    trace(\`pack-roast:\${roast}\`);
  });
});
`,
    "groups/orders/node.ts": `import { root } from "../../suite";
import { refills } from "./refills";
import { roast } from "./roast";

export const orders = root.group("orders", { parameterTypes: [roast], use: [refills] });
export const stock = orders.module("stock", {});
export const { Given } = orders;
`,
    "groups/orders/orders.steps.ts": `import { trace } from "../../support/trace";
import { Given } from "./node";

Given("a {roast} refill", (roast: string) => trace(\`roast:\${roast}\`));
`,
    "features/world.feature": feature("Feature: World", [
      [
        "a step reads its world",
        ["Given a small cup", "When the cup holds 4 shots", "Then the world is the one the helper sees"],
      ],
      ["a slot keeps what a step stored in its scenario", ["Given the barista counts 3 cups", "Then the count is kept"]],
      ["a slot starts empty in the next scenario", ["Then no count is kept"]],
      ["a step of another group converts with that group's types", ["Given a dark refill"]],
      [
        "a pack's steps share the state it keeps within a scenario",
        ["Given the tally starts at 3", "Then the tally is 3", "And the root reads the tally through the pack's handle"],
      ],
      ["a pack's state starts empty in the next scenario and is not on the world", ["Then the tally is empty", "And the world has no tally"]],
      ["a pack attached to a group converts with that group's types", ["Given a light top-up from the pack"]],
      ["a scenario fixture is built when first read", ["Given the till is ready"]],
      ["a feature fixture is built once for the feature", ["Given the menu is ready"]],
      ["a worker fixture is the one the hooks opened", ["Then the worker's database is the one the hooks opened"]],
      ["a layered env gives each key its winning layer", ["Then the env comes from the files, the profile and the process"]],
      ["a secret key reads by name and never lists", ["Then the token reads by name and is hidden when the env is listed"]],
      // Last: Playwright starts a new worker after a failure, and a feature's hooks run once per worker.
      ["a failing assertion fails the scenario", ["Given a large cup", "Then the cup holds an odd number of shots"]],
    ]),
  },
  expect: {
    model: { features: { "features/world.feature": { node: "root", origin: "root" } }, profile: "alt" },
    scenarios: [
      { file: "features/world.feature", title: "a failing assertion fails the scenario", status: "failed" },
      { file: "features/world.feature", title: "a feature fixture is built once for the feature", status: "passed" },
      { file: "features/world.feature", title: "a layered env gives each key its winning layer", status: "passed" },
      { file: "features/world.feature", title: "a pack attached to a group converts with that group's types", status: "passed" },
      { file: "features/world.feature", title: "a pack's state starts empty in the next scenario and is not on the world", status: "passed" },
      { file: "features/world.feature", title: "a pack's steps share the state it keeps within a scenario", status: "passed" },
      { file: "features/world.feature", title: "a scenario fixture is built when first read", status: "passed" },
      { file: "features/world.feature", title: "a secret key reads by name and never lists", status: "passed" },
      { file: "features/world.feature", title: "a slot keeps what a step stored in its scenario", status: "passed" },
      { file: "features/world.feature", title: "a slot starts empty in the next scenario", status: "passed" },
      { file: "features/world.feature", title: "a step of another group converts with that group's types", status: "passed" },
      { file: "features/world.feature", title: "a step reads its world", status: "passed" },
      { file: "features/world.feature", title: "a worker fixture is the one the hooks opened", status: "passed" },
    ],
    trace: [
      // The worker's set-up comes first, with the fixture it reads.
      "fixture:db",
      "before-all:db",
      "before-feature",
      "before",
      "size:SMALL",
      "scenario:a step reads its world",
      "step:the cup holds 4 shots",
      "current:same",
      "after",
      "cleanup",
      "before",
      "counted:3",
      "after",
      "before",
      "has:false",
      "after",
      "before",
      "roast:DARK",
      "after",
      // A pack's steps share the slots it keeps within a scenario, a hand-written step reaches them through the handle, and
      // the next scenario starts empty. A pack attached to a group converts with that group's types.
      "before",
      "tally:3:geisha",
      "handle:3",
      "after",
      "before",
      "tally-has:false",
      "world-has-tally:false",
      "after",
      "before",
      "pack-roast:LIGHT",
      "after",
      // A scenario's fixture is built on first read and torn down after the After hooks.
      "before",
      "fixture:till",
      "till:till",
      "after",
      "fixture-down:till",
      // A feature's fixture is built once, and torn down after the feature's own cleanups.
      "before",
      "fixture:menu",
      "menu:menu",
      "after",
      "before",
      "db:db",
      "after",
      // The env is resolved once: the profile's file beats .env, the process beats .env, and the secret is never listed.
      "before",
      "env-bean:geisha",
      "env-roast:light",
      "env-cups:12",
      "env-voucher:undefined",
      "after",
      "before",
      "token-length:15",
      "listed:CAFE_BEAN,CAFE_CUPS,CAFE_ROAST",
      "serialized-has-token:false",
      "after",
      "before",
      "size:LARGE",
      "after",
      "cleanup",
      "after-feature",
      "feature-cleanup:till",
      "feature-cleanup:shop",
      "fixture-down:menu",
      // The host ends the worker after its last test.
      "after-all:db",
      "fixture-down:db",
    ],
    ordered: true,
  },
};

/**
 * A run is everything one command runs (D-109). The standalone runtime is one process and runs a `run`-scoped fixture
 * and `BeforeRun` / `AfterRun` once for every feature file. Vitest, Jest and Playwright run each test file apart from the
 * others, so a feature that declares the run does not load there: it fails with AM2534, as one failed "scenario" titled
 * by its uri. The adapters' differentials also assert the code.
 */
const treeRunScope: ConformanceProject = {
  name: "behaviour/tree-run-scope",
  group: "behaviour",
  summary:
    "a run-scoped fixture with the BeforeRun and AfterRun hooks that read it, over two feature files: the standalone runtime builds the fixture once for the whole run and runs each hook once, however many files it runs; Vitest, Jest and Playwright refuse both features when they load (AM2534), because no process of theirs is the whole run.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // One for the whole run: every feature file reads the same one, and the host ends it after its last test.
      licence: fixture(({ cleanup }) => {
        trace("fixture:licence");
        cleanup.add("return the licence", () => trace("fixture-down:licence"));
        return "licence";
      }, { scope: "run" }),
    };
  },
});
export const { Given, BeforeRun, AfterRun } = root;

BeforeRun(({ app }) => trace(\`before-run:\${app.licence}\`));
AfterRun(({ app }) => trace(\`after-run:\${app.licence}\`));

Given("the licence is read", ({ app }) => {
  trace(\`read:\${app.licence}\`);
});
`,
    "features/one.feature": feature("Feature: One", [["the first file reads the licence", ["Given the licence is read"]]]),
    "features/two.feature": feature("Feature: Two", [["the second file reads the licence", ["Given the licence is read"]]]),
  },
  expect: {
    model: {
      features: {
        "features/one.feature": { node: "root", origin: "root" },
        "features/two.feature": { node: "root", origin: "root" },
      },
    },
    scenarios: [
      { file: "features/one.feature", title: "the first file reads the licence", status: "passed" },
      { file: "features/two.feature", title: "the second file reads the licence", status: "passed" },
    ],
    // One of each, however many files: the fixture is built once, before-run reads it, and the run ends last.
    trace: [
      "fixture:licence",
      "before-run:licence",
      "read:licence",
      "read:licence",
      "after-run:licence",
      "fixture-down:licence",
    ],
  },
  known: {
    vitest: "Vitest runs each test file apart from the others, so no process is the whole run: both features fail with AM2534 (D-109)",
    jest: "Jest runs each test file apart from the others, so no process is the whole run: both features fail with AM2534 (D-109)",
    playwright: "Playwright runs each spec file apart from the others, so no process is the whole run: both features fail with AM2534 (D-109)",
  },
};

/**
 * A scenario ends skipped in two ways, and every host must say so: a step calls `skip(reason)` (the scenario is not
 * finished, and its later steps do not run), and a scenario's node `requires` an environment key the profile does not
 * set (the node is skipped before any of its steps run). An ordinary scenario beside them passes, so a host cannot
 * pass the two skipped ones just by running nothing.
 */
const skipAndRequires: ConformanceProject = {
  name: "behaviour/skip-and-requires",
  group: "behaviour",
  summary:
    "a step that calls skip(reason) ends its scenario skipped, with the steps after it not run; a scenario on a group whose requires the profile does not meet is skipped before its steps run; an ordinary scenario beside them passes.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts", "groups/gated/node.ts", "groups/gated/gated.steps.ts"] },
    modules: { groups: { gated: { root: "groups/gated" } } },
    env: { requirements: { shopOpen: "KIT_SHOP_UNSET" } },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given } = root;

Given("the service is up", () => trace("root:service-up"));
Given("the payment provider is stubbed", ({ skip }) => {
  trace("skip:stub");
  skip("stub not written yet");
});
Given("the payment is taken", () => trace("skip:after"));
`,
    "groups/gated/node.ts": `import { defineEnv, e } from "@autometa/suite-tree";
import { root } from "../../suite";

export const gated = root.group("gated", {
  env: defineEnv({ KIT_SHOP_UNSET: e.string().optional() }),
  requires: "shopOpen",
});
export const { Given } = gated;
`,
    "groups/gated/gated.steps.ts": `import { trace } from "../../support/trace";
import { Given } from "./node";

Given("the shop is open", () => trace("gated:shop-open"));
`,
    "features/ordinary.feature": feature("Feature: Ordinary", [["an ordinary scenario passes", ["Given the service is up"]]]),
    "features/skip.feature": feature("Feature: Skip", [
      ["a scenario that is not finished", ["Given the payment provider is stubbed", "And the payment is taken"]],
    ]),
    "groups/gated/gated.feature": feature("Feature: Gated", [
      ["a scenario on a node the profile does not meet", ["Given the shop is open"]],
    ]),
  },
  expect: {
    model: {
      features: {
        "features/ordinary.feature": { node: "root", origin: "root" },
        "features/skip.feature": { node: "root", origin: "root" },
        "groups/gated/gated.feature": { node: "gated", origin: "path" },
      },
    },
    scenarios: [
      { file: "features/ordinary.feature", title: "an ordinary scenario passes", status: "passed" },
      { file: "features/skip.feature", title: "a scenario that is not finished", status: "skipped" },
      { file: "groups/gated/gated.feature", title: "a scenario on a node the profile does not meet", status: "skipped" },
    ],
    trace: ["root:service-up", "skip:stub"],
  },
  known: {
    jest: "Jest cannot skip a test that is already running, so the two skipped scenarios report passed (guide/authoring.md)",
  },
};

/**
 * A scenario with no steps checks nothing, so no host passes it (D-117): it is skipped with the reason `no-steps`,
 * its hooks do not run and the Background's steps are not added to it. An outline whose only example has no steps
 * is skipped the same way. A Rule that holds no scenario and an outline with no Examples declare no test, and the
 * file still loads on every host. An ordinary scenario beside them passes, so a host cannot skip the empty ones just
 * by running nothing.
 */
const noSteps: ConformanceProject = {
  name: "behaviour/no-steps",
  group: "behaviour",
  summary:
    "a scenario with no steps, or an outline example with none, is skipped with the reason no-steps: none of its hooks run and the Background's steps are not added to it; a Rule with no scenario and an outline with no Examples declare nothing, and the file loads; an ordinary scenario beside them passes.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given, Before } = root;

Before(() => trace("Before:root"));
Given("the service is up", () => trace("step:service-up"));
`,
    "features/mixed.feature": `Feature: Mixed

  Scenario: a scenario with a step passes
    Given the service is up

  Scenario: a scenario with no steps
    # nothing here yet

  Scenario Outline: an outline with no steps
    Examples:
      | row |
      | one |

  Scenario Outline: an outline with a step and no Examples
    Given the service is up

  Rule: a rule with nothing in it
`,
    "features/background.feature": `Feature: Background

  Background:
    Given the service is up

  Scenario: a scenario with no steps under a Background
    # nothing here yet
`,
  },
  expect: {
    model: {
      features: {
        "features/mixed.feature": { node: "root", origin: "root" },
        "features/background.feature": { node: "root", origin: "root" },
      },
      // One AM2113 for each empty block: the scenario, the outline with no steps, the outline with no rows, the Rule, and the scenario under the Background.
      plan: { diagnostics: ["AM2113", "AM2113", "AM2113", "AM2113", "AM2113"] },
    },
    scenarios: [
      { file: "features/mixed.feature", title: "a scenario with a step passes", status: "passed" },
      { file: "features/mixed.feature", title: "a scenario with no steps", status: "skipped" },
      { file: "features/mixed.feature", title: "an outline with no steps [Example 1 · row=one]", status: "skipped" },
      { file: "features/background.feature", title: "a scenario with no steps under a Background", status: "skipped" },
    ],
    // Only the ordinary scenario runs a hook and a step: neither the Background's step nor a Before hook runs for the empty ones.
    trace: ["Before:root", "step:service-up"],
  },
};

/**
 * A step that calls `endScenario` ends its scenario with a status that says "no verdict" (`inconclusive`, `judge-error` or
 * `budget-exceeded`): the step fails, the steps after it do not run, an After hook is told the status, and each host's own
 * test fails, because none of the three is green. An ordinary scenario beside them passes, and a host cannot hide a
 * no-verdict scenario as skipped or passed. (What each host's report says, and the exit code, are the host's own.)
 */
const statuses: ConformanceProject = {
  name: "behaviour/statuses",
  group: "behaviour",
  summary:
    "a step that calls endScenario ends its scenario inconclusive, judge-error or budget-exceeded: the step fails, the steps after it do not run, the After hook is told the status, and the host's test fails; an ordinary scenario beside them passes.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { endScenario } from "@autometa/runner";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given, When, Then, After } = root;

After(({ scenario }) => trace("After:" + scenario.status));
Given("the service is up", () => trace("step:service-up"));
When("the judge abstains", () => {
  trace("step:judge-abstains");
  endScenario({ status: "inconclusive", reason: "the judge abstained" });
});
When("the judge is down", () => {
  trace("step:judge-down");
  endScenario({ status: "judge-error", reason: "the judge returned no verdict" });
});
When("the budget runs out", () => {
  trace("step:budget-runs-out");
  endScenario({ status: "budget-exceeded", reason: "the token budget ran out" });
});
Then("the verdict is recorded", () => trace("step:verdict"));
`,
    "features/graded.feature": feature("Feature: Graded", [
      ["an ordinary scenario passes", ["Given the service is up"]],
      ["the judge abstains", ["Given the service is up", "When the judge abstains", "Then the verdict is recorded"]],
      ["the judge is down", ["When the judge is down", "Then the verdict is recorded"]],
      ["the budget runs out", ["When the budget runs out", "Then the verdict is recorded"]],
    ]),
  },
  expect: {
    model: {
      features: {
        "features/graded.feature": { node: "root", origin: "root" },
      },
    },
    scenarios: [
      { file: "features/graded.feature", title: "an ordinary scenario passes", status: "passed" },
      { file: "features/graded.feature", title: "the budget runs out", status: "failed" },
      { file: "features/graded.feature", title: "the judge abstains", status: "failed" },
      { file: "features/graded.feature", title: "the judge is down", status: "failed" },
    ],
    // `step:verdict` never runs: the step that ended each scenario is the last one.
    trace: [
      "After:budget-exceeded",
      "After:inconclusive",
      "After:judge-error",
      "After:passed",
      "step:budget-runs-out",
      "step:judge-abstains",
      "step:judge-down",
      "step:service-up",
      "step:service-up",
    ],
  },
};

/**
 * `test.retries` runs a scenario that fails again, each attempt with a world and Before and After hooks of its own, up to the
 * count in the config. A scenario that fails once and then passes passes (the host's test does not fail: the retries are the
 * executor's, so the host sees one test); one that never passes fails after every attempt it was given, and one that passes
 * the first time runs once. `test.timeout` is required, and bounds each attempt.
 */
const retries: ConformanceProject = {
  name: "behaviour/retries",
  group: "behaviour",
  summary:
    "with test.retries a scenario that fails is run again with a new world and its own Before hooks: one that passes on a retry passes, one that never does fails after every attempt, and one that passes first time runs once.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { retries: 2, timeout: 30000 },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given, Then, Before } = root;

let tillCalls = 0;

Before(() => trace("Before"));
Given("the service is up", () => trace("step:service-up"));
Given("the till answers on the second try", () => {
  trace("step:flaky-till");
  tillCalls += 1;
  if (tillCalls === 1) {
    throw new Error("the till did not answer");
  }
});
Given("the till never answers", () => {
  trace("step:never-answers");
  throw new Error("the till did not answer");
});
Then("the sale is recorded", () => trace("step:sale-recorded"));
`,
    "features/retried.feature": feature("Feature: Retried", [
      ["an ordinary scenario passes the first time", ["Given the service is up"]],
      ["a scenario that fails once passes on its retry", ["Given the till answers on the second try", "Then the sale is recorded"]],
      ["a scenario that never passes fails after every attempt", ["Given the till never answers"]],
    ]),
  },
  expect: {
    model: {
      features: {
        "features/retried.feature": { node: "root", origin: "root" },
      },
    },
    scenarios: [
      { file: "features/retried.feature", title: "a scenario that fails once passes on its retry", status: "passed" },
      { file: "features/retried.feature", title: "a scenario that never passes fails after every attempt", status: "failed" },
      { file: "features/retried.feature", title: "an ordinary scenario passes the first time", status: "passed" },
    ],
    // The retried scenario ran its Before hook and its first step twice, and its last step once (the first attempt failed before it); the one that never
    // passes ran three attempts (the first and two retries); the ordinary one ran once.
    trace: [
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "step:flaky-till",
      "step:flaky-till",
      "step:never-answers",
      "step:never-answers",
      "step:never-answers",
      "step:sale-recorded",
      "step:service-up",
    ],
  },
};

/**
 * `test.repeat` runs each scenario that many times in one run, inside the host's one test: each repetition has a world and
 * Before and After hooks of its own, and every repetition must pass. A scenario in which one repetition fails fails, after
 * all of them ran (the count is the point). An outline's example rows are each repeated by themselves. The host sees one
 * test for each scenario and each row, as it does without `test.repeat`, so nothing that keys on test names changes.
 * `test.timeout` is required, and bounds each attempt.
 */
const repeat: ConformanceProject = {
  name: "behaviour/repeat",
  group: "behaviour",
  summary:
    "with test.repeat each scenario runs that many times inside the host's one test, each repetition with a new world and its own Before hooks: one that passes every time passes, one in which a single repetition fails fails after all of them ran, and each row of an outline is repeated by itself.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { repeat: 3, timeout: 30000 },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given, Then, Before } = root;

let tillCalls = 0;

Before(() => trace("Before"));
Given("the service is up", () => trace("step:service-up"));
Given("the till fails on its second call", () => {
  trace("step:fails-second");
  tillCalls += 1;
  if (tillCalls === 2) {
    throw new Error("the till did not answer");
  }
});
Given("the till rings up {int}", (n: number) => trace(\`step:ring-\${n}\`));
`,
    "features/repeated.feature": `Feature: Repeated

  Scenario: an ordinary scenario passes every repetition
    Given the service is up

  Scenario: a scenario where one repetition fails fails after all of them ran
    Given the till fails on its second call

  Scenario Outline: an outline row is repeated by itself
    Given the till rings up <n>

    Examples:
      | n |
      | 1 |
      | 2 |
`,
  },
  expect: {
    model: {
      features: {
        "features/repeated.feature": { node: "root", origin: "root" },
      },
    },
    scenarios: [
      { file: "features/repeated.feature", title: "a scenario where one repetition fails fails after all of them ran", status: "failed" },
      { file: "features/repeated.feature", title: "an ordinary scenario passes every repetition", status: "passed" },
      { file: "features/repeated.feature", title: "an outline row is repeated by itself [Example 1 · n=1]", status: "passed" },
      { file: "features/repeated.feature", title: "an outline row is repeated by itself [Example 2 · n=2]", status: "passed" },
    ],
    // Four tests, three repetitions each: twelve Before hooks. The failing scenario's step ran in all three repetitions (the
    // second failed and the third still ran), and each outline row ran its step three times.
    trace: [
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "Before",
      "step:fails-second",
      "step:fails-second",
      "step:fails-second",
      "step:ring-1",
      "step:ring-1",
      "step:ring-1",
      "step:ring-2",
      "step:ring-2",
      "step:ring-2",
      "step:service-up",
      "step:service-up",
      "step:service-up",
    ],
  },
};

/**
 * The quarantine file (D-128) holds a scenario that is known to fail (D-129): it runs as any other, and when it would fail the
 * run, the entry holds it instead. What a host shows for a held scenario is its own: Vitest and Playwright skip it (with the
 * reason), Jest passes it (with a warning line), and the standalone run, which reports as Cucumber Messages does, shows its
 * failed step, with the run's exit code 0. An entry whose scenario passed has nothing left to hold (`AM7005`, a warning, and
 * under `AUTOMETA_STRICT` the scenario fails); a scenario that only passed after a retry is still held; an expired entry holds
 * nothing; and an entry for one row of an outline holds that row alone.
 */
const quarantineProject = (strict: boolean): ConformanceProject => ({
  name: strict ? "behaviour/quarantine-strict" : "behaviour/quarantine",
  group: "behaviour",
  summary: strict
    ? "with AUTOMETA_STRICT a quarantined scenario that passes first time fails (AM7005), while one that fails or only passed after a retry is still held."
    : "a quarantined scenario runs but does not fail the run: Vitest and Playwright skip it, Jest passes it and the standalone run shows its failed step; one that passes warns (AM7005), a flaky one and one row of an outline are held, and an expired entry holds nothing.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { retries: 2, timeout: 30000 },
  },
}`),
    "autometa.quarantine.json": `${JSON.stringify(
      {
        version: 1,
        entries: [
          { feature: "features/quarantine.feature", scenario: "a known failure is held", reason: "The till drops the sale", owner: "till-team", since: "2026-01-02", issue: "TILL-9" },
          { feature: "features/quarantine.feature", scenario: "a fixed scenario is still listed", reason: "The till used to answer late", owner: "till-team", since: "2026-01-02" },
          { feature: "features/quarantine.feature", scenario: "a flaky scenario is held", reason: "The till answers on the second try", owner: "till-team", since: "2026-01-02" },
          { feature: "features/quarantine.feature", scenario: "an expired entry no longer holds", reason: "The till is behind", owner: "till-team", since: "2026-01-02", expires: "2026-02-01" },
          { feature: "features/quarantine.feature", scenario: "only the named row is held", example: { n: "2" }, reason: "The till cannot ring up 2", owner: "till-team", since: "2026-01-02" },
        ],
      },
      null,
      2
    )}\n`,
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given } = root;

let secondTry = 0;

Given("the till drops the sale", () => {
  trace("step:drops-sale");
  throw new Error("the till dropped the sale");
});
Given("the till answers", () => trace("step:answers"));
Given("the till answers on the second try", () => {
  trace("step:second-try");
  secondTry += 1;
  if (secondTry === 1) {
    throw new Error("the till did not answer");
  }
});
Given("the till never answers", () => {
  trace("step:never-answers");
  throw new Error("the till did not answer");
});
Given("the till is behind", () => {
  trace("step:behind");
  throw new Error("the till is behind");
});
Given("the till rings up {int}", (n: number) => {
  trace(\`step:ring-\${n}\`);
  if (n === 2) {
    throw new Error("the till cannot ring up 2");
  }
});
`,
    "features/quarantine.feature": `Feature: Quarantine

  Scenario: a known failure is held
    Given the till drops the sale

  Scenario: a fixed scenario is still listed
    Given the till answers

  Scenario: a flaky scenario is held
    Given the till answers on the second try

  Scenario: an ordinary failure still fails
    Given the till never answers

  Scenario: an expired entry no longer holds
    Given the till is behind

  Scenario Outline: only the named row is held
    Given the till rings up <n>

    Examples:
      | n |
      | 1 |
      | 2 |
`,
  },
  ...(strict ? { env: { AUTOMETA_STRICT: "1" } } : {}),
  expect: {
    model: {
      features: {
        "features/quarantine.feature": { node: "root", origin: "root" },
      },
      // The expired entry is the plan's error (AM7002), and the run goes on without it.
      plan: { diagnostics: ["AM7002"] },
    },
    scenarios: [
      {
        file: "features/quarantine.feature",
        title: "a known failure is held",
        status: "failed",
        byHost: { vitest: "skipped", playwright: "skipped", jest: "passed" },
      },
      // Nothing to hold: it passes, and says so (AM7005); under AUTOMETA_STRICT it fails.
      { file: "features/quarantine.feature", title: "a fixed scenario is still listed", status: strict ? "failed" : "passed" },
      // It passed on its second attempt: that is still its problem showing, so it is held and AM7005 is not raised.
      { file: "features/quarantine.feature", title: "a flaky scenario is held", status: "passed" },
      { file: "features/quarantine.feature", title: "an ordinary failure still fails", status: "failed" },
      { file: "features/quarantine.feature", title: "an expired entry no longer holds", status: "failed" },
      { file: "features/quarantine.feature", title: "only the named row is held [Example 1 · n=1]", status: "passed" },
      {
        file: "features/quarantine.feature",
        title: "only the named row is held [Example 2 · n=2]",
        status: "failed",
        byHost: { vitest: "skipped", playwright: "skipped", jest: "passed" },
      },
    ],
    // `test.retries` is 2: a scenario that fails runs three attempts, whatever the entry says. The flaky one fails once and then passes.
    trace: [
      ...Array(3).fill("step:behind"),
      ...Array(3).fill("step:drops-sale"),
      ...Array(3).fill("step:never-answers"),
      "step:answers",
      "step:ring-1",
      ...Array(3).fill("step:ring-2"),
      "step:second-try",
      "step:second-try",
    ].sort(),
  },
});

const quarantine: ConformanceProject = quarantineProject(false);
const quarantineStrict: ConformanceProject = quarantineProject(true);

/**
 * `projectRoot()` and `fromProject()` (D-142): a step file, while it loads and in a step, finds the project's folder
 * and reads a file from it, though the host's command runs from a folder below it. The root is recorded before the
 * step files are imported, on every host, so the answer is the folder that holds the config, not the working folder
 * (`process.cwd()`), and not `__dirname` (undefined on Playwright, a cache folder on the standalone runtime).
 */
const projectRootHelpers: ConformanceProject = {
  name: "behaviour/project-root",
  group: "behaviour",
  platformDelta:
    "the root is a native path (backslashes on Windows) recorded from a working folder below it, and fromProject joins segments with the platform's separator",
  summary:
    "a step file reads data/x.json through fromProject, at its top level (while it loads) and in a step, and finds the config beside projectRoot(), when the host's command runs from a folder below the project's: every host answers with the project's folder.",
  cwd: "features/deep",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
  },
}`),
    "data/x.json": `{ "name": "from-the-project" }\n`,
    "suite.ts": `import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fromProject, projectRoot } from "@autometa/project/runtime";
import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given } = root;

type Data = { readonly name: string };
const read = (...segments: string[]): string => (JSON.parse(readFileSync(fromProject(...segments), "utf8")) as Data).name;

// While the file loads: the root is recorded before the first step file is imported.
const whileLoading = read("data/x.json");

Given("the data file is read while the step file loads", () => trace(\`loaded:\${whileLoading}\`));
Given("the data file is read in a step", () => trace(\`step:\${read("data", "x.json")}\`));
Given("the root holds the config", () => {
  trace(\`config:\${existsSync(fromProject("autometa.config.ts")) && existsSync(projectRoot()) ? "found" : "missing"}\`);
  // The command was started below the project's folder, so the working folder is not the answer.
  trace(\`cwd:\${realpathSync(process.cwd()) === realpathSync(projectRoot()) ? "root" : "below"}\`);
});
`,
    "features/deep/reads.feature": feature("Feature: Reads", [
      [
        "a file is read from the project's folder",
        ["Given the data file is read while the step file loads", "And the data file is read in a step", "And the root holds the config"],
      ],
    ]),
  },
  expect: {
    model: {
      features: { "features/deep/reads.feature": { node: "root", origin: "root" } },
    },
    scenarios: [
      { file: "features/deep/reads.feature", title: "a file is read from the project's folder", status: "passed" },
    ],
    trace: ["config:found", "cwd:below", "loaded:from-the-project", "step:from-the-project"],
  },
};

/**
 * A run with workers (D-144 to D-150), on the standalone runtime only: Vitest, Jest and Playwright have no `test.workers`, so
 * this project is not one of the cases every host runs (`conformanceProjects`) but of `standaloneConformanceProjects`.
 * Two worker processes run three feature files from one queue, in file order (the files are numbered for it). The first two files each wait until both workers are busy,
 * so each worker takes one, builds its own worker-scoped fixture (the till) and the fixture is built twice: once for each
 * worker process, however many files a worker runs. The third file's second scenario kills its process: that scenario fails,
 * the scenarios of its file that had not started are skipped, and the dead worker's till is never closed, so only the
 * survivor's is. Every worker's `AfterAll` leaves a handle open, so a worker does not exit on its own once its work is over
 * (AM3502: the main process kills it), which the run survives.
 */
const standaloneWorkers: ConformanceProject = {
  name: "behaviour/standalone-workers",
  group: "behaviour",
  summary:
    "two worker processes over three feature files: a worker fixture is built once for each worker process, a worker that is killed fails its running scenario and skips the rest of its file while the run goes on, and a worker that will not exit after its teardown is killed.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { workers: 2 },
  },
}`),
    "suite.ts": `import { appendFileSync, readFileSync } from "node:fs";
import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // One for each worker process: built the first time a scenario of the process reads it, closed when the worker ends.
      till: fixture(({ cleanup }) => {
        trace("fixture:till");
        cleanup.add("close the till", () => trace("fixture-down:till"));
        return { opened: process.pid };
      }, { scope: "worker" }),
    };
  },
});
export const { Given, AfterAll } = root;

const busyFile = (): string => \`\${process.env.AUTOMETA_KIT_TRACE}.busy\`;

// Waits until two worker processes have each started a scenario, so that each takes one of the first two files.
Given("both workers are busy", async ({ app }) => {
  void app.till;
  trace("step:busy");
  appendFileSync(busyFile(), \`\${process.pid}\\n\`);
  const seen = (): number => new Set(readFileSync(busyFile(), "utf8").split("\\n").filter(Boolean)).size;
  for (let waited = 0; waited < 300 && seen() < 2; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
Given("a step that passes", () => trace("step:passes"));
Given("a step that kills its process", () => {
  process.kill(process.pid, "SIGKILL");
});

// A handle that is never closed: the worker's process does not end by itself once its work is over.
AfterAll({ name: "leave a handle open" }, () => {
  setInterval(() => undefined, 1000);
});
`,
    "features/1-one.feature": feature("Feature: One", [["the first file waits for the other worker", ["Given both workers are busy"]]]),
    "features/2-two.feature": feature("Feature: Two", [["the second file waits for the other worker", ["Given both workers are busy"]]]),
    "features/3-crash.feature": feature("Feature: Crash", [
      ["a scenario before the crash", ["Given a step that passes"]],
      ["the process is killed", ["Given a step that kills its process"]],
      ["a scenario after the crash", ["Given a step that passes"]],
    ]),
  },
  expect: {
    model: {
      features: {
        "features/1-one.feature": { node: "root", origin: "root" },
        "features/2-two.feature": { node: "root", origin: "root" },
        "features/3-crash.feature": { node: "root", origin: "root" },
      },
    },
    scenarios: [
      { file: "features/1-one.feature", title: "the first file waits for the other worker", status: "passed" },
      { file: "features/2-two.feature", title: "the second file waits for the other worker", status: "passed" },
      { file: "features/3-crash.feature", title: "a scenario before the crash", status: "passed" },
      { file: "features/3-crash.feature", title: "the process is killed", status: "failed" },
      { file: "features/3-crash.feature", title: "a scenario after the crash", status: "skipped" },
    ],
    // Two tills (one for each worker), one closed (the killed worker's never is), and the steps that ran.
    trace: ["fixture:till", "fixture:till", "fixture-down:till", "step:busy", "step:busy", "step:passes"],
  },
};

/** One of `standaloneRunData`'s three feature files: each takes one worker, and reads the run from it. */
const runDataFeature = (name: string, last: readonly [title: string, step: string]): string =>
  feature(`Feature: ${name}`, [
    [`${name} reads the menu`, ["Given every worker is busy", "And the menu is read"]],
    [last[0], [`Given ${last[1]}`]],
  ]);

/**
 * A run fixture and the run's hooks with workers: the command's process builds the fixture once and runs the hooks, the
 * three workers read the value over their channel. The same project gives the same results with one worker, which is one
 * process (`run.standalone-workers.differential.test.ts` runs it both ways).
 */
const standaloneRunData: ConformanceProject = {
  name: "behaviour/standalone-run-data",
  group: "behaviour",
  summary:
    "a run fixture and run hooks with three workers: one build for all of them, AfterRun and the cleanup see the value after the last worker ended, a write to the value fails, a failed factory fails every reader, and a failed BeforeRun runs once and fails the two features it reaches.",
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { workers: 3 },
  },
}`),
    "suite.ts": `import { appendFileSync, readFileSync } from "node:fs";
import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      menu: fixture(({ cleanup }) => {
        trace("fixture:menu");
        cleanup.add("take the menu down", () => trace("fixture-down:menu"));
        return { drinks: ["mocha", "latte"] };
      }, { scope: "run" }),
      till: fixture((): { opened: boolean } => {
        trace("fixture:till");
        throw new Error("the till is locked");
      }, { scope: "run" }),
    };
  },
});
export const { Given, BeforeRun, AfterRun } = root;

BeforeRun(() => trace("before-run"));
BeforeRun({ name: "open the cellar", tags: "@cellar" }, () => {
  trace("before-run:cellar");
  throw new Error("the cellar is locked");
});
AfterRun(({ app }) => trace("after-run:" + app.menu.drinks.length));

const busyFile = (): string => \`\${process.env.AUTOMETA_KIT_TRACE}.busy\`;

// With workers, waits until each of the three has started a scenario, so that each takes one file.
Given("every worker is busy", async () => {
  trace("step:busy");
  appendFileSync(busyFile(), \`\${process.pid}\\n\`);
  const seen = (): number => new Set(readFileSync(busyFile(), "utf8").split("\\n").filter(Boolean)).size;
  for (let waited = 0; waited < 300 && process.env.AUTOMETA_WORKERS !== "1" && seen() < 3; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
Given("the menu is read", ({ app }) => trace("step:menu:" + app.menu.drinks.join("+")));
Given("a drink is written on the menu", ({ app }) => void app.menu.drinks.push("flat white"));
Given("the till is opened", ({ app }) => void app.till);
Given("the cellar is entered", () => trace("step:cellar"));
`,
    "features/1-one.feature": runDataFeature("One", ["the menu cannot be written on", "a drink is written on the menu"]),
    "features/2-two.feature": runDataFeature("Two", ["the till cannot be opened", "the till is opened"]),
    "features/3-three.feature": runDataFeature("Three", ["the till cannot be opened either", "the till is opened"]),
    "features/4-cellar.feature": feature("@cellar\nFeature: Cellar", [["the cellar is visited", ["Given the cellar is entered"]]]),
    "features/5-vault.feature": feature("@cellar\nFeature: Vault", [["the vault is visited", ["Given the cellar is entered"]]]),
  },
  expect: {
    model: {
      features: {
        "features/1-one.feature": { node: "root", origin: "root" },
        "features/2-two.feature": { node: "root", origin: "root" },
        "features/3-three.feature": { node: "root", origin: "root" },
        "features/4-cellar.feature": { node: "root", origin: "root" },
        "features/5-vault.feature": { node: "root", origin: "root" },
      },
    },
    scenarios: [
      { file: "features/1-one.feature", title: "One reads the menu", status: "passed" },
      { file: "features/1-one.feature", title: "the menu cannot be written on", status: "failed" },
      { file: "features/2-two.feature", title: "Two reads the menu", status: "passed" },
      { file: "features/2-two.feature", title: "the till cannot be opened", status: "failed" },
      { file: "features/3-three.feature", title: "Three reads the menu", status: "passed" },
      { file: "features/3-three.feature", title: "the till cannot be opened either", status: "failed" },
      { file: "features/4-cellar.feature", title: "the cellar is visited", status: "failed" },
      { file: "features/5-vault.feature", title: "the vault is visited", status: "failed" },
    ],
    // Each fixture built once for the run, `BeforeRun` once, and `AfterRun` once with the value in hand.
    trace: [
      "after-run:2",
      "before-run",
      "before-run:cellar",
      "fixture-down:menu",
      "fixture:menu",
      "fixture:till",
      "step:busy",
      "step:busy",
      "step:busy",
      "step:menu:mocha+latte",
      "step:menu:mocha+latte",
      "step:menu:mocha+latte",
    ],
  },
};

/**
 * The scenarios the tag-filter projects share: four, tagged so a selection (`@smoke`) and an exclusion (`@wip`) disagree about
 * one of them. Every step traces its scenario, so the trace says which ones started.
 */
const TAGGED_SUITE = `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";

export const root = defineSuite({});
export const { Given } = root;

Given("the till is {word}", (state: string) => trace("step:" + state));
`;

const TAGGED_FEATURE = `Feature: Tagged

  @smoke
  Scenario: selected
    Given the till is selected

  @smoke @wip
  Scenario: selected and work in progress
    Given the till is selected-wip

  @wip
  Scenario: work in progress
    Given the till is wip

  @slow
  Scenario: slow
    Given the till is slow

  Scenario: untagged
    Given the till is untagged
`;

const taggedScenarios = (
  status: Readonly<Record<"selected" | "selected and work in progress" | "work in progress" | "slow" | "untagged", "passed" | "skipped">>
): ConformanceProject["expect"]["scenarios"] =>
  (Object.keys(status) as (keyof typeof status)[])
    .sort()
    .map((title) => ({ file: "features/tagged.feature", title, status: status[title] }));

const taggedTrace = (...ran: readonly string[]): readonly string[] => ran.map((name) => `step:${name}`).sort();

const taggedProject = (options: {
  readonly name: string;
  readonly summary: string;
  readonly test: string;
  readonly environments?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly status: Parameters<typeof taggedScenarios>[0];
  readonly ran: readonly string[];
}): ConformanceProject => ({
  name: options.name,
  group: "behaviour",
  summary: options.summary,
  files: {
    "support/trace.ts": TRACE,
    "autometa.config.ts": config(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: ${options.test},
  },${options.environments === undefined ? "" : `\n  environments: ${options.environments},`}
}`),
    "suite.ts": TAGGED_SUITE,
    "features/tagged.feature": TAGGED_FEATURE,
  },
  ...(options.env === undefined ? {} : { env: options.env }),
  expect: {
    model: { features: { "features/tagged.feature": { node: "root", origin: "root" } } },
    scenarios: taggedScenarios(options.status),
    trace: taggedTrace(...options.ran),
  },
});

/**
 * `test.exclude` is ANDed as `not (...)` with whichever selection wins. Here `AUTOMETA_TAGS=@smoke` selects, and the config
 * excludes `@wip`: the scenario that is both is not started, on every host.
 */
const tagExclude = taggedProject({
  name: "behaviour/tag-exclude",
  summary:
    "a selection (AUTOMETA_TAGS=@smoke) cannot drop test.exclude: a scenario that is @smoke and @wip is skipped, and one that is only @smoke runs.",
  test: `{ exclude: "@wip" }`,
  env: { AUTOMETA_TAGS: "@smoke" },
  status: {
    selected: "passed",
    "selected and work in progress": "skipped",
    "work in progress": "skipped",
    slow: "skipped",
    untagged: "skipped",
  },
  ran: ["selected"],
});

/** `AUTOMETA_NO_EXCLUDE=1` (what `autometa run --no-exclude` sets on a host) puts the excluded scenario back. */
const tagExcludeDropped = taggedProject({
  name: "behaviour/tag-exclude-dropped",
  summary: "with AUTOMETA_NO_EXCLUDE=1 the same selection runs the scenario test.exclude would have kept out.",
  test: `{ exclude: "@wip" }`,
  env: { AUTOMETA_TAGS: "@smoke", AUTOMETA_NO_EXCLUDE: "1" },
  status: {
    selected: "passed",
    "selected and work in progress": "passed",
    "work in progress": "skipped",
    slow: "skipped",
    untagged: "skipped",
  },
  ran: ["selected", "selected-wip"],
});

/** With nothing selected, an exclusion alone is `not (...)`; and a profile's `test.exclude` replaces the default's. */
const tagExcludeProfile = taggedProject({
  name: "behaviour/tag-exclude-profile",
  summary: "with no selection test.exclude alone keeps scenarios out, and the profile's test.exclude replaces the default's.",
  test: `{ exclude: "@wip" }`,
  environments: `{ local: { test: { exclude: "@slow or @smoke" } } }`,
  env: { AUTOMETA_ENVIRONMENT: "local" },
  status: {
    selected: "skipped",
    "selected and work in progress": "skipped",
    "work in progress": "passed",
    slow: "skipped",
    untagged: "passed",
  },
  ran: ["wip", "untagged"],
});

/** A tag expression with brackets, which the config used to refuse, selects as it does on the command line. */
const tagFilterBrackets = taggedProject({
  name: "behaviour/tag-filter-brackets",
  summary: "test.tagFilter takes an expression that starts with a bracket: (@smoke or @slow) and not @wip.",
  test: `{ tagFilter: "(@smoke or @slow) and not @wip" }`,
  status: {
    selected: "passed",
    "selected and work in progress": "skipped",
    "work in progress": "skipped",
    slow: "passed",
    untagged: "skipped",
  },
  ran: ["selected", "slow"],
});

/** Every fixture project, in the order the parity table lists them. */
export const conformanceProjects: readonly ConformanceProject[] = [
  namedConfig,
  profileDefault,
  profileEnvVar,
  supportRoot,
  scopedGroups,
  globalGroups,
  hoistedDirectory,
  singleEnvironment,
  equalRankTie,
  hookOrder,
  globalScopingHooks,
  teardownUnwindsSetup,
  treeWorld,
  treeRunScope,
  skipAndRequires,
  noSteps,
  statuses,
  retries,
  repeat,
  quarantine,
  quarantineStrict,
  projectRootHelpers,
  tagExclude,
  tagExcludeDropped,
  tagExcludeProfile,
  tagFilterBrackets,
];

/** The environment variable a host differential reads to choose its projects. */
export const CONFORMANCE_ENV = "AUTOMETA_CONFORMANCE";

/**
 * The projects a host differential drives. By default every conformance project. With
 * `AUTOMETA_CONFORMANCE=platform` only the projects marked `platformDelta`: the ones whose outcome can differ
 * by operating system (paths, discovery, environment), so a Windows runner proves the delta and leaves
 * the platform-neutral logic to Ubuntu. `full` is the same as unset. Any other value throws, so a typo
 * never silently runs the wrong set.
 */
export const selectConformanceProjects = (
  env: Readonly<Record<string, string | undefined>> = process.env
): readonly ConformanceProject[] => {
  const choice = env[CONFORMANCE_ENV]?.trim();
  if (choice === undefined || choice === "" || choice === "full") return conformanceProjects;
  if (choice === "platform") return conformanceProjects.filter((project) => project.platformDelta !== undefined);
  throw new Error(`${CONFORMANCE_ENV} must be "platform" or "full" (or unset), not "${choice}".`);
};

/**
 * The fixture projects that only the standalone runtime can run: the others have no feature of it (a worker count). A
 * host differential does not drive these; `run.standalone-workers.differential.test.ts` in `@autometa/cli` does.
 */
export const standaloneConformanceProjects: readonly ConformanceProject[] = [standaloneWorkers, standaloneRunData];
