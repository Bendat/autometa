import { describe, expect, it } from "vitest";

import {
  AM1201,
  AM1202,
  AM1203,
  createScopeIndex,
  isVisible,
  nodeForFeature,
  nodeForFile,
  nodeIdOf,
  nodeRank,
  orderByRank,
  parseScopeTag,
  selectNodes,
  visibleSteps,
  type ScopeConfigInput,
} from "../pure";

const config: ScopeConfigInput = {
  roots: { features: ["features/**/*.feature", "src"] },
  modules: {
    stepScoping: "scoped",
    groups: {
      "admin-api": {
        root: "src/groups/admin-api",
        modules: ["contract-repair", { name: "billing", submodules: ["invoices"] }],
      },
      shop: { root: "src/groups/shop", modules: ["cart"] },
    },
  },
};
const index = createScopeIndex(config);

describe("file to node", () => {
  it.each([
    ["src/groups/admin-api/contract-repair/steps/a.ts", "admin-api/contract-repair"],
    ["src/groups/admin-api/billing/invoices/a.ts", "admin-api/billing/invoices"],
    ["src/groups/admin-api/billing/a.ts", "admin-api/billing"],
    ["src/groups/admin-api/a.ts", "admin-api"],
    ["src/groups/admin-api", "admin-api"],
    ["src/groups/shop/cart/a.ts", "shop/cart"],
    ["src/groups/admin-api-extra/a.ts", "root"],
    ["src/steps/a.ts", "root"],
    ["node:internal/x", "root"],
  ])("%s belongs to %s", (file, expected) => {
    expect(nodeIdOf(nodeForFile(index, file))).toBe(expected);
  });

  it("matches the deepest module path", () => {
    expect(nodeForFile(index, "src/groups/admin-api/billing/invoices/x.ts")).toEqual({
      kind: "module",
      group: "admin-api",
      modulePath: ["billing", "invoices"],
    });
  });
});

describe("@scope tags", () => {
  it.each([
    [["@scope(admin-api)"], { group: "admin-api" }],
    [["@scope(admin-api:contract-repair)"], { group: "admin-api", modulePath: ["contract-repair"] }],
    [["@scope:admin-api"], { group: "admin-api" }],
    [["@scope=admin-api/billing/invoices"], { group: "admin-api", modulePath: ["billing", "invoices"] }],
    [["@smoke", "@scope(shop)", "@scope(admin-api)"], { group: "shop" }],
    [["@scoped", "@scoping(x)"], undefined],
    [[], undefined],
  ])("%j", (tags, expected) => {
    expect(parseScopeTag(tags)).toEqual(expected);
  });
});

describe("feature to node", () => {
  it("uses the path rule and records it", () => {
    const placed = nodeForFeature(index, { uri: "src/groups/shop/cart/a.feature" });
    expect(nodeIdOf(placed.node)).toBe("shop/cart");
    expect(placed.origin).toBe("path");
  });

  it("leaves a hoisted feature on the root in tag mode", () => {
    const placed = nodeForFeature(index, { uri: "features/shop/a.feature" });
    expect(placed).toMatchObject({ node: { kind: "root" }, origin: "root", diagnostics: [] });
  });

  it("lets a @scope tag move a hoisted feature, and records that", () => {
    const placed = nodeForFeature(index, { uri: "features/a.feature", tags: ["@scope(shop:cart)"] });
    expect(nodeIdOf(placed.node)).toBe("shop/cart");
    expect(placed.origin).toBe("scope-tag");
  });

  it("keeps the module the path gave when the tag only names its group", () => {
    const placed = nodeForFeature(index, {
      uri: "src/groups/shop/cart/a.feature",
      tags: ["@scope(shop)"],
    });
    expect(nodeIdOf(placed.node)).toBe("shop/cart");
    expect(placed.origin).toBe("path");
  });

  describe("directory mode", () => {
    const directory = (strict: boolean) =>
      createScopeIndex({
        ...config,
        modules: { ...config.modules, hoistedFeatures: { scope: "directory", strict } },
      });

    it("reads the group and module from the folders below a features root", () => {
      const placed = nodeForFeature(directory(true), { uri: "features/admin-api/billing/invoices/a.feature" });
      expect(nodeIdOf(placed.node)).toBe("admin-api/billing/invoices");
      expect(placed.origin).toBe("hoisted-directory");
    });

    it("reports an undeclared group as AM2108 in strict mode", () => {
      const placed = nodeForFeature(directory(true), { uri: "features/ghost/a.feature" });
      expect(placed.diagnostics).toHaveLength(1);
      expect(placed.diagnostics[0]).toMatchObject({ code: "AM2108", severity: "error", uri: "features/ghost/a.feature" });
      expect(placed.node).toEqual({ kind: "root" });
    });

    it("reports an undeclared module as AM2108 in strict mode and uses the group", () => {
      const placed = nodeForFeature(directory(true), { uri: "features/shop/wishlist/a.feature" });
      expect(placed.diagnostics[0]?.message).toContain('implies module "shop:wishlist"');
      expect(placed.node).toEqual({ kind: "group", group: "shop" });
    });

    it("says nothing in lenient mode", () => {
      const placed = nodeForFeature(directory(false), { uri: "features/ghost/a.feature" });
      expect(placed).toMatchObject({ node: { kind: "root" }, origin: "root", diagnostics: [] });
    });
  });
});

