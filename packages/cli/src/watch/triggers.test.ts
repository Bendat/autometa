import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createIgnoredFilter, createTriggerFilter } from "./triggers";

const root = join("/", "work", "project");

describe("createTriggerFilter (D-153 item 1)", () => {
  const classify = createTriggerFilter({
    root,
    configFile: join(root, "autometa.config.ts"),
    ignore: [join(root, "node_modules", ".cache", "autometa"), join(root, "build")],
  });

  it("reacts to feature files, code files in every extension, the config, the quarantine file and env files", () => {
    expect(classify("src/features/orders.feature")).toBe("feature");
    for (const file of ["a.ts", "a.tsx", "a.js", "a.jsx", "a.mjs", "a.cjs", "a.mts", "a.cts", "src/deep/path/helper.ts"]) {
      expect(classify(file)).toBe("code");
    }
    expect(classify("autometa.config.ts")).toBe("config");
    expect(classify("autometa.quarantine.json")).toBe("quarantine");
    expect(classify(".env")).toBe("env");
    expect(classify(".env.local")).toBe("env");
    expect(classify("services/api/.env.test")).toBe("env");
  });

  it("takes a path from the project root or an absolute one", () => {
    expect(classify(join(root, "src", "a.steps.ts"))).toBe("code");
    expect(classify(join(root, "autometa.config.ts"))).toBe("config");
  });

  it("does not react to anything else: a JSON fixture, a document, an image", () => {
    for (const file of ["data/orders.json", "README.md", "openapi.yaml", "logo.png", "reports/run.ndjson", "package.json"]) {
      expect(classify(file)).toBeUndefined();
    }
  });

  it("does not look into node_modules, .git, .autometa, the cache or the folders the run writes", () => {
    expect(classify("node_modules/pkg/index.js")).toBeUndefined();
    expect(classify("packages/a/node_modules/pkg/index.js")).toBeUndefined();
    expect(classify(".git/hooks/pre-commit.js")).toBeUndefined();
    expect(classify(".autometa/cache/bundle.js")).toBeUndefined();
    expect(classify("node_modules/.cache/autometa/modules/cjs/__modules__.cjs")).toBeUndefined();
    expect(classify("build/steps.js")).toBeUndefined();
    expect(classify("build-notes/steps.ts")).toBe("code");
  });

  it("does not react to a path outside the project", () => {
    expect(classify("../other/a.ts")).toBeUndefined();
    expect(classify(join("/", "elsewhere", "a.ts"))).toBeUndefined();
  });

  it("says a file called .environment.ts is code, not an env file", () => {
    expect(classify(".environment.ts")).toBe("code");
  });
});

describe("createIgnoredFilter: the folders a watch never looks into", () => {
  const ignored = createIgnoredFilter({ root, ignore: [join(root, ".cache"), join(root, "reports", "run.ndjson")] });

  it("ignores node_modules, .git, .autometa and what the run writes, at any depth", () => {
    for (const path of ["node_modules", "packages/a/node_modules", ".git", ".autometa/cache", ".cache", ".cache/watch/abc", "reports/run.ndjson"]) {
      expect(ignored(join(root, ...path.split("/")))).toBe(true);
    }
  });

  it("keeps everything else, and a folder that only shares a prefix", () => {
    for (const path of ["src", "src/features", ".cache-notes", "reports", "reports/other.ndjson"]) {
      expect(ignored(join(root, ...path.split("/")))).toBe(false);
    }
  });

  it("does not ignore the root itself", () => {
    expect(ignored(root)).toBe(false);
  });
});
