import { resolveProject, type ProjectInput } from "@autometa/project/pure";
import { describe, expect, it } from "vitest";

import {
  LISTING_SCHEMA,
  listDocument,
  buildListing,
  buildMatrix,
  commandFor,
  formatListingText,
  shellQuote,
  splitIntoShards,
  escapeGlob,
  featureArgument,
  type ListedFeature,
} from "./listing";

const scenario = (id: string, tags: string[] = []) => ({ id, name: id, line: 1, kind: "scenario" as const, tags });

const input: ProjectInput = {
  root: "/work/project",
  config: {
    roots: { features: ["features"] },
    modules: {
      stepScoping: "scoped",
      // Declared out of order on purpose: the listing sorts.
      groups: {
        web: { root: "src/web", modules: ["checkout"] },
        "back-office": { root: "src/back-office", modules: [] },
        api: {
          root: "src/api",
          modules: ["products", { name: "orders", submodules: ["items"] }],
        },
      },
    },
  },
  features: [
    { uri: "src/api/products/list.feature", name: "Products", scenarios: [scenario("a", ["@smoke"]), scenario("b")] },
    { uri: "src/api/orders/list.feature", name: "Orders", scenarios: [scenario("a")] },
    { uri: "src/api/orders/items/list.feature", name: "Items", scenarios: [scenario("a", ["@slow"])] },
    { uri: "src/web/checkout/pay.feature", name: "Pay", scenarios: [scenario("a", ["@slow"])] },
    { uri: "features/health.feature", name: "Health", scenarios: [scenario("a")] },
  ],
  steps: [],
};

const both = { groups: true, modules: true };
const listingFor = (selection = {}, include = both, baseArgs: string[] = []) =>
  buildListing(resolveProject(input, selection), { include, baseArgs });