describe("visibility and ranking", () => {
  const root = { kind: "root" } as const;
  const shop = { kind: "group", group: "shop" } as const;
  const cart = { kind: "module", group: "shop", modulePath: ["cart"] } as const;
  const api = { kind: "group", group: "admin-api" } as const;
  const invoices = { kind: "module", group: "admin-api", modulePath: ["billing", "invoices"] } as const;
  const billing = { kind: "module", group: "admin-api", modulePath: ["billing"] } as const;

  it("shows a root feature only root steps", () => {
    expect(isVisible(root, root)).toBe(true);
    expect(isVisible(shop, root)).toBe(false);
    expect(isVisible(cart, root)).toBe(false);
  });

  it("shows a group feature root steps and its own group's", () => {
    expect(isVisible(root, shop)).toBe(true);
    expect(isVisible(shop, shop)).toBe(true);
    expect(isVisible(api, shop)).toBe(false);
    expect(isVisible(cart, shop)).toBe(false);
  });

  it("shows a module feature root, group and every module on its path", () => {
    expect(isVisible(root, invoices)).toBe(true);
    expect(isVisible(api, invoices)).toBe(true);
    expect(isVisible(billing, invoices)).toBe(true);
    expect(isVisible(invoices, invoices)).toBe(true);
    expect(isVisible(invoices, billing)).toBe(false);
    expect(isVisible(shop, invoices)).toBe(false);
    expect(isVisible(cart, invoices)).toBe(false);
  });

  it("ranks module over group over root, deeper modules first", () => {
    expect(nodeRank(root)).toBeLessThan(nodeRank(api));
    expect(nodeRank(api)).toBeLessThan(nodeRank(billing));
    expect(nodeRank(billing)).toBeLessThan(nodeRank(invoices));
  });

  it("keeps the input order between equal ranks, however the ids compare as strings", () => {
    const items = [
      { id: "step-10", rank: 1 },
      { id: "step-9", rank: 1 },
      { id: "step-2", rank: 5 },
      { id: "step-1", rank: 1 },
    ];
    expect(orderByRank(items, (item) => item.rank).map((item) => item.id)).toEqual([
      "step-2",
      "step-10",
      "step-9",
      "step-1",
    ]);
  });

  it("filters and ranks steps by file, and returns every step when scoping is global", () => {
    const steps = [
      { file: "src/steps/root.ts" },
      { file: "src/groups/shop/g.ts" },
      { file: "src/groups/shop/cart/c.ts" },
      { file: "src/groups/admin-api/x.ts" },
      {},
    ];
    const fileOf = (step: { file?: string }) => step.file;
    expect(visibleSteps(index, steps, cart, fileOf)).toEqual([steps[2], steps[1], steps[0], steps[4]]);
    const global = createScopeIndex({ ...config, modules: { ...config.modules, stepScoping: "global" } });
    expect(visibleSteps(global, steps, cart, fileOf)).toEqual(steps);
  });
});

