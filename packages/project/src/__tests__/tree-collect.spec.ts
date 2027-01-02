import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { sharedState } from "@autometa/errors";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { AM2519, AM2523, AM2524, AM2525, AM2526, AM2531, AM2532 } from "../diagnostics";
import * as publicApi from "../index";
import * as pureApi from "../pure/core";
import { loadProject, resolveLoadedProject } from "../load";
import { planProject } from "../pure";
import {
  collectTreeDefinitions,
  isTreeProject,
  readTreeRegistry,
  resetTreeRegistry,
  type TreeNodeMeta,
  type TreeRegistry,
} from "../tree";
import { createScopeIndex } from "../pure/core";

import { linkWorkspacePackages } from "./workspace-links";

const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch, ["suite-tree"]);
  base = mkdtempSync(join(scratch, "tree-collect-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

afterEach(() => {
  resetTreeRegistry();
});

let counter = 0;
const project = (files: Readonly<Record<string, string>>): string => {
  counter += 1;
  const dir = join(base, `project-${counter}`);
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
};

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts", "groups/**/*.ts", "steps/**/*.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: { shop: { root: "groups/shop", modules: ["cart"] } },
    },
  },
});
`;

const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then, Before } = root;
`;

const load = (dir: string, extra: { definitions?: boolean } = {}) =>
  loadProject({ cwd: dir, env: { ...process.env, AUTOMETA_ENVIRONMENT: undefined }, definitions: true, ...extra });

describe("the suite tree's collector", () => {
  it("reads a tree from the files' registrations, with each step on the node that registered it", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": `${SUITE}
Given("the shop is open", () => {});
Before(() => {});
`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const cart = shop.module("cart", {});
`,
      "groups/shop/steps.ts": `import { shop, cart } from "./node";

shop.Given("a shopper arrives", () => {});
cart.When("the shopper adds {int} items", (count) => count);
cart.AfterStep({ tags: "@slow", order: 3 }, () => {});
`,
    });
    const loaded = await load(dir);
    const model = resolveLoadedProject(loaded);

    expect(Object.values(model.steps).map((step) => [step.node, step.keyword, step.expression.source, step.source.file])).toEqual([
      ["root", "Given", "the shop is open", "suite.ts"],
      ["shop", "Given", "a shopper arrives", "groups/shop/steps.ts"],
      ["shop/cart", "When", "the shopper adds {int} items", "groups/shop/steps.ts"],
    ]);
    expect(Object.values(model.hooks ?? {}).map((hook) => [hook.node, hook.kind, hook.tags, hook.order])).toEqual([
      ["root", "Before", [], undefined],
      ["shop/cart", "AfterStep", ["@slow"], 3],
    ]);
    expect(model.diagnostics).toEqual([]);
  });

  it("hands the collector what a node's package fixtures brought, by fixture, beside its matchers and facets", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": `import { defineFacet, defineMatcher, defineSuite, packageFixture } from "@autometa/suite-tree";

const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
const till = defineFacet(({ ensure }) => ({ takings: (amount: number) => ensure(amount).toBeGreaterThan(0) }));

export const root = defineSuite({
  fixtures() {
    return { till: packageFixture(() => 1, { assertions: { from: "@acme/till", matchers: { toBeEven }, facets: { till } } }) };
  },
});
export const { Given, When, Then, Before } = root;
`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const cart = shop.module("cart", {});
`,
    });
    const loaded = await load(dir);
    const nodes = (loaded.live as unknown as { tree: { nodes: ReadonlyMap<string, TreeNodeMeta> } }).tree.nodes;
    const rootOwn = nodes.get("root")?.own;
    expect(Object.keys(rootOwn?.matchers ?? {})).toEqual(["toBeEven"]);
    expect(Object.keys(rootOwn?.facets ?? {})).toEqual(["till"]);
    expect((rootOwn?.brought ?? []).map((entry) => [entry.fixture, entry.from, Object.keys(entry.matchers), Object.keys(entry.facets)])).toEqual([
      ["till", "@acme/till", ["toBeEven"], ["till"]],
    ]);
    // inherited by the nodes below, which brought nothing themselves
    expect(nodes.get("shop")?.own.brought).toEqual([]);
    expect(nodes.get("shop/cart")?.own.brought).toEqual([]);
  });

  it("compiles an expression against the parameter types of its node and the nodes above it", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": `import { defineParameterType, defineSuite } from "@autometa/suite-tree";

export const money = defineParameterType({ name: "money", regexp: /\\d+ dollars/, transformer: (text) => text });
export const root = defineSuite({ parameterTypes: [money] });
export const { Given } = root;
Given("a price of {money}", () => {});
`,
      "groups/shop/node.ts": `import { defineParameterType } from "@autometa/suite-tree";
import { root } from "../../suite";

export const size = defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text });
export const shop = root.group("shop", { parameterTypes: [size] });
shop.Given("a {size} basket costing {money}", () => {});
`,
      "features/home.feature": `Feature: Home
  Scenario: A price
    Given a price of 5 dollars
`,
      "groups/shop/basket.feature": `Feature: Basket
  Scenario: A basket
    Given a large basket costing 5 dollars
    And a price of 7 dollars
  Scenario: Not a size
    Given a huge basket costing 5 dollars
