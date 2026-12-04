import { createHash } from "node:crypto";
import { posix } from "node:path";

import { describe, expect, it } from "vitest";

import {
  featureRootDirectories,
  globBaseDirectory,
  hasGlobMagic,
  isPathUnder,
  normalizePath,
  relativePath,
  sha1,
  shortHash,
} from "../pure";

describe("normalizePath", () => {
  it.each([
    ["a/b/c", "a/b/c"],
    ["./a//b/../c/", "a/c"],
    [".", ""],
    ["", ""],
    ["../x", "../x"],
    ["a/../../x", "../x"],
    ["a\\b\\c", "a/b/c"],
    ["/a/b/../c", "/a/c"],
    ["/../a", "/a"],
    ["C:/a/../b", "C:/b"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizePath(input)).toBe(expected);
  });

  it("agrees with path.posix.normalize on relative paths, apart from the empty current folder", () => {
    for (const input of ["a/b", "a/./b", "a/b/..", "../a/../b", "a//b///c/", "./x/../../y"]) {
      const expected = posix.normalize(input).replace(/\/$/u, "");
      expect(normalizePath(input)).toBe(expected === "." ? "" : expected);
    }
  });
});

describe("relativePath and isPathUnder", () => {
  it.each([
    ["src/groups/api", "src/groups/api/x/y.feature", "x/y.feature"],
    ["src/groups/api", "src/groups/api", ""],
    ["src/groups/api", "src/other/a.ts", "../../other/a.ts"],
    ["", "a/b", "a/b"],
    ["a", "", ".."],
    ["/work/a", "/work/b/c", "../b/c"],
  ])("relative(%s, %s) = %s", (from, to, expected) => {
    expect(relativePath(from, to)).toBe(expected);
    if (from !== "" && to !== "") {
      expect(relativePath(from, to)).toBe(posix.relative(from, to));
    }
  });

  it("returns the target when one side is absolute or the drives differ", () => {
    expect(relativePath("a", "/b")).toBe("/b");
    expect(relativePath("C:/a", "D:/b")).toBe("D:/b");
  });

  it("is under a root when the relative route stays inside it", () => {
    expect(isPathUnder("src/a/b.ts", "src")).toBe(true);
    expect(isPathUnder("src", "src")).toBe(true);
    expect(isPathUnder("src2/a.ts", "src")).toBe(false);
    expect(isPathUnder("a.ts", "")).toBe(true);
    expect(isPathUnder("../a.ts", "")).toBe(false);
  });
});

describe("feature roots", () => {
  it.each([
    ["features/**/*.feature", "features"],
    ["./features/*.feature", "features"],
    ["**/*.feature", "."],
    ["features", "features"],
    ["features/one.feature", "features"],
    ["one.feature", "."],
    ["!features/skip/**", "features/skip"],
  ])("the base folder of %s is %s", (pattern, expected) => {
    expect(globBaseDirectory(pattern)).toBe(expected);
  });

  it("lists the folders longest first and drops repeats", () => {
    expect(featureRootDirectories(["a/**", "a/b/c/**/*.feature", "./a/", " "])).toEqual(["a/b/c", "a"]);
    expect(featureRootDirectories(undefined)).toEqual([]);
  });

  it("spots glob characters", () => {
    expect(hasGlobMagic("features/*.feature")).toBe(true);
    expect(hasGlobMagic("features/login.feature")).toBe(false);
  });
});

describe("sha1", () => {
  it.each(["", "a", "abc", "step\u00e9 \u{1F600}", "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(1000)])(
    "matches node:crypto for %#",
    (input) => {
      expect(sha1(input)).toBe(createHash("sha1").update(input).digest("hex"));
    }
  );

  it("shortens to twelve characters and joins parts with a bar", () => {
    expect(shortHash("a", "b")).toBe(sha1("a|b").slice(0, 12));
    expect(shortHash("a", "b")).toHaveLength(12);
  });
});