describe("buildListing", () => {
  it("lists groups and modules sorted by name, and its document has a schema version", () => {
    const listing = listingFor();

    expect(listing).not.toHaveProperty("schema");
    expect(LISTING_SCHEMA).toBe("autometa.list/v1");
    expect(listDocument(listing, { version: "1.0.0", selection: { groups: [], modules: [] } }).schema).toBe(LISTING_SCHEMA);
    expect(listing.groups?.map((group) => group.name)).toEqual(["api", "back-office", "web"]);
    expect(listing.modules?.map((module) => module.id)).toEqual([
      "api/orders",
      "api/orders/items",
      "api/products",
      "web/checkout",
    ]);
  });

  it("gives each group its module paths, as the issue shows", () => {
    const groups = listingFor().groups ?? [];

    expect(groups.map((group) => [group.name, group.modules])).toEqual([
      ["api", ["orders", "orders/items", "products"]],
      ["back-office", []],
      ["web", ["checkout"]],
    ]);
  });

  it("counts features and scenarios, rolling submodules up into their module and group", () => {
    const listing = listingFor();
    const api = listing.groups?.find((group) => group.name === "api");
    const orders = listing.modules?.find((module) => module.id === "api/orders");
    const items = listing.modules?.find((module) => module.id === "api/orders/items");

    expect(api).toMatchObject({ features: 3, scenarios: 4, empty: false });
    expect(orders).toMatchObject({ features: 2, scenarios: 2, empty: false });
    expect(items).toMatchObject({ features: 1, scenarios: 1, parent: "api/orders" });
    expect(listing.modules?.find((module) => module.id === "api/products")).not.toHaveProperty("parent");
  });

  it("marks a group with no features as empty and counts features outside any group as the root", () => {
    const listing = listingFor();

    expect(listing.groups?.find((group) => group.name === "back-office")).toMatchObject({
      features: 0,
      scenarios: 0,
      empty: true,
    });
    expect(listing.root).toEqual({ features: 1, scenarios: 1, empty: false });
  });

  it("applies the tag expression to the counts", () => {
    const listing = listingFor({ tags: "not @slow" });

    expect(listing.tags).toBe("not @slow");
    expect(listing.groups?.find((group) => group.name === "web")).toMatchObject({ scenarios: 0, empty: true });
    expect(listing.groups?.find((group) => group.name === "api")).toMatchObject({ scenarios: 3 });
  });

  it("narrows the listing with -g and -m the way a run does", () => {
    const byGroup = listingFor({ groups: ["web"] });
    expect(byGroup.groups?.map((group) => group.name)).toEqual(["web"]);
    expect(byGroup.modules?.map((module) => module.id)).toEqual(["web/checkout"]);

    const byModule = listingFor({ modules: ["api/orders"] });
    expect(byModule.groups?.map((group) => group.name)).toEqual(["api"]);
    expect(byModule.modules?.map((module) => module.id)).toEqual(["api/orders", "api/orders/items"]);
  });

  it("builds the run arguments per group and module, after the flags the job must repeat", () => {
    const listing = listingFor({}, both, ["-c", "configs/ci.config.ts", "-e", "smoke"]);

    expect(listing.groups?.find((group) => group.name === "api")?.args).toEqual([
      "-c",
      "configs/ci.config.ts",
      "-e",
      "smoke",
      "-g",
      "api",
    ]);
    expect(listing.modules?.find((module) => module.id === "web/checkout")?.command).toBe(
      "autometa run -c configs/ci.config.ts -e smoke -g web -m web/checkout"
    );
  });

  it("leaves out what was not asked for", () => {
    const groupsOnly = listingFor({}, { groups: true, modules: false });
    expect(groupsOnly).not.toHaveProperty("modules");
    expect(groupsOnly).toHaveProperty("groups");

    const modulesOnly = listingFor({}, { groups: false, modules: true });
    expect(modulesOnly).not.toHaveProperty("groups");
  });

  it("is stable: the same project always prints the same JSON", () => {
    const first = JSON.stringify(listingFor({ tags: "@slow" }));
    const second = JSON.stringify(listingFor({ tags: "@slow" }));

    expect(second).toBe(first);
    expect(Object.keys(JSON.parse(first))).toEqual(["profile", "tags", "groups", "modules", "root"]);
    const document = listDocument(listingFor({ tags: "@slow" }), { version: "1.0.0", selection: { groups: [], modules: [] } });
    expect(Object.keys(document)).toEqual([
      "schema",
      "autometaVersion",
      "ok",
      "exitCode",
      "profile",
      "tags",
      "selection",
      "diagnostics",
      "groups",
      "modules",
      "root",
    ]);
    expect(document).toMatchObject({ ok: true, exitCode: 0, tags: "@slow", selection: { groups: [], modules: [], paths: [] }, diagnostics: [] });
  });

  it("numbers the warnings it was given in the document, sorted by file and line", () => {
    const document = listDocument(listingFor(), {
      version: "1.0.0",
      selection: { groups: ["api"], modules: [] },
      diagnostics: [
        { code: "AM2532", severity: "warning", message: "later", location: { file: "b.feature", line: 2 } },
        { code: "AM2532", severity: "warning", message: "earlier", location: { file: "a.feature", line: 9 } },
      ],
    });

    expect(document.diagnostics.map((entry) => [entry.id, entry.message])).toEqual([
      ["d1", "earlier"],
      ["d2", "later"],
    ]);
    // A warning is not a failure: a listing that was printed is a success.
    expect(document).toMatchObject({ ok: true, exitCode: 0, selection: { groups: ["api"], modules: [], paths: [] } });
  });

  it("reports the profile and a null tags value when no expression applies", () => {
    const listing = listingFor();

    expect(listing.profile).toBe("default");
    expect(listing.tags).toBeNull();
  });
});

describe("buildMatrix", () => {
  it("makes one job per group, leaving out groups with nothing to run", () => {
    const matrix = buildMatrix(listingFor({}, { groups: true, modules: false }), "group");

    expect(matrix).toEqual({
      include: [
        { name: "api", group: "api", args: "-g api" },
        { name: "web", group: "web", args: "-g web" },
      ],
    });
  });

  it("leaves out a group whose scenarios the tags remove", () => {
    const matrix = buildMatrix(listingFor({ tags: "not @slow" }, { groups: true, modules: false }), "group");

    expect(matrix.include.map((entry) => entry.group)).toEqual(["api"]);
  });

  it("makes one job per top-level module, since a module already runs its submodules", () => {
    const matrix = buildMatrix(listingFor({}, { groups: false, modules: true }), "module");

    expect(matrix.include).toEqual([
      { name: "api/orders", group: "api", module: "api/orders", args: "-g api -m api/orders" },
      { name: "api/products", group: "api", module: "api/products", args: "-g api -m api/products" },
      { name: "web/checkout", group: "web", module: "web/checkout", args: "-g web -m web/checkout" },
    ]);
  });

  it("quotes an argument that is not a plain word, such as a tag expression", () => {
    const listing = listingFor({ tags: "@smoke and not @slow" }, { groups: true, modules: false }, [
      "-t",
      "@smoke and not @slow",
    ]);

    expect(buildMatrix(listing, "group").include[0]?.args).toBe("-t '@smoke and not @slow' -g api");
  });
});