`,
    });
    const loaded = await load(dir);
    const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
    const status = (uri: string): unknown =>
      plan.scenarios.filter((scenario) => scenario.uri === uri).map((scenario) => scenario.steps.map((step) => step.status));
    expect(status("features/home.feature")).toEqual([["bound"]]);
    expect(status("groups/shop/basket.feature")).toEqual([["bound", "bound"], ["undefined"]]);
    // The live table gave the plan the nodes' own parameter types, so nothing was matched approximately.
    expect(plan.limits.join("\n")).not.toContain("matched approximately");
  });

  it("compiles a step another node's feature can see with the step's own node's parameter types (global scoping)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG.replace('stepScoping: "scoped"', 'stepScoping: "global"').replace(
        'groups: { shop: { root: "groups/shop", modules: ["cart"] } }',
        'groups: { shop: { root: "groups/shop", modules: ["a"] }, kiosk: { root: "groups/kiosk", modules: ["b"] } }'
      ),
      "suite.ts": SUITE,
      "groups/kiosk/node.ts": `import { defineParameterType } from "@autometa/suite-tree";
import { root } from "../../suite";

export const size = defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text });
export const kiosk = root.group("kiosk", { parameterTypes: [size] });
kiosk.Given("a {size} basket", () => {});
`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
`,
      "groups/shop/basket.feature": `Feature: Basket
  Scenario: Another group's step
    Given a large basket
`,
    });
    const loaded = await load(dir);
    const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
    expect(plan.scenarios.map((scenario) => scenario.steps.map((step) => step.status))).toEqual([["bound"]]);
  });

  it("offers a node's own steps before the ones it inherits, whichever registered first (global scoping)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG.replace('stepScoping: "scoped"', 'stepScoping: "global"').replace(
        'groups: { shop: { root: "groups/shop", modules: ["cart"] } }',
        'groups: { shop: { root: "groups/shop", modules: ["a"] } }'
      ),
      "suite.ts": `${SUITE}Given("a basket", () => {});\n`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
shop.Given("a basket", () => {});
`,
      "groups/shop/basket.feature": `Feature: Basket
  Scenario: The group's own step wins
    Given a basket
`,
    });
    const loaded = await load(dir);
    const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
    // The root's definition registered first, and still the group's feature binds to the group's.
    const model = resolveLoadedProject(loaded);
    const nodeOf = (id: string | undefined): string | undefined => (model.steps as Record<string, { node?: string }>)[id ?? ""]?.node;
    const bound = plan.scenarios[0]?.steps[0];
    expect(bound?.status).toBe("bound");
    expect(nodeOf(bound?.step)).toBe("shop");
    expect(nodeOf(plan.unused[0])).toBe("root");
    expect(plan.unused).toHaveLength(1);
  });

  it("keeps two loads that overlap in one process apart", async () => {
    const one = project({ "autometa.config.ts": CONFIG, "suite.ts": `${SUITE}Given("the first project", () => {});\n` });
    const two = project({ "autometa.config.ts": CONFIG, "suite.ts": `${SUITE}Given("the second project", () => {});\n` });
    const [first, second] = await Promise.all([load(one), load(two)]);
    expect(first.input.steps.map((step) => step.expression.source)).toEqual(["the first project"]);
    expect(second.input.steps.map((step) => step.expression.source)).toEqual(["the second project"]);
  });

  it("reports a node the config does not declare (AM2504) and leaves its steps out", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": `${SUITE}Given("the shop is open", () => {});\n`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const returns = shop.module("returns", {});
returns.Given("a return is requested", () => {});
export const kiosk = root.group("kiosk", {});
kiosk.Given("a kiosk is idle", () => {});
`,
    });
    const loaded = await load(dir);
    const model = resolveLoadedProject(loaded);
    expect(model.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.node])).toEqual([
      ["AM2504", "error", "shop/returns"],
      ["AM2504", "error", "kiosk"],
    ]);
    expect(model.diagnostics[0]?.message).toContain("modules.groups");
    expect(Object.values(model.steps).map((step) => step.expression.source)).toEqual(["the shop is open"]);
  });

  it("names the folder of a group the config does not declare, and suggests modules.discover (PF-11)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": `${SUITE}Given("the shop is open", () => {});\n`,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {});
`,
      "groups/counter/node.ts": `import { root } from "../../suite";

export const counter = root.group("counter", {});
counter.Given("the counter is open", () => {});
`,
    });
    const model = resolveLoadedProject(await load(dir));
    const message = model.diagnostics.find((diagnostic) => diagnostic.code === "AM2504")?.message ?? "";
    expect(message).toContain('group "counter"');
    expect(message).toContain("groups/counter");
    expect(message).toContain('modules.discover to the folder that holds the groups ("groups")');
    expect(message).toContain("modules.groups");
  });

  describe("nested modules (D-100 6.6)", () => {
    // Three levels: shop, shop/billing, shop/billing/refunds. The config declares the submodule under billing.
    const NESTED = CONFIG.replace('modules: ["cart"]', 'modules: ["cart", { name: "billing", submodules: [{ name: "refunds" }] }]');
    const NODES = `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const billing = shop.module("billing", {});
