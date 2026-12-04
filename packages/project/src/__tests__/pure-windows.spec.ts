import { win32 } from "node:path";

import { describe, expect, it } from "vitest";

import {
  absolutePath,
  createScopeIndex,
  explain,
  isPathUnder,
  nodeForFeature,
  nodeForFile,
  nodeIdOf,
  normalizePath,
  relativePath,
  resolveProject,
} from "../pure";

/**
 * Windows rules, checked on any machine: backslashes, drive letters, and names compared ignoring
 * case. `caseInsensitive` and `platform: "win32"` are what the code defaults to on Windows.
 */
const ci = { caseInsensitive: true };

describe("Windows paths", () => {
  it("keeps a drive root as a root", () => {
    expect(normalizePath("C:\\work\\project\\..\\..")).toBe("C:/");
    expect(normalizePath("C:/work/project/../../..")).toBe("C:/");
    expect(normalizePath("c:\\a\\b\\..\\c\\")).toBe("c:/a/c");
    expect(absolutePath("D:/work/project", "../..")).toBe("D:/");
    expect(absolutePath("D:/work/project", "..\\shared\\x.ts")).toBe("D:/work/shared/x.ts");
    expect(absolutePath("D:/work/project", "E:\\other\\x.ts")).toBe("E:/other/x.ts");
  });

  it.each([
    ["C:/repo", "c:/REPO/src/shop/a.feature", "src/shop/a.feature"],
    ["c:/repo/src/shop", "C:/repo/src/shop/cart/a.ts", "cart/a.ts"],
    ["C:\\repo", "C:\\repo\\a\\b", "a/b"],
    ["C:/repo/app", "C:/repo/other", "../other"],
    ["C:/repo", "D:/repo/a.ts", "D:/repo/a.ts"],
    ["C:/", "c:/work", "work"],
  ])("relative(%s, %s) = %s, like path.win32.relative", (from, to, expected) => {
    expect(relativePath(from, to, ci)).toBe(expected);
    if (!from.startsWith("C:/") || to.toLowerCase().startsWith("c:")) {
      expect(win32.relative(from, to).replace(/\\/gu, "/").toLowerCase()).toBe(
        relativePath(from, to, ci).toLowerCase()
      );
    }
  });

  it("gives a root-relative path the drive of a Windows base", () => {
    expect(absolutePath("C:/repo", "/repo/src/shop")).toBe("C:/repo/src/shop");
    expect(absolutePath("C:\\repo", "\\repo\\src\\shop")).toBe("C:/repo/src/shop");
    expect(absolutePath("c:/repo", "/repo/../other/x.ts")).toBe("c:/other/x.ts");
    expect(absolutePath("C:/repo", "D:/other/x.ts")).toBe("D:/other/x.ts");
    expect(absolutePath("C:/repo", "src/shop")).toBe("C:/repo/src/shop");
  });

  it("leaves a root-relative path alone when the base has no drive", () => {
    expect(absolutePath("/repo", "/other/x.ts")).toBe("/other/x.ts");
    expect(absolutePath("", "/repo/src")).toBe("/repo/src");
  });

  it("compares case only when asked", () => {
    expect(isPathUnder("C:/repo/src/a.ts", "c:/repo/src", ci)).toBe(true);
    expect(isPathUnder("C:/repo/src/a.ts", "c:/repo/src", { caseInsensitive: false })).toBe(false);
    expect(isPathUnder("C:/repo/src2/a.ts", "c:/repo/src", ci)).toBe(false);
    expect(isPathUnder("D:/repo/src/a.ts", "C:/repo/src", ci)).toBe(false);
  });
});

describe("scope rules on Windows", () => {
  const index = createScopeIndex({
    platform: "win32",
    root: "C:\\repo",
    roots: { features: ["Features"] },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: { scope: "directory", strict: false },
      groups: { shop: { root: "c:/repo/src/shop", modules: ["cart", { name: "billing", submodules: ["invoices"] }] } },
    },
  });

  it("matches a group root written in another case than the project root", () => {
    expect(nodeIdOf(nodeForFile(index, "src/shop/a.feature"))).toBe("shop");
    expect(nodeIdOf(nodeForFile(index, "SRC\\Shop\\cart\\a.feature"))).toBe("shop/cart");
    expect(nodeIdOf(nodeForFile(index, "src/shop/billing/invoices/x.ts"))).toBe("shop/billing/invoices");
    expect(nodeIdOf(nodeForFile(index, "C:\\repo\\src\\shop\\cart\\a.ts"))).toBe("shop/cart");
    expect(nodeIdOf(nodeForFile(index, "src/other/a.ts"))).toBe("root");
  });

  it("selects a group whose root is written root-relative, through the project's drive", () => {
    const rooted = createScopeIndex({
      platform: "win32",
      root: "C:\\repo",
      modules: {
        stepScoping: "scoped",
        groups: {
          shop: { root: "/repo/src/shop", modules: ["cart"] },
          billing: { root: "\\repo\\src\\billing" },
        },
      },
    });
    expect(nodeIdOf(nodeForFile(rooted, "src/shop/cart/a.feature"))).toBe("shop/cart");
    expect(nodeIdOf(nodeForFile(rooted, "C:\\repo\\src\\shop\\cart\\a.ts"))).toBe("shop/cart");
    expect(nodeIdOf(nodeForFile(rooted, "src/billing/a.ts"))).toBe("billing");
    expect(nodeIdOf(nodeForFile(rooted, "src/other/a.ts"))).toBe("root");
  });

  it("keeps module names case-sensitive, as the old code did", () => {
    expect(nodeIdOf(nodeForFile(index, "src/shop/CART/a.ts"))).toBe("shop");
  });

  it("reads a hoisted directory below a feature root written in another case", () => {
    const placed = nodeForFeature(index, { uri: "features/shop/cart/a.feature" });
    expect(nodeIdOf(placed.node)).toBe("shop/cart");
    expect(placed.origin).toBe("hoisted-directory");
  });

  it("does not match the same paths when the platform is case-sensitive", () => {
    const strict = createScopeIndex({
      platform: "linux",
      root: "/repo",
      modules: { groups: { shop: { root: "/repo/SRC/shop" } } },
    });
    expect(nodeIdOf(nodeForFile(strict, "src/shop/a.feature"))).toBe("root");
    expect(nodeIdOf(nodeForFile(strict, "SRC/shop/a.feature"))).toBe("shop");
  });

  it("resolves a project with a Windows root and keeps model paths relative with forward slashes", () => {
    const model = resolveProject({
      root: "C:\\repo",
      config: {
        platform: "win32",
        modules: { stepScoping: "scoped", groups: { shop: { root: "C:\\repo\\SRC\\shop", modules: ["cart"] } } },
      },
      features: [{ uri: "src\\shop\\cart\\a.feature".replace(/\\/gu, "/"), name: "A", scenarios: [] }],
      steps: [{ keyword: "Given", expression: { kind: "cucumber", source: "x" }, source: { file: "src/shop/cart/s.ts" } }],
    });
    expect(model.features[0]?.node).toBe("shop/cart");
    expect(model.nodes.map((n) => n.dir)).toEqual([undefined, "SRC/shop", "SRC/shop/cart"]);
    expect(explain(model, "src/shop/cart/a.feature")?.node.id).toBe("shop/cart");
  });
});