describe("selectNodes", () => {
  const ids = (request: Parameters<typeof selectNodes>[1]) =>
    Array.from(selectNodes(index, request).selected).sort();

  it("selects everything when nothing is asked for", () => {
    const selection = selectNodes(index, {});
    expect(selection.active).toBe(false);
    expect(ids({})).toEqual([
      "admin-api",
      "admin-api/billing",
      "admin-api/billing/invoices",
      "admin-api/contract-repair",
      "root",
      "shop",
      "shop/cart",
    ]);
  });

  it("selects a group and its modules with -g, and leaves the root out", () => {
    expect(ids({ groups: ["shop"] })).toEqual(["shop", "shop/cart"]);
  });

  it("selects a module and its submodules with -m, in every spelling", () => {
    const expected = ["admin-api/billing", "admin-api/billing/invoices"];
    expect(ids({ modules: ["admin-api/billing"] })).toEqual(expected);
    expect(ids({ modules: ["admin-api:billing"] })).toEqual(expected);
    expect(ids({ modules: ["billing"] })).toEqual(expected);
  });

  it("lets -g narrow where -m looks", () => {
    expect(ids({ groups: ["shop"], modules: ["cart"] })).toEqual(["shop/cart"]);
    const narrowed = selectNodes(index, { groups: ["shop"], modules: ["billing"] });
    expect(narrowed.diagnostics.map((d) => d.code)).toEqual([AM1202]);
  });

  it("reports an unknown group as AM1201", () => {
    const selection = selectNodes(index, { groups: ["ghost", "shop"] });
    expect(selection.diagnostics.map((d) => d.code)).toEqual([AM1201]);
    expect(selection.diagnostics[0]?.message).toContain("Available groups: admin-api, shop");
    expect(Array.from(selection.selected).sort()).toEqual(["shop", "shop/cart"]);
  });

  it("reports an unknown module as AM1202 with the available ids", () => {
    const selection = selectNodes(index, { modules: ["nope", "admin-api/ghost"] });
    expect(selection.diagnostics.map((d) => d.code)).toEqual([AM1202, AM1202]);
    expect(selection.diagnostics[0]?.message).toContain("admin-api/contract-repair");
  });

  it("reports an ambiguous suffix as AM1203 with its candidates", () => {
    const twin = createScopeIndex({
      modules: {
        groups: {
          a: { root: "a", modules: ["orders"] },
          b: { root: "b", modules: ["orders"] },
        },
      },
    });
    const selection = selectNodes(twin, { modules: ["orders"] });
    expect(selection.diagnostics.map((d) => d.code)).toEqual([AM1203]);
    expect(selection.diagnostics[0]?.message).toContain("a/orders, b/orders");
    expect(selectNodes(twin, { modules: ["b:orders"] }).diagnostics).toEqual([]);
  });

  it("ignores blank filters", () => {
    expect(selectNodes(index, { groups: [" "], modules: [""] }).active).toBe(false);
  });
});

describe("group roots that leave the project", () => {
  const withRoot = (root: string) =>
    createScopeIndex({
      root: "/work/project",
      modules: { stepScoping: "scoped", groups: { all: { root, modules: ["project", "auth"] } } },
    });

  it("puts a project file in a group whose root is an ancestor of the project", () => {
    const index = withRoot("..");
    expect(nodeIdOf(nodeForFile(index, "steps/a.ts"))).toBe("all/project");
    expect(nodeIdOf(nodeForFile(index, "../auth/x.ts"))).toBe("all/auth");
    expect(nodeIdOf(nodeForFile(index, "../top.ts"))).toBe("all");
    expect(nodeIdOf(nodeForFile(index, "../../beyond.ts"))).toBe("root");
  });

  it("handles a group root of two levels up and an absolute group root", () => {
    expect(nodeIdOf(nodeForFile(withRoot("../.."), "src/a.ts"))).toBe("all");
    expect(nodeIdOf(nodeForFile(withRoot("/work"), "../other/a.ts"))).toBe("all");
    expect(nodeIdOf(nodeForFile(withRoot("/work"), "x.ts"))).toBe("all/project");
  });

  it("treats a group root of dot as the project root", () => {
    const index = withRoot(".");
    expect(nodeIdOf(nodeForFile(index, "auth/a.ts"))).toBe("all/auth");
    expect(nodeIdOf(nodeForFile(index, "a.ts"))).toBe("all");
    expect(nodeIdOf(nodeForFile(index, "../a.ts"))).toBe("root");
  });
});

describe("selectNodes on hostile input", () => {
  const twin = createScopeIndex({ modules: { groups: { a: { root: "a", modules: ["m"] } } } });

  it("finishes quickly on a very long run of slashes", () => {
    const slashes = "/".repeat(200_000);
    const started = Date.now();
    selectNodes(twin, { modules: [`a:${slashes}m${slashes}`, `${slashes}x`, `a${slashes}`] });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("still finds a module named with extra slashes", () => {
    expect(Array.from(selectNodes(twin, { modules: ["a://m//"] }).selected)).toEqual(["a/m"]);
  });
});