export const refunds = billing.module("refunds", {});
`;

    it("accepts a submodule three levels down that the config declares, and places a feature on it with the steps above it", async () => {
      const dir = project({
        "autometa.config.ts": NESTED,
        "suite.ts": `${SUITE}Given("the shop is open", () => {});\n`,
        "groups/shop/node.ts": NODES,
        "groups/shop/billing/refunds/steps.ts": `import { refunds } from "../../node";\n\nrefunds.Then("the refund is recorded", () => {});\n`,
        "groups/shop/billing/refunds/refund.feature": `Feature: Refunds
  Scenario: A refund
    Given the shop is open
    Then the refund is recorded
`,
      });
      const loaded = await load(dir);
      const model = resolveLoadedProject(loaded);
      expect(model.diagnostics).toEqual([]);
      expect(Object.values(model.steps).map((step) => [step.node, step.expression.source])).toEqual([
        ["root", "the shop is open"],
        ["shop/billing/refunds", "the refund is recorded"],
      ]);
      const plan = planProject(model, { live: loaded.live });
      const scenario = plan.scenarios.find((entry) => entry.uri === "groups/shop/billing/refunds/refund.feature");
      expect(scenario?.steps.map((step) => step.status)).toEqual(["bound", "bound"]);
      expect(plan.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    });

    it("runs the nearer of two steps with one text: a feature on the submodule gets its own, one on the module gets the module's", async () => {
      const dir = project({
        "autometa.config.ts": NESTED,
        "suite.ts": SUITE,
        "groups/shop/node.ts": NODES,
        "groups/shop/billing/steps.ts": `import { billing } from "../node";\n\nbilling.Then("the amount is shown", () => {});\n`,
        "groups/shop/billing/refunds/steps.ts": `import { refunds } from "../../node";\n\nrefunds.Then("the amount is shown", () => {});\n`,
        "groups/shop/billing/refunds/refund.feature": `Feature: Refunds
  Scenario: A refund
    Then the amount is shown
`,
        "groups/shop/billing/bill.feature": `Feature: Bills
  Scenario: A bill
    Then the amount is shown
