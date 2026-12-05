import { resolveProject, type ProjectInput } from "@autometa/project/pure";
import { describe, expect, it } from "vitest";

import { LISTING_SCHEMA, buildListing, buildMatrix, commandFor, formatListingText, shellQuote } from "./listing";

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
        "admin-api": { root: "src/admin-api", modules: [] },
        api: {
          root: "src/api",
          modules: ["countries", { name: "cities", submodules: ["districts"] }],
        },
      },
    },
  },
  features: [
    { uri: "src/api/countries/list.feature", name: "Countries", scenarios: [scenario("a", ["@smoke"]), scenario("b")] },
    { uri: "src/api/cities/list.feature", name: "Cities", scenarios: [scenario("a")] },
    { uri: "src/api/cities/districts/list.feature", name: "Districts", scenarios: [scenario("a", ["@slow"])] },
    { uri: "src/web/checkout/pay.feature", name: "Pay", scenarios: [scenario("a", ["@slow"])] },
    { uri: "features/health.feature", name: "Health", scenarios: [scenario("a")] },
  ],
  steps: [],
};

const both = { groups: true, modules: true };
const listingFor = (selection = {}, include = both, baseArgs: string[] = []) =>
  buildListing(resolveProject(input, selection), { include, baseArgs });

describe("buildListing", () => {
  it("lists groups and modules sorted by name, with a schema version", () => {
    const listing = listingFor();

    expect(listing.schema).toBe(LISTING_SCHEMA);
    expect(listing.schema).toBe("autometa.list/v1");
    expect(listing.groups?.map((group) => group.name)).toEqual(["admin-api", "api", "web"]);
    expect(listing.modules?.map((module) => module.id)).toEqual([
      "api/cities",
      "api/cities/districts",
      "api/countries",
      "web/checkout",
    ]);
  });

  it("gives each group its module paths, as the issue shows", () => {
    const groups = listingFor().groups ?? [];

    expect(groups.map((group) => [group.name, group.modules])).toEqual([
      ["admin-api", []],
      ["api", ["cities", "cities/districts", "countries"]],
      ["web", ["checkout"]],
    ]);
  });

  it("counts features and scenarios, rolling submodules up into their module and group", () => {
    const listing = listingFor();
    const api = listing.groups?.find((group) => group.name === "api");
    const cities = listing.modules?.find((module) => module.id === "api/cities");
    const districts = listing.modules?.find((module) => module.id === "api/cities/districts");

    expect(api).toMatchObject({ features: 3, scenarios: 4, empty: false });
    expect(cities).toMatchObject({ features: 2, scenarios: 2, empty: false });
    expect(districts).toMatchObject({ features: 1, scenarios: 1, parent: "api/cities" });
    expect(listing.modules?.find((module) => module.id === "api/countries")).not.toHaveProperty("parent");
  });

  it("marks a group with no features as empty and counts features outside any group as the root", () => {
    const listing = listingFor();

    expect(listing.groups?.find((group) => group.name === "admin-api")).toMatchObject({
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

    const byModule = listingFor({ modules: ["api/cities"] });
    expect(byModule.groups?.map((group) => group.name)).toEqual(["api"]);
    expect(byModule.modules?.map((module) => module.id)).toEqual(["api/cities", "api/cities/districts"]);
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
    expect(Object.keys(JSON.parse(first))).toEqual(["schema", "profile", "tags", "groups", "modules", "root"]);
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
      { name: "api/cities", group: "api", module: "api/cities", args: "-g api -m api/cities" },
      { name: "api/countries", group: "api", module: "api/countries", args: "-g api -m api/countries" },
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

describe("formatListingText", () => {
  it("prints groups and modules with counts", () => {
    const text = formatListingText(listingFor());

    expect(text).toBe(
      [
        "Profile: default",
        "",
        "Groups:",
        "  admin-api  nothing to run",
        "  api  3 features, 4 scenarios",
        "  web  1 feature, 1 scenario",
        "",
        "Modules:",
        "  api/cities  2 features, 2 scenarios",
        "  api/cities/districts  1 feature, 1 scenario",
        "  api/countries  1 feature, 2 scenarios",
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
    expect(text).toContain("  api  1 feature, 1 scenario\n    cities\n    cities/districts\n    countries\n");
  });
});

describe("shell quoting", () => {
  it("leaves plain words alone and quotes the rest", () => {
    expect(shellQuote("api/countries")).toBe("api/countries");
    expect(shellQuote("a b")).toBe("'a b'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(commandFor(["-g", "api"])).toBe("autometa run -g api");
  });
});