describe("display titles (D-183)", () => {
  const titled = {
    ...input,
    config: { ...input.config, modules: { ...input.config.modules, titles: { api: "Public API", "api/orders": "Orders" } } },
  } as ProjectInput;

  it("shows a title in the text listing with the name in brackets, and keeps the names in the document", () => {
    const listing = buildListing(resolveProject(titled, {}), { include: both, baseArgs: [] });
    const text = formatListingText(listing);

    expect(text).toContain("  Public API (api)  3 features, 4 scenarios");
    expect(text).toContain("  Orders (api/orders)  2 features, 2 scenarios");
    expect(text).toContain("  web  1 feature, 1 scenario");
    expect(listing.groups?.find((group) => group.name === "api")).toMatchObject({
      name: "api",
      title: "Public API",
      args: ["-g", "api"],
    });
    expect(listing.groups?.find((group) => group.name === "web")).not.toHaveProperty("title");
    expect(listing.modules?.find((module) => module.id === "api/orders")).toMatchObject({ title: "Orders" });
  });
});

describe("formatListingText", () => {
  it("prints groups and modules with counts", () => {
    const text = formatListingText(listingFor());

    expect(text).toBe(
      [
        "Profile: default",
        "",
        "Groups:",
        "  api  3 features, 4 scenarios",
        "  back-office  nothing to run",
        "  web  1 feature, 1 scenario",
        "",
        "Modules:",
        "  api/orders  2 features, 2 scenarios",
        "  api/orders/items  1 feature, 1 scenario",
        "  api/products  1 feature, 2 scenarios",
        "  web/checkout  1 feature, 1 scenario",
        "",
        "Outside any group: 1 feature, 1 scenario",
        "",
      ].join("\n")
    );
  });

  it("names the tags, and shows module names under a group when only groups were asked for", () => {
    const text = formatListingText(listingFor({ tags: "@smoke" }, { groups: true, modules: false }));

    expect(text).toContain("Profile: default, tags: @smoke");
    expect(text).toContain("  api  1 feature, 1 scenario\n    orders\n    orders/items\n    products\n");
  });
});