`,
      });
      const loaded = await load(dir);
      const model = resolveLoadedProject(loaded);
      expect(model.diagnostics).toEqual([]);
      const plan = planProject(model, { live: loaded.live });
      const nodeOfStep = (uri: string) => {
        const step = plan.scenarios.find((entry) => entry.uri === uri)?.steps[0];
        expect(step?.status).toBe("bound");
        return model.steps[(step as { step: string }).step]?.node;
      };
      expect(nodeOfStep("groups/shop/billing/refunds/refund.feature")).toBe("shop/billing/refunds");
      expect(nodeOfStep("groups/shop/billing/bill.feature")).toBe("shop/billing");
      const refund = plan.scenarios.find((entry) => entry.uri === "groups/shop/billing/refunds/refund.feature")?.steps[0];
      expect(refund).toMatchObject({ status: "bound", shadows: [expect.any(String)] });
      expect(plan.diagnostics.filter((diagnostic) => diagnostic.code === "AM2102")).toEqual([]);
    });

    it("reports a submodule three levels down the config does not declare (AM2504), with its full path, and leaves its steps out", async () => {
      const dir = project({
        "autometa.config.ts": CONFIG.replace('modules: ["cart"]', 'modules: ["cart", { name: "billing", submodules: [{ name: "returns" }] }]'),
        "suite.ts": SUITE,
        "groups/shop/node.ts": NODES,
        "groups/shop/billing/refunds/steps.ts": `import { refunds } from "../../node";\n\nrefunds.Then("the refund is recorded", () => {});\n`,
      });
      const loaded = await load(dir);
      const model = resolveLoadedProject(loaded);
      expect(model.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.node])).toEqual([
        ["AM2504", "error", "shop/billing/refunds"],
      ]);
      expect(model.diagnostics[0]?.message).toContain('"shop/billing/refunds"');
      expect(Object.values(model.steps).map((step) => step.expression.source)).toEqual([]);
    });
  });

  it("reports a requires that names a requirement set the config lacks (AM2523), and accepts a list of keys and a defined set", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG.replace('    modules: {', '    env: { requirements: { open: "SHOP_OPEN" } },\n    modules: {').replace('modules: ["cart"]', 'modules: ["cart", "returns"]'),
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { e } from "@autometa/suite-tree";
import { root } from "../../suite";

export const shop = root.group("shop", { env: () => ({ SHOP_OPEN: e.string().optional() }), requires: "open" });
export const cart = shop.module("cart", { requires: ["SHOP_OPEN"] });
export const returns = shop.module("returns", { requires: "closed" });
`,
    });
    const loaded = await load(dir);
    const model = resolveLoadedProject(loaded);
    expect(model.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.node])).toEqual([
      ["AM2523", "error", "shop/returns"],
    ]);
    expect(model.diagnostics[0]?.message).toContain('"closed"');
    expect(model.diagnostics[0]?.message).toContain("env.requirements");
  });

  it("warns when a requirement set lists a key the node's env does not declare (AM2526), and not for a key it does", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG.replace('    modules: {', '    env: { requirements: { open: { allOf: ["SHOP_OPEN", "SHOP_OPNE"] } } },\n    modules: {'),
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { e } from "@autometa/suite-tree";
import { root } from "../../suite";

export const shop = root.group("shop", { env: () => ({ SHOP_OPEN: e.string().optional() }), requires: "open" });
`,
    });
    const loaded = await load(dir);
    const model = resolveLoadedProject(loaded);
    expect(model.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.node])).toEqual([
      ["AM2526", "warning", "shop"],
    ]);
    expect(model.diagnostics[0]?.message).toContain("SHOP_OPNE");
    expect(model.diagnostics[0]?.message).not.toContain("lists SHOP_OPEN,");
  });

  it("walks a nested allOf and anyOf for the keys it names (AM2526)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG.replace(
        "    modules: {",
        '    env: { requirements: { payments: { anyOf: ["CAFE_TOKEN", { allOf: ["CAFE_ISSUR", { anyOf: ["CAFE_SUBJECT", "CAFE_SUBJCT"] }] }] } } },\n    modules: {'
      ),
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { e } from "@autometa/suite-tree";
import { root } from "../../suite";

export const shop = root.group("shop", {
  env: () => ({ CAFE_TOKEN: e.string().optional(), CAFE_ISSUER: e.string().optional(), CAFE_SUBJECT: e.string().optional() }),
  requires: "payments",
});
`,
    });
    const loaded = await load(dir);
    const model = resolveLoadedProject(loaded);
    expect(model.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["AM2526", "AM2526"]);
    expect([AM2526, publicApi.AM2526, pureApi.AM2526]).toEqual(["AM2526", "AM2526", "AM2526"]);
    expect([AM2523, publicApi.AM2523, pureApi.AM2523]).toEqual(["AM2523", "AM2523", "AM2523"]);
    // The preflight reports a node whose env would fail under the run's own codes (D-118).
    expect([AM2524, publicApi.AM2524, pureApi.AM2524]).toEqual(["AM2524", "AM2524", "AM2524"]);
    expect([AM2525, publicApi.AM2525, pureApi.AM2525]).toEqual(["AM2525", "AM2525", "AM2525"]);
    expect(model.diagnostics[0]?.message).toContain("CAFE_ISSUR");
    expect(model.diagnostics[1]?.message).toContain("CAFE_SUBJCT");
  });

  it("warns when a fixture's text reads a name its own layer overrides (AM2519), and not for a later layer or the override itself", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG.replace('modules: ["cart"]', 'modules: ["returns", "exchanges"]'),
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {
  fixtures: ({ fixture }) => ({ http: fixture(() => "http") }),
});
export const returns = shop.module("returns", {
  fixtures: ({ override }) => ({
    http: override(({ http }) => http + "/returns"),
    repair: ({ http }) => http,
  }),
});
export const exchanges = shop.module("exchanges", {
  fixtures: ({ layers, override }) =>
    layers({ http: override(({ http }) => http + "/exchanges") }, { repair: ({ http }) => http }),
});
`,
    });
    const loaded = await load(dir);
    const model = resolveLoadedProject(loaded);
    expect([AM2519, publicApi.AM2519, pureApi.AM2519]).toEqual(["AM2519", "AM2519", "AM2519"]);
    const warnings = model.diagnostics.filter((diagnostic) => diagnostic.code === AM2519);
    expect(warnings.map((diagnostic) => [diagnostic.severity, diagnostic.node])).toEqual([["warning", "shop/returns"]]);
    expect(warnings[0]?.message).toContain('The fixture "repair" of "shop/returns" seems to read "http"');
    expect(warnings[0]?.message).toContain("Move");
  });

  it("warns when a process hook's text appears to read a narrower fixture (AM2531), naming the node, the hook, the fixture and both scopes", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {
  fixtures: ({ fixture }) => ({ till: fixture(() => "till") }),
});
export const { BeforeRun, BeforeAll } = shop;
BeforeRun(({ app }) => app.till);
BeforeAll(({ app }) => app.till);
`,
    });
    const model = resolveLoadedProject(await load(dir));
    expect([AM2531, publicApi.AM2531, pureApi.AM2531]).toEqual(["AM2531", "AM2531", "AM2531"]);
    const warnings = model.diagnostics.filter((diagnostic) => diagnostic.code === AM2531);
    expect(warnings.map((diagnostic) => [diagnostic.severity, diagnostic.node])).toEqual([
      ["warning", "shop"],
      ["warning", "shop"],
    ]);
    expect(warnings[0]?.message).toContain(
      'The BeforeRun hook of "shop" (run-scoped) appears to read the fixture "till", which is scenario-scoped.'
    );
    expect(warnings[1]?.message).toContain(
      'The BeforeAll hook of "shop" (worker-scoped) appears to read the fixture "till", which is scenario-scoped.'
    );
  });

  it("warns when a worker fixture's text names a scenario fixture of an earlier layer (AM2531)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {
  fixtures: ({ fixture, layers }) =>
    layers(
      { till: fixture(() => "till") },
      { menu: fixture(({ app }) => "menu of " + app.till, { scope: "worker" }) }
    ),
});
`,
    });
    const model = resolveLoadedProject(await load(dir));
    const warnings = model.diagnostics.filter((diagnostic) => diagnostic.code === AM2531);
    expect(warnings.map((diagnostic) => [diagnostic.severity, diagnostic.node])).toEqual([["warning", "shop"]]);
    expect(warnings[0]?.message).toContain(
      'The fixture "menu" of "shop" (worker-scoped) appears to read the fixture "till", which is scenario-scoped.'
    );
    expect(warnings[0]?.message).toContain("fails with AM2513 when it runs");
  });

  it("warns when a vu fixture and a feature fixture read each other's scope, saying why (AM2531)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {
  fixtures: ({ fixture, layers }) =>
    layers(
      { session: fixture(() => "session", { scope: "vu" }), board: fixture(() => "board", { scope: "feature" }) },
      {
        cart: fixture(({ app }) => "cart of " + app.board, { scope: "vu" }),
        sign: fixture(({ app }) => "sign for " + app.session, { scope: "feature" }),
      }
    ),
});
`,
    });
    const model = resolveLoadedProject(await load(dir));
    const messages = model.diagnostics.filter((diagnostic) => diagnostic.code === AM2531).map((diagnostic) => diagnostic.message);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('"cart" of "shop" (vu-scoped) appears to read the fixture "board", which is feature-scoped.');
    expect(messages[1]).toContain('"sign" of "shop" (feature-scoped) appears to read the fixture "session", which is vu-scoped.');
    expect(messages[1]).toContain("A feature-scoped fixture is shared by every virtual user");
  });

  it("does not warn for a fixture or hook that reads a fixture of its own scope or a wider one (AM2531)", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { root } from "../../suite";

export const shop = root.group("shop", {
  fixtures: ({ fixture, layers }) =>
    layers(
      { clock: fixture(() => "clock", { scope: "run" }), db: fixture(() => "db", { scope: "worker" }) },
      {
        cache: fixture(({ app }) => "cache of " + app.db, { scope: "worker" }),
        order: ({ app }) => "order of " + app.cache + " at " + app.clock,
      }
    ),
});
export const { BeforeRun } = shop;
BeforeRun(({ app }) => app.clock);
`,
    });
    const model = resolveLoadedProject(await load(dir));
    expect(model.diagnostics.filter((diagnostic) => diagnostic.code === AM2531)).toEqual([]);
  });

  describe("step packs", () => {
    const PACK = `import { defineStepPack, slot } from "@autometa/suite-tree";

export const orderSteps = defineStepPack("order-steps", { state: { order: slot<string>() } }, ({ Given, Then, state }) => {
  Given("an order for {word}", (drink) => state.order.set(drink));
  Then("the order is kept", () => state.order.get());
  Then("a step no feature uses", () => {});
});
`;
    const withPack = (extra: Record<string, string> = {}): string =>
      project({
        "autometa.config.ts": CONFIG,
        "suite.ts": SUITE,
        "packs/order-steps.ts": PACK,
        "groups/shop/node.ts": `import { root } from "../../suite";
import { orderSteps } from "../../packs/order-steps";

export const shop = root.group("shop", { use: [orderSteps] });
export const cart = shop.module("cart", {});
`,
        "groups/shop/cart/order.feature": `Feature: Orders
  Scenario: A pack's steps
    Given an order for latte
    Then the order is kept
`,
        ...extra,
      });

    it("reads a pack's steps as steps of the node it is attached to, named for the pack, with the pack's own source", async () => {
      const loaded = await load(withPack());
      const model = resolveLoadedProject(loaded);
      expect(Object.values(model.steps).map((step) => [step.node, step.keyword, step.expression.source, step.pack, step.source.file])).toEqual([
        ["shop", "Given", "an order for {word}", "order-steps", "packs/order-steps.ts"],
        ["shop", "Then", "the order is kept", "order-steps", "packs/order-steps.ts"],
        ["shop", "Then", "a step no feature uses", "order-steps", "packs/order-steps.ts"],
      ]);
      expect(model.diagnostics).toEqual([]);
    });

    it("binds a feature of the node's module to the pack's steps, and does not report the unused ones", async () => {
      const loaded = await load(withPack());
      const model = resolveLoadedProject(loaded);
      const plan = planProject(model, { live: loaded.live });
      expect(plan.scenarios[0]?.steps.map((step) => step.status)).toEqual(["bound", "bound"]);
      expect(plan.unused).toEqual([]);
      expect(plan.diagnostics.filter((diagnostic) => diagnostic.severity !== "info")).toEqual([]);
    });

    it("does not show a pack's steps to a node outside it", async () => {
      const loaded = await load(
        withPack({
          "groups/bar/node.ts": `import { root } from "../../suite";\nexport const bar = root.group("bar", {});\nexport const stool = bar.module("stool", {});\n`,
          "groups/bar/bar.feature": `Feature: Bar\n  Scenario: Not here\n    Given an order for latte\n`,
          "autometa.config.ts": CONFIG.replace(
            'groups: { shop: { root: "groups/shop", modules: ["cart"] } }',
            'groups: { shop: { root: "groups/shop", modules: ["cart"] }, bar: { root: "groups/bar", modules: ["stool"] } }'
          ),
        })
      );
      const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
      const bar = plan.scenarios.find((scenario) => scenario.uri === "groups/bar/bar.feature");
      expect(bar?.steps.map((step) => step.status)).toEqual(["out-of-scope"]);
    });

    it("reports a pack step and a node step with one text on one node as a duplicate (AM2107), naming the pack", async () => {
      const loaded = await load(
        withPack({
          "groups/shop/steps.ts": `import { shop } from "./node";\nshop.Given("an order for {word}", () => {});\n`,
        })
      );
      const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
      const duplicate = plan.diagnostics.find((diagnostic) => diagnostic.code === "AM2107");
      expect(duplicate?.message).toContain("is defined 2 times on");
      expect(duplicate?.message).toContain("from the step pack order-steps");
      expect(plan.scenarios[0]?.steps[0]?.status).toBe("ambiguous");
      // The ambiguity at the use names the pack too, beside the node's own step.
      const ambiguous = plan.diagnostics.find((diagnostic) => diagnostic.code === "AM2102");
      expect(ambiguous?.message).toContain("(from the step pack order-steps)");
      expect(ambiguous?.message).toContain("groups/shop/steps.ts");
    });

    it("lets a node below take over a text the pack gives it, as it can any inherited step", async () => {
      const loaded = await load(
        withPack({
          "groups/shop/cart/steps.ts": `import { cart } from "../node";\ncart.Given("an order for {word}", () => {});\n`,
        })
      );
      const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
      expect(plan.diagnostics.filter((diagnostic) => diagnostic.code === "AM2107")).toEqual([]);
      const first = plan.scenarios[0]?.steps[0];
      expect(first?.status).toBe("bound");
    });

    it("attaches a pack on every node that lists it: the group's copy and its module's, and the nearer one wins", async () => {
      const loaded = await load(
        withPack({
          "groups/shop/node.ts": `import { root } from "../../suite";
import { orderSteps } from "../../packs/order-steps";

export const shop = root.group("shop", { use: [orderSteps] });
export const cart = shop.module("cart", { use: [orderSteps] });
`,
        })
      );
      const model = resolveLoadedProject(loaded);
      const copies = Object.values(model.steps).filter((step) => step.pack === "order-steps");
      expect(copies.map((step) => step.node).sort()).toEqual(["shop", "shop", "shop", "shop/cart", "shop/cart", "shop/cart"]);
      expect(model.diagnostics).toEqual([]);
      const plan = planProject(model, { live: loaded.live });
      expect(plan.scenarios[0]?.steps.map((step) => step.status)).toEqual(["bound", "bound"]);
      expect(plan.diagnostics.filter((diagnostic) => diagnostic.severity !== "info")).toEqual([]);
    });
  });

  it("loads the same project again in one process without doubling its steps", async () => {
    const dir = project({
      "autometa.config.ts": CONFIG,
      "suite.ts": `${SUITE}Given("the shop is open", () => {});\n`,
    });
    const first = await load(dir);
    const second = await load(dir);
    expect(second.input.steps).toHaveLength(1);
    expect(second.input.steps).toEqual(first.input.steps);
  });

  it("sees no tree in a project that never touched the suite tree, and in a static load", async () => {
    const dir = project({ "autometa.config.ts": CONFIG, "suite.ts": `${SUITE}Given("the shop is open", () => {});\n` });
    const stale = await load(dir);
    expect(stale.input.steps).toHaveLength(1);

    const empty = project({ "autometa.config.ts": CONFIG });
    const loaded = await load(empty);
    expect(loaded.input.steps).toEqual([]);
    expect(isTreeProject(readTreeRegistry())).toBe(false);

    const withTree = project({ "autometa.config.ts": CONFIG, "suite.ts": `${SUITE}Given("the shop is open", () => {});\n` });
    const statics = await load(withTree, { definitions: false });
    expect(statics.live).toBeUndefined();
    expect(statics.input.steps).toEqual([]);
  });
});

describe("collectTreeDefinitions", () => {
  const index = createScopeIndex({
    roots: { features: ["features"] },
    modules: { stepScoping: "scoped", groups: { shop: { root: "groups/shop", modules: ["cart"] } } },
  });
  const noOwn = { parameterTypes: [], tableTypes: [], docStringTypes: [], matchers: {}, facets: {}, assertionMode: "hard" as const };
  const rootMeta = { kind: "root" as const, name: "root", path: "root", parent: undefined, own: noOwn };
  const registry = (extra: Partial<TreeRegistry> = {}): TreeRegistry => ({
    nodes: new Map([["root", rootMeta]]),
    registrations: [],
    ...extra,
  });

  it("reads the registry from the shared state the suite tree keeps, and nothing else", () => {
    const state = sharedState<TreeRegistry>("@autometa/suite-tree/registry", 2, "@autometa/suite-tree");
    const saved = state.read();
    try {
      state.clear();
      expect(readTreeRegistry()).toBeUndefined();
      const kept = registry();
      state.set(kept);
      expect(readTreeRegistry()).toBe(kept);
      expect(isTreeProject(undefined)).toBe(false);
      resetTreeRegistry();
      expect(kept.nodes.size).toBe(0);
    } finally {
      if (saved === undefined) {
        state.clear();
      } else {
        state.set(saved);
      }
    }
  });

  it("gives a step with no call site an empty source, and keeps registration order for ids", () => {
    const step = (expression: string) => ({
      kind: "step" as const,
      node: "root",
      keyword: "Given" as const,
      expression,
      options: {},
      handler: () => undefined,
      source: undefined,
    });
    const live = collectTreeDefinitions(registry({ registrations: [step("a"), step("a"), step("b")] }), {
      root: "/work",
      index,
    });
    expect(live.steps.map((input) => [input.node, input.source])).toEqual([["root", {}], ["root", {}], ["root", {}]]);
    const ids = live.tree.stepDefinitions.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(3);
    expect(live.nodeOf.get(ids[0] as string)).toBe("root");
  });
});

describe("a config group or module with no node (AM2532)", () => {
  // The config declares two groups, each with a module and (for shop) a submodule. The tree declares what each test needs.
  const GROUPS_CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/*.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: {
        shop: { root: "groups/shop", modules: ["cart", { name: "returns", submodules: ["late"] }] },
        shipping: { root: "groups/shipping", modules: ["tracking"] },
      },
    },
  },
});
`;
  const SHOP_NODE = `import { root } from "../../suite";

export const shop = root.group("shop", {});
export const returns = shop.module("returns", {});
`;
  const SHIPPING_FEATURE = "Feature: Parcels\n  Scenario: A parcel is tracked\n    Given the shop is open\n";
  const SHOP_FEATURE = "Feature: Carts\n  Scenario: A cart is kept\n    Given the shop is open\n";
  const LATE_FEATURE = "Feature: Late returns\n  Scenario: A late return is taken\n    Given the shop is open\n";

  const warnings = (model: ReturnType<typeof resolveLoadedProject>) => model.diagnostics.filter((diagnostic) => diagnostic.code === AM2532);

  it("warns (AM2532) when a selected feature runs on a module with no node, naming the node it runs on instead and both fixes", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "suite.ts": SUITE,
      "groups/shipping/tracking/tracking.feature": SHIPPING_FEATURE,
    });
    expect([AM2532, publicApi.AM2532, pureApi.AM2532]).toEqual(["AM2532", "AM2532", "AM2532"]);
    const found = warnings(resolveLoadedProject(await load(dir)));
    expect(found.map((diagnostic) => [diagnostic.severity, diagnostic.node, diagnostic.uri])).toEqual([
      ["warning", "shipping/tracking", "groups/shipping/tracking/tracking.feature"],
    ]);
    const message = found[0]?.message ?? "";
    // The group has no node either, so the feature runs on the root: the nearest ancestor with one.
    expect(message).toContain('The config declares module "shipping/tracking"');
    expect(message).toContain('so it runs on "root" instead');
    expect(message).toContain('root.group("shipping")');
    expect(message).toContain('.module("tracking")');
    expect(message).toContain("roots.steps");
  });

  it("names the group when the warning is for a group with no node", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "suite.ts": SUITE,
      "groups/shipping/parcels.feature": SHIPPING_FEATURE,
    });
    const found = warnings(resolveLoadedProject(await load(dir)));
    expect(found.map((diagnostic) => [diagnostic.node, diagnostic.message.includes('declares group "shipping"')])).toEqual([["shipping", true]]);
    expect(found[0]?.message).toContain('root.group("shipping")');
  });

  it("falls back to the declared module for a submodule with no node, at depth three", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": SHOP_NODE,
      "groups/shop/returns/late/late.feature": LATE_FEATURE,
    });
    const found = warnings(resolveLoadedProject(await load(dir)));
    expect(found.map((diagnostic) => diagnostic.node)).toEqual(["shop/returns/late"]);
    expect(found[0]?.message).toContain('so it runs on "shop/returns" instead');
    expect(found[0]?.message).toContain('root.group("shop").module("returns").module("late")');
  });

  it("falls back to the declared group for a module with no node under a declared group", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": SHOP_NODE,
      "groups/shop/cart/cart.feature": SHOP_FEATURE,
    });
    const found = warnings(resolveLoadedProject(await load(dir)));
    expect(found.map((diagnostic) => diagnostic.node)).toEqual(["shop/cart"]);
    expect(found[0]?.message).toContain('so it runs on "shop" instead');
  });

  it("does not warn when the group and module nodes a feature runs on are declared", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": SHOP_NODE,
      "groups/shop/returns/returns.feature": LATE_FEATURE,
      "groups/shipping/node.ts": `import { root } from "../../suite";\n\nexport const shipping = root.group("shipping", {});\nexport const tracking = shipping.module("tracking", {});\n`,
      "groups/shipping/tracking/tracking.feature": SHIPPING_FEATURE,
    });
    expect(warnings(resolveLoadedProject(await load(dir)))).toEqual([]);
  });

  it("does not warn for a node with no selected feature, so a -g or -m run that skips it stays quiet", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": SHOP_NODE,
      "groups/shop/cart/cart.feature": SHOP_FEATURE,
      "groups/shipping/tracking/tracking.feature": SHIPPING_FEATURE,
    });
    const loaded = await load(dir);
    // Without a selection both features run, and both nodes are warned about.
    expect(warnings(resolveLoadedProject(loaded)).map((diagnostic) => diagnostic.node)).toEqual(["shop/cart", "shipping/tracking"]);
    // `-g shop` leaves the shipping feature out, so its node is quiet; the shop node's own feature is still warned about.
    expect(warnings(resolveLoadedProject(loaded, { groups: ["shop"] })).map((diagnostic) => diagnostic.node)).toEqual(["shop/cart"]);
    // `-g shipping` is the other way round.
    expect(warnings(resolveLoadedProject(loaded, { groups: ["shipping"] })).map((diagnostic) => diagnostic.node)).toEqual(["shipping/tracking"]);
  });

  it("is not raised for a module discovered from a folder with no node file, and is when the folder has one", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG.replace(/groups: \{\n[\s\S]*?\n {6}\},\n/u, 'discover: "groups",\n'),
      "suite.ts": SUITE,
      "groups/shop/node.ts": SHOP_NODE,
      "groups/shop/cart/cart.feature": SHOP_FEATURE,
      // A node file that declares nothing for its folder: it is there, so the missing node is still worth saying.
      "groups/shop/gifts/node.ts": "export {};\n",
      "groups/shop/gifts/gifts.feature": SHOP_FEATURE.replace("Carts", "Gifts"),
    });
    const model = resolveLoadedProject(await load(dir));
    expect(model.features.map((feature) => feature.node).sort()).toEqual(["shop/cart", "shop/gifts"]);
    expect(warnings(model).map((diagnostic) => diagnostic.node)).toEqual(["shop/gifts"]);
  });

  it("is not raised for a project loaded without the suite tree, which has no tree nodes to compare", async () => {
    const dir = project({
      "autometa.config.ts": GROUPS_CONFIG,
      "groups/shipping/tracking/tracking.feature": SHIPPING_FEATURE,
    });
    const model = resolveLoadedProject(await load(dir));
    expect(warnings(model)).toEqual([]);
  });
});

