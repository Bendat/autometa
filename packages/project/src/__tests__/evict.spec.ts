import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { evictProjectModules } from "../load";

const scratch = resolve(__dirname, "..", "..", ".conformance");
let root: string;

const write = (path: string, content: string): string => {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
  return target;
};

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  root = mkdtempSync(join(scratch, "evict-"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("evictProjectModules", () => {
  it("forgets the project's own modules and nothing else: not dependencies, not a package inside the root", () => {
    write("package.json", '{"name":"project"}');
    const own = write("steps/own.cjs", "module.exports = { count: 0 };");
    const dependency = write("node_modules/dep/index.cjs", "module.exports = { dep: true };");
    write("packages/host/package.json", '{"name":"host"}');
    const workspace = write("packages/host/src/singleton.cjs", "module.exports = { singleton: true };");

    const require = createRequire(join(root, "package.json"));
    const before = [own, dependency, workspace].map((file) => require(file) as object);
    for (const file of [own, dependency, workspace]) {
      expect(require.cache[file]).toBeDefined();
    }

    evictProjectModules(root);

    expect(require.cache[own]).toBeUndefined();
    expect(require.cache[dependency]).toBeDefined();
    expect(require.cache[workspace]).toBeDefined();
    // Requiring again runs the project's file again and hands back the cached singletons.
    expect(require(own)).not.toBe(before[0]);
    expect(require(dependency)).toBe(before[1]);
    expect(require(workspace)).toBe(before[2]);
  });

  it("leaves modules outside the root alone, even when the root's name is a prefix of theirs", () => {
    const sibling = `${root}-sibling`;
    mkdirSync(sibling, { recursive: true });
    const outside = join(sibling, "other.cjs");
    writeFileSync(outside, "module.exports = {};", "utf8");
    const require = createRequire(join(root, "package.json"));
    require(outside);

    evictProjectModules(root);

    expect(require.cache[outside]).toBeDefined();
    rmSync(sibling, { recursive: true, force: true });
  });
});