describe("shell quoting", () => {
  it("leaves plain words alone and quotes the rest", () => {
    expect(shellQuote("api/products")).toBe("api/products");
    expect(shellQuote("a b")).toBe("'a b'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(commandFor(["-g", "api"])).toBe("autometa run -g api");
  });
});

describe("features and shards", () => {
  const withFeatures = (selection = {}, shards?: number, baseArgs: string[] = []) =>
    buildListing(resolveProject(input, selection), {
      include: { groups: false, modules: false, features: true },
      shards,
      baseArgs,
    });

  it("lists the feature files that have something to run, sorted by path, each with its own run arguments", () => {
    const listing = withFeatures({ tags: "not @slow" }, undefined, ["-t", "not @slow"]);

    expect(listing.groups).toBeUndefined();
    expect(listing.features?.map((feature) => [feature.path, feature.node, feature.scenarios])).toEqual([
      ["features/health.feature", "root", 1],
      ["src/api/orders/list.feature", "api/orders", 1],
      ["src/api/products/list.feature", "api/products", 2],
    ]);
    expect(listing.features?.[0]?.args).toEqual(["-t", "not @slow", "features/health.feature"]);
    expect(listing.features?.[0]?.command).toBe("autometa run -t 'not @slow' features/health.feature");
  });

  it("writes paths the way the caller asks, for a working folder below the project root", () => {
    const listing = buildListing(resolveProject(input, {}), {
      include: { groups: false, modules: false, features: true },
      featurePath: (uri) => `../${uri}`,
    });

    expect(listing.features?.[0]?.path).toBe("../features/health.feature");
  });

  it("weighs an outline by its example rows, so a long outline is not mistaken for one scenario", () => {
    const heavy: ProjectInput = {
      ...input,
      features: [
        {
          uri: "src/api/products/rates.feature",
          name: "Rates",
          scenarios: [{ id: "o", name: "o", line: 1, kind: "outline", tags: [], examples: 6 }],
        },
        { uri: "src/api/products/list.feature", name: "List", scenarios: [scenario("a"), scenario("b")] },
      ],
    };
    const listing = buildListing(resolveProject(heavy, {}), {
      include: { groups: false, modules: false, features: true },
    });

    expect(listing.features?.map((feature) => [feature.path, feature.scenarios, feature.weight])).toEqual([
      ["src/api/products/list.feature", 2, 2],
      ["src/api/products/rates.feature", 1, 6],
    ]);
  });

  it("splits into balanced shards: heaviest first, each into the lightest shard", () => {
    const feature = (path: string, weight: number): ListedFeature => ({
      path,
      node: "root",
      scenarios: weight,
      weight,
      pattern: path,
      args: [path],
      command: path,
    });
    const shards = splitIntoShards([feature("a", 5), feature("b", 4), feature("c", 3), feature("d", 3), feature("e", 1)], 2, []);

    expect(shards.map((shard) => [shard.shard, shard.of, shard.features, shard.weight])).toEqual([
      [1, 2, ["a", "d"], 8],
      [2, 2, ["b", "c", "e"], 8],
    ]);
  });

  it("gives the same shards for the same project, whatever order the features arrive in", () => {
    const reversed: ProjectInput = { ...input, features: [...input.features].reverse() };
    const a = buildListing(resolveProject(input, {}), { include: { groups: false, modules: false }, shards: 3 });
    const b = buildListing(resolveProject(reversed, {}), { include: { groups: false, modules: false }, shards: 3 });

    expect(JSON.stringify(a.shards)).toBe(JSON.stringify(b.shards));
  });

  it("makes no empty shard when there are fewer features than shards", () => {
    const listing = withFeatures({}, 20);

    expect(listing.shards).toHaveLength(5);
    expect(listing.shards?.every((shard) => shard.features.length === 1 && shard.of === 5)).toBe(true);
  });

  it("makes no shard at all when the tags leave nothing to run", () => {
    const listing = withFeatures({ tags: "@nothing" }, 3);

    expect(listing.shards).toEqual([]);
    expect(buildMatrix(listing, "feature").include).toEqual([]);
  });

  it("keeps every feature in exactly one shard, with the shared flags before the paths", () => {
    const listing = withFeatures({}, 2, ["-e", "ci"]);
    const all = (listing.shards ?? []).flatMap((shard) => shard.features).sort();

    expect(all).toEqual((listing.features ?? []).map((feature) => feature.path));
    expect(listing.shards?.[0]?.args.slice(0, 2)).toEqual(["-e", "ci"]);
    expect(listing.shards?.reduce((sum, shard) => sum + shard.scenarios, 0)).toBe(6);
  });

  it("moves few features when one is added: most shards keep what they had", () => {
    const many = (count: number): ListedFeature[] =>
      Array.from({ length: count }, (_, index) => {
        const path = `f${String(index).padStart(2, "0")}`;
        const weight = (index % 5) + 1;
        return { path, node: "root", scenarios: weight, weight, pattern: path, args: [path], command: path };
      });
    const before = splitIntoShards(many(20), 4, []);
    const after = splitIntoShards([...many(20), ...many(21).slice(20)], 4, []);
    const shardOf = (shards: typeof before) =>
      new Map(shards.flatMap((shard) => shard.features.map((path) => [path, shard.shard] as const)));
    const was = shardOf(before);
    const now = shardOf(after);
    const moved = [...was].filter(([path, shard]) => now.get(path) !== shard).length;

    expect(now.size).toBe(21);
    // Not a promise of consistent hashing, but one added feature should not reshuffle the suite.
    expect(moved).toBeLessThanOrEqual(10);
  });

  it("makes a matrix of features, with group and run arguments, and of shards", () => {
    const features = withFeatures({}, undefined, ["-e", "ci"]);
    const entry = buildMatrix(features, "feature").include.find((job) => job.feature === "src/api/products/list.feature");

    expect(entry).toEqual({
      name: "src/api/products/list.feature",
      group: "api",
      feature: "src/api/products/list.feature",
      scenarios: 2,
      args: "-e ci src/api/products/list.feature",
    });
    expect(buildMatrix(features, "feature").include.find((job) => job.feature === "features/health.feature")).not.toHaveProperty("group");

    const sharded = buildMatrix(withFeatures({}, 2), "feature").include;
    expect(sharded.map((job) => [job.name, job.shard, job.shards, job.features, job.scenarios])).toEqual([
      ["shard 1/2", 1, 2, 2, 3],
      ["shard 2/2", 2, 2, 3, 3],
    ]);
    expect(sharded[0]?.args.split(" ").every((word) => !word.startsWith("-"))).toBe(true);
  });

  it("prints features and shards as text", () => {
    expect(formatListingText(withFeatures({ tags: "@smoke" }))).toContain(
      "Features:\n  src/api/products/list.feature  1 scenario\n"
    );
    expect(formatListingText(withFeatures({}, 2))).toContain("Shards:\n  1/2  2 features, 3 scenarios\n    src/api/orders/list.feature\n");
  });
});

describe("a listing narrowed with -m below an unselected parent", () => {
  const nested = (include = both) => listingFor({ modules: ["api/orders/items"] }, include);

  it("rolls the submodule's scenarios up into its group, though the parent module is not selected", () => {
    const api = nested().groups?.find((group) => group.name === "api");

    expect(api).toMatchObject({ features: 1, scenarios: 1, empty: false });
  });

  it("makes a job for a selected submodule whose parent is not listed", () => {
    const matrix = buildMatrix(nested({ groups: false, modules: true }), "module");

    expect(matrix.include).toEqual([
      { name: "api/orders/items", group: "api", module: "api/orders/items", args: "-g api -m api/orders/items" },
    ]);
  });

  it("still gives a submodule no job of its own when its parent is listed", () => {
    const matrix = buildMatrix(listingFor({ modules: ["api/orders", "api/orders/items"] }, { groups: false, modules: true }), "module");

    expect(matrix.include.map((job) => job.module)).toEqual(["api/orders"]);
  });

  it("keeps -m in a group's arguments, so its job runs only what the listing counted", () => {
    const listing = listingFor({ modules: ["api/orders"] }, both, ["-e", "ci"]);
    const api = listing.groups?.find((group) => group.name === "api");

    expect(api?.args).toEqual(["-e", "ci", "-g", "api", "-m", "api/orders"]);
    expect(api?.command).toBe("autometa run -e ci -g api -m api/orders");
    expect(api).toMatchObject({ features: 2, scenarios: 2 });
  });

  it("leaves a group's arguments at -g when no -m narrowed the listing", () => {
    expect(listingFor().groups?.find((group) => group.name === "api")?.args).toEqual(["-g", "api"]);
  });
});

describe("feature paths with glob characters", () => {
  const odd: ProjectInput = {
    ...input,
    features: [{ uri: "src/api/products/case[1] (new).feature", name: "Odd", scenarios: [scenario("a")] }],
  };
  const listed = buildListing(resolveProject(odd, {}), {
    include: { groups: false, modules: false, features: true },
    shards: 1,
  });

  it("escapes them in the run arguments and keeps the path readable", () => {
    expect(escapeGlob("a/case+[1] (new){x}*?.feature")).toBe("a/case[+][[]1[]] [(]new[)][{]x[}][*][?].feature");
    expect(listed.features?.[0]).toMatchObject({
      path: "src/api/products/case[1] (new).feature",
      pattern: "src/api/products/case[[]1[]] [(]new[)].feature",
    });
    expect(listed.features?.[0]?.args).toEqual(["src/api/products/case[[]1[]] [(]new[)].feature"]);
    expect(listed.shards?.[0]?.features).toEqual(["src/api/products/case[1] (new).feature"]);
    expect(listed.shards?.[0]?.args).toEqual(["src/api/products/case[[]1[]] [(]new[)].feature"]);
  });

  it("puts ./ in front of a path that starts with a dash, so it is not read as an option", () => {
    expect(featureArgument("-smoke.feature")).toBe("./-smoke.feature");
    expect(featureArgument("-case[1].feature")).toBe("./-case[[]1[]].feature");
    expect(featureArgument("features/-smoke.feature")).toBe("features/-smoke.feature");
  });

  it("matches only that file when `autometa run` expands the pattern", async () => {
    const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { expandFilePatterns } = await import("../utils/glob");
    const dir = mkdtempSync(join(tmpdir(), "glob-"));
    try {
      writeFileSync(join(dir, "case[1].feature"), "");
      writeFileSync(join(dir, "case1.feature"), "");
      const files = await expandFilePatterns([escapeGlob("case[1].feature")], dir);
      expect(files.map((file) => file.split("/").pop())).toEqual(["case[1].feature"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("weight of an outline under a tag expression", () => {
  it("counts only the rows of the Examples blocks the expression keeps", () => {
    const big: ProjectInput = {
      ...input,
      features: [
        {
          uri: "src/api/products/rates.feature",
          name: "Rates",
          scenarios: [
            { id: "o", name: "o", line: 1, kind: "outline", tags: [], examples: 1000, exampleTags: [["@smoke"], []], exampleRows: [1, 999] },
          ],
        },
        { uri: "src/api/products/list.feature", name: "List", scenarios: [scenario("a"), scenario("b")] },
      ],
    };
    const weights = (tags?: string) =>
      buildListing(resolveProject(big, tags ? { tags } : {}), { include: { groups: false, modules: false, features: true } }).features?.map(
        (feature) => [feature.path, feature.weight]
      );

    expect(weights("@smoke")).toEqual([["src/api/products/rates.feature", 1]]);
    expect(weights()).toEqual([
      ["src/api/products/list.feature", 2],
      ["src/api/products/rates.feature", 1000],
    ]);
  });
});
