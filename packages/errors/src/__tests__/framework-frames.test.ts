import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { isFrameworkStackFile, type PackageManifest, type PackageNameReader } from "../framework-frames";

/** A layout described as folder → package name, in forward slashes, as the stack-frame check reads it. */
const layout =
  (names: Record<string, string>): PackageNameReader =>
  (folder) => {
    const name = names[folder];
    return name === undefined ? undefined : { name };
  };

/** A layout whose folders are described by their whole `package.json` (name and `private` flag). */
const manifests =
  (folders: Record<string, PackageManifest>): PackageNameReader =>
  (folder) =>
    folders[folder];

describe("isFrameworkStackFile", () => {
  it("is true for Node's own frames", () => {
    expect(isFrameworkStackFile("node:internal/process/task_queues")).toBe(true);
    expect(isFrameworkStackFile("node:fs")).toBe(true);
  });

  describe("the installed layout", () => {
    it.each([
      "/work/app/node_modules/@autometa/env/dist/index.js",
      "/work/app/node_modules/@autometa/test-builder/dist/index.cjs",
      "/work/app/node_modules/.pnpm/@autometa+env@1.0.0-rc.4/node_modules/@autometa/env/dist/index.js",
      "/work/app/node_modules/.pnpm/@autometa+suite-tree@1.0.0-rc.4_x/dist/index.js",
      "C:\\work\\app\\node_modules\\@autometa\\env\\dist\\index.js",
      "C:\\work\\app\\node_modules\\.pnpm\\@autometa+env@1.0.0-rc.4\\node_modules\\@autometa\\env\\dist\\index.js",
    ])("is true for %s", (file) => {
      expect(isFrameworkStackFile(file, layout({}))).toBe(true);
    });

    it("is false for a package of the user's that is not Autometa's, only where it is not installed as a dependency", () => {
      expect(isFrameworkStackFile("/work/app/packages/web/src/page.ts", layout({ "/work/app/packages/web": "web-app" }))).toBe(false);
    });

    // A code frame points at the project's own code: a frame in a dependency (commander's `parseAsync`, lodash) is not it.
    it.each([
      "/work/app/node_modules/lodash/lodash.js",
      "/work/app/node_modules/commander/lib/command.js",
      "/work/app/node_modules/.pnpm/commander@12.1.0/node_modules/commander/lib/command.js",
      "/work/app/node_modules/@acme/http-helpers/dist/index.js",
      "C:\\work\\app\\node_modules\\commander\\lib\\command.js",
      "/work/app/node_modules/commander/esm.mjs",
    ])("is true for a dependency's frame, %s", (file) => {
      expect(isFrameworkStackFile(file, layout({}))).toBe(true);
    });

    it("is false for a folder whose name only resembles node_modules", () => {
      expect(isFrameworkStackFile("/work/app/my_node_modules/steps/a.ts", layout({}))).toBe(false);
      expect(isFrameworkStackFile("/work/app/node_modules_backup/steps/a.ts", layout({}))).toBe(false);
    });
  });

  describe("the workspace layout", () => {
    const workspace = layout({
      "/repo/packages/env": "@autometa/env",
      "/repo/packages/test-builder": "@autometa/test-builder",
      "/repo/packages/suite-tree": "@autometa/suite-tree",
      "/repo/packages/executor": "@autometa/executor",
      "/repo/packages/cli": "@autometa/cli",
      "/repo/packages/web": "web-app",
      "/repo": "autometa-monorepo",
    });

    it.each([
      "/repo/packages/env/src/resolve.ts",
      "/repo/packages/test-builder/src/internal/test-plan-builder.ts",
      "/repo/packages/suite-tree/dist/index.js",
      "/repo/packages/executor/src/scenario-runner.ts",
      "/repo/packages/cli/dist/bin.cjs",
    ])("is true for %s", (file) => {
      expect(isFrameworkStackFile(file, workspace)).toBe(true);
    });

    it("is false for a user's own package that shares a name with one of Autometa's", () => {
      const users = layout({ "/work/packages/cli": "my-cli", "/work/packages/runner": "@acme/runner" });
      expect(isFrameworkStackFile("/work/packages/cli/src/steps.ts", users)).toBe(false);
      expect(isFrameworkStackFile("/work/packages/runner/dist/steps.js", users)).toBe(false);
    });

    it("is true for a Windows path, whatever its separators", () => {
      expect(isFrameworkStackFile("C:\\repo\\packages\\env\\src\\resolve.ts", layout({ "C:/repo/packages/env": "@autometa/env" }))).toBe(true);
      expect(isFrameworkStackFile("C:/repo/packages/env/src/resolve.ts", layout({ "C:/repo/packages/env": "@autometa/env" }))).toBe(true);
    });

    it("is false for a step file in a project that sits in a packages/ folder of its own", () => {
      expect(isFrameworkStackFile("/repo/packages/web/src/steps/login.steps.ts", workspace)).toBe(false);
      expect(
        isFrameworkStackFile("C:\\repo\\packages\\web\\src\\steps\\login.steps.ts", layout({ "C:/repo/packages/web": "web-app" }))
      ).toBe(false);
    });

    it("is false for a project that sits inside a package's folder but not in its src or dist", () => {
      const nested = layout({ "/repo/packages/cli": "@autometa/cli" });
      expect(isFrameworkStackFile("/repo/packages/cli/.conformance/run/project-1/src/suite.ts", nested)).toBe(false);
      expect(isFrameworkStackFile("/repo/packages/cli/src/commands/run.ts", nested)).toBe(true);
    });

    it("is false for a step file in a private @autometa package, such as an example project", () => {
      const examples = manifests({
        "/repo/examples/suite-tree-cafe": { name: "@autometa/examples-suite-tree-cafe", private: true },
        "/repo/packages/assertions": { name: "@autometa/assertions" },
      });
      expect(isFrameworkStackFile("/repo/examples/suite-tree-cafe/src/groups/api/orders/orders.steps.ts", examples)).toBe(false);
      expect(isFrameworkStackFile("C:\\repo\\examples\\suite-tree-cafe\\src\\orders.steps.ts", manifests({
        "C:/repo/examples/suite-tree-cafe": { name: "@autometa/examples-suite-tree-cafe", private: true },
      }))).toBe(false);
      expect(isFrameworkStackFile("/repo/packages/assertions/src/core/messages.ts", examples)).toBe(true);
    });

    it("is false for a file with no package.json above it", () => {
      expect(isFrameworkStackFile("/elsewhere/steps.ts", layout({}))).toBe(false);
      expect(isFrameworkStackFile("C:\\elsewhere\\steps.ts", layout({}))).toBe(false);
    });
  });

  describe("on the file system", () => {
    const root = mkdtempSync(join(tmpdir(), "autometa-frames-"));
    afterAll(() => rmSync(root, { recursive: true, force: true }));

    it("reads the nearest package.json above the file", () => {
      const own = join(root, "packages", "thing");
      const theirs = join(root, "packages", "shop");
      mkdirSync(join(own, "src"), { recursive: true });
      mkdirSync(join(theirs, "src"), { recursive: true });
      writeFileSync(join(own, "package.json"), JSON.stringify({ name: "@autometa/thing" }));
      writeFileSync(join(theirs, "package.json"), JSON.stringify({ name: "shop" }));

      expect(isFrameworkStackFile(join(own, "src", "a.ts"))).toBe(true);
      expect(isFrameworkStackFile(join(theirs, "src", "steps.ts"))).toBe(false);
    });
  });
});