describe("a RegExp step (D-100 1.2)", () => {
  const withShop = (steps: string, features: Readonly<Record<string, string>> = {}) =>
    project({
      "autometa.config.ts": CONFIG,
      "suite.ts": SUITE,
      "groups/shop/node.ts": `import { root } from "../../suite";\n\nexport const shop = root.group("shop", {});\n`,
      "groups/shop/steps.ts": `import { shop } from "./node";\n\n${steps}\n`,
      ...features,
    });

  it("is recorded as a regexp expression, with its source and flags, on the node that registered it", async () => {
    const loaded = await load(withShop("shop.Given(/^a shopper (\\w+)$/i, () => {});"));
    const model = resolveLoadedProject(loaded);
    expect(Object.values(model.steps).map((step) => [step.node, step.keyword, step.expression])).toEqual([
      ["shop", "Given", { kind: "regexp", source: "^a shopper (\\w+)$", flags: "i", groups: "strings" }],
    ]);
  });

  it("binds a feature step to a RegExp step, and a text step beside it is a different expression", async () => {
    const loaded = await load(
      withShop("shop.Given(/^a shopper (\\w+)$/, () => {});\nshop.When(\"the shopper adds {int} items\", () => {});", {
        "groups/shop/basket.feature": "Feature: Basket\n  Scenario: A basket\n    Given a shopper ada\n    When the shopper adds 2 items\n",
      })
    );
    const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
    expect(plan.scenarios[0]?.steps.map((step) => step.status)).toEqual(["bound", "bound"]);
    expect(plan.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  it("is planned as bound when its group also matches two parameter types' pattern, as a run matches it (Codex P2)", async () => {
    const shared = `import { defineParameterType, defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({
  parameterTypes: [
    defineParameterType({ name: "code", regexp: /[A-Z]+/, transformer: (text: string) => text }),
    defineParameterType({ name: "label", regexp: /[A-Z]+/, transformer: (text: string) => text }),
  ],
});
`;
    const loaded = await load(
      project({
        "autometa.config.ts": CONFIG,
        "suite.ts": shared,
        "groups/shop/node.ts": `import { root } from "../../suite";\n\nexport const shop = root.group("shop", {});\n`,
        "groups/shop/steps.ts": `import { shop } from "./node";\n\nshop.Given(/^item ([A-Z]+)$/, () => {});\n`,
        "groups/shop/basket.feature": "Feature: Basket\n  Scenario: A basket\n    Given item ABC\n",
      })
    );
    const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
    expect(plan.scenarios[0]?.steps.map((step) => step.status)).toEqual(["bound"]);
    expect(plan.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
  });

  it("is ambiguous with an expression that matches the same text on its node (AM2102), and is shown as /source/flags", async () => {
    const loaded = await load(
      withShop('shop.Given(/^a shopper (\\w+)$/i, () => {});\nshop.Given("a shopper {word}", () => {});', {
        "groups/shop/basket.feature": "Feature: Basket\n  Scenario: A basket\n    Given a shopper ada\n",
      })
    );
    const plan = planProject(resolveLoadedProject(loaded), { live: loaded.live });
    expect(plan.scenarios[0]?.steps[0]?.status).toBe("ambiguous");
    const ambiguous = plan.diagnostics.find((diagnostic) => diagnostic.code === "AM2102");
    expect(ambiguous?.message).toContain("/^a shopper (\\w+)$/i");
    expect(ambiguous?.message).toContain('"a shopper {word}"');
  });
});
