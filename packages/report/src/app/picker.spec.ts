import { describe, expect, it } from "vitest";

import type { NodeInfo } from "../model/types.js";
import {
  filterOptions,
  nodeOptions,
  pickedText,
  tagOptions,
} from "./picker.js";

const group = (id: string, title?: string): NodeInfo => ({
  id,
  kind: "group",
  name: id,
  parent: "root",
  ...(title ? { title } : {}),
});
const module_ = (id: string, parent: string, title?: string): NodeInfo => ({
  id,
  kind: "module",
  name: id.slice(parent.length + 1),
  parent,
  ...(title ? { title } : {}),
});

/** Two groups, with their modules after all groups and interleaved; one module nests in another. */
const NODES: readonly NodeInfo[] = [
  { id: "root", kind: "root", name: "root" },
  group("library", "City Library"),
  group("shop"),
  module_("shop/basket", "shop"),
  module_("library/loans", "library", "Lending"),
  module_("shop/checkout", "shop"),
  module_("library/loans/renewals", "library/loans"),
  module_("library/members", "library"),
];

const values = (found: readonly { value: string }[]): string[] =>
  found.map((option) => option.value);

describe("the group and module options", () => {
  it("puts each module under its own group or module, one level deeper", () => {
    expect(
      nodeOptions(NODES).map((option) => [option.value, option.depth])
    ).toEqual([
      ["library", 0],
      ["library/loans", 1],
      ["library/loans/renewals", 2],
      ["library/members", 1],
      ["shop", 0],
      ["shop/basket", 1],
      ["shop/checkout", 1],
    ]);
  });

  it("labels by title, with the id beside it only when it differs", () => {
    const byValue = new Map(
      nodeOptions(NODES).map((option) => [option.value, option])
    );
    expect(byValue.get("library")).toMatchObject({
      label: "City Library",
      secondary: "library",
    });
    expect(byValue.get("shop")).toMatchObject({ label: "shop" });
    expect(byValue.get("shop")?.secondary).toBeUndefined();
    expect(byValue.get("shop/basket")).toMatchObject({
      label: "basket",
      secondary: "shop/basket",
    });
    expect(byValue.get("library/loans/renewals")?.path).toBe(
      "City Library › Lending"
    );
  });

  it("names the chosen one by title, or by id when another shares the title", () => {
    const twice = nodeOptions([
      ...NODES,
      module_("library/basket", "library"),
    ]);
    expect(pickedText(twice, "library/loans")).toBe("Lending");
    expect(pickedText(twice, "library/basket")).toBe("library/basket");
    expect(pickedText(twice, "shop/basket")).toBe("shop/basket");
    expect(pickedText(twice, "not/listed")).toBeUndefined();
  });

  it("keeps a node whose parent is not listed, at the top", () => {
    expect(
      nodeOptions([module_("gone/kept", "gone")]).map((option) => [
        option.value,
        option.depth,
      ])
    ).toEqual([["gone/kept", 0]]);
  });
});

describe("searching the options", () => {
  const options = nodeOptions(NODES);
  const shown = (query: string) =>
    filterOptions(options, query).map((found) => [
      found.option.value,
      found.match,
    ]);

  it("matches a title, showing what the match is under as context", () => {
    expect(shown("LEND")).toEqual([
      ["library", false],
      ["library/loans", true],
    ]);
    expect(shown("renew")).toEqual([
      ["library", false],
      ["library/loans", false],
      ["library/loans/renewals", true],
    ]);
  });

  it("matches an id", () => {
    expect(shown("shop/")).toEqual([
      ["shop", false],
      ["shop/basket", true],
      ["shop/checkout", true],
    ]);
  });

  it("shows everything for an empty search and nothing for no match", () => {
    expect(shown("  ")).toHaveLength(options.length);
    expect(shown("zzz")).toEqual([]);
  });

  it("offers each tag not yet chosen, with its count, and finds it by substring", () => {
    const tags = tagOptions(
      [
        ["@slow", 4],
        ["@smoke", 2],
        ["@owner:loans", 1],
      ],
      new Set(["@slow"])
    );
    expect(tags.map((option) => [option.value, option.count])).toEqual([
      ["@smoke", 2],
      ["@owner:loans", 1],
    ]);
    expect(
      values(filterOptions(tags, "loan").map((found) => found.option))
    ).toEqual(["@owner:loans"]);
  });
});
