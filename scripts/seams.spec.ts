import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { checkSeams, type SeamOptions, type SharedStateEntry, type SourceFile } from "./seams";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", "__test__", ".turbo"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/;

const state = (version: number, owner: string, lifetime?: "process"): SharedStateEntry => ({ version, owner, ...(lifetime ? { lifetime } : {}) });

/**
 * Every state that is kept on `globalThis` so that copies of a package share it (D-114), with its version. A new
 * one is added here on purpose, and a change to the shape of one raises its version here and at every call.
 */
const STATES: ReadonlyMap<string, SharedStateEntry> = new Map([
  ["@autometa/suite-tree/registry", state(2, "@autometa/suite-tree")],
  ["@autometa/suite-tree/epoch", state(2, "@autometa/suite-tree")],
  ["@autometa/suite-tree/internal-maps", state(1, "@autometa/suite-tree")],
  ["@autometa/suite-tree/class-composition", state(1, "@autometa/suite-tree")],
  // Outlives a sandbox: a Jest worker's second test file counts on from the first (U1).
  ["@autometa/suite-tree/unique-values", state(1, "@autometa/suite-tree", "process")],
  ["@autometa/suite-tree/virtual-user", state(1, "@autometa/suite-tree")],
  // What a watched tear-down is inside, for a load's grace to name (D-228).
  ["@autometa/suite-tree/teardown-progress", state(1, "@autometa/suite-tree")],
  ["@autometa/executor/host-end", state(1, "@autometa/executor")],
  ["@autometa/executor/host-fixtures", state(1, "@autometa/executor")],
  ["@autometa/executor/step-scope", state(2, "@autometa/executor")],
  ["@autometa/executor/attachment-context", state(2, "@autometa/executor")],
  ["@autometa/executor/attach-api", state(1, "@autometa/executor")],
  ["@autometa/executor/thrown-relay", state(1, "@autometa/executor")],
  ["@autometa/executor/console-capture", state(1, "@autometa/executor")],
  ["@autometa/assertions/all-scope", state(1, "@autometa/assertions")],
  ["@autometa/assertions/record-mode", state(1, "@autometa/assertions")],
  ["@autometa/events/bus", state(1, "@autometa/events")],
  ["@autometa/cucumber-expressions/warned-flags", state(1, "@autometa/cucumber-expressions")],
  ["@autometa/env/redactor", state(1, "@autometa/env")],
  ["@autometa/env/redact-api", state(1, "@autometa/env")],
  ["@autometa/env/run-identity", state(1, "@autometa/env")],
  ["@autometa/http/value-redactor", state(1, "@autometa/http")],
  ["@autometa/http/mask-names", state(1, "@autometa/http")],
  ["@autometa/http/ledger-scenarios", state(1, "@autometa/http")],
  ["@autometa/http/secret-values", state(1, "@autometa/http")],
  // The guard a load installs, which every client asks before it sends (performance-mode PF35).
  ["@autometa/http/request-guard", state(1, "@autometa/http")],
  ["@autometa/http/default-transport", state(1, "@autometa/http")],
  ["@autometa/project/introspection", state(1, "@autometa/project")],
  ["@autometa/project/root", state(2, "@autometa/project")],
  ["@autometa/project/rewritten-maps", state(1, "@autometa/project")],
  ["@autometa/playwright-executor/bridge", state(1, "@autometa/playwright-executor")],
  ["@autometa/playwright-executor/console-redaction", state(1, "@autometa/playwright-executor")],
]);

/** Symbols that are not ours. */
const FOREIGN_KEYS: ReadonlySet<string> = new Set(["jest.asymmetricMatcher", "nodejs.util.inspect.custom", "Symbol.metadata"]);

/** Brands that a package other than the one in the key also reads, so that it needs no import of the owner. */
const READERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["@autometa/suite-tree/pack", ["@autometa/http"]],
  ["@autometa/suite-tree/wraps", ["@autometa/http", "@autometa/playwright"]],
  ["@autometa/suite-tree/failed-hook", ["@autometa/messages"]],
  ["@autometa/project/rewritten-maps", ["@autometa/scopes"]],
  ["@autometa/suite-tree/deferred-argument", ["@autometa/executor"]],
  ["@autometa/project/resolves-in-run", ["@autometa/cli"]],
]);

/** The platform's own properties of `globalThis` that a package may read. */
const PLATFORM: ReadonlySet<string> = new Set(["fetch", "process", "performance", "crypto", "structuredClone"]);

const OPTIONS: SeamOptions = { states: STATES, foreignKeys: FOREIGN_KEYS, readers: READERS, platform: PLATFORM };

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (SOURCE_FILE.test(name) && !TEST_FILE.test(name)) yield full;
  }
}

function packageSources(): SourceFile[] {
  const files: SourceFile[] = [];
  const packagesDir = join(repoRoot, "packages");
  for (const pkg of readdirSync(packagesDir)) {
    const srcDir = join(packagesDir, pkg, "src");
    try {
      if (!statSync(srcDir).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const file of walk(srcDir)) {
      files.push({ path: relative(repoRoot, file).split(sep).join("/"), text: readFileSync(file, "utf8") });
    }
  }
  return files;
}

const check = (text: string, path = "packages/x/src/a.ts", options: Partial<SeamOptions> = {}) =>
  checkSeams([{ path, text }], { ...OPTIONS, states: new Map(), ...options });

describe("the seams (D-114)", () => {
  // Reads and parses every package's sources synchronously: more than 5 s on a Windows runner, which Vitest 4 counts.
  it("hold in every package", () => {
    const problems = checkSeams(packageSources(), OPTIONS);
    expect(problems.map((problem) => `${problem.where} [${problem.rule}] ${problem.message}`)).toEqual([]);
  }, 30_000);

  it("have the 32 states of the record", () => {
    expect(STATES.size).toBe(32);
    // A state that never changed shape is at 1; the ones that did are listed with the version they were raised to.
    const raised = new Map([
      ["@autometa/executor/attachment-context", 2],
      ["@autometa/executor/step-scope", 2],
      ["@autometa/project/root", 2],
      ["@autometa/suite-tree/epoch", 2],
      ["@autometa/suite-tree/registry", 2],
    ]);
    for (const [name, entry] of STATES) {
      expect(entry.version, name).toBe(raised.get(name) ?? 1);
    }
    for (const [name, entry] of STATES) {
      expect(name.startsWith(`${entry.owner}/`)).toBe(true);
    }
  });
});

describe("checkSeams", () => {
  describe("symbol keys", () => {
    it("accepts @autometa/<this package>/<kebab-name>, with an optional version, and the keys that are not ours", () => {
      expect(
        check(`
          const a = Symbol.for("@autometa/x/node");
          const b = Symbol.for("@autometa/x/node-meta@2");
          const c = Symbol.for("jest.asymmetricMatcher");
          const d = Symbol.for("nodejs.util.inspect.custom");
        `)
      ).toEqual([]);
    });

    it("accepts the one key of the table in errors, and a brand a listed package reads", () => {
      expect(check(`const a = Symbol.for("@autometa/seams");`, "packages/errors/src/shared-state.ts")).toEqual([]);
      expect(check(`const a = Symbol.for("@autometa/suite-tree/wraps");`, "packages/http/src/a.ts")).toEqual([]);
    });

    it("refuses another style, another package's name, and a key that is not written in place", () => {
      const problems = check(`
        const a = Symbol.for("autometa:x:node");
        const b = Symbol.for("autometa.node");
        const c = Symbol.for("@autometa/y/node");
        const d = Symbol.for("@autometa/x/Node");
        const e = Symbol.for("@autometa/x/a/b");
        const f = Symbol.for(name);
        const g = Symbol.for("@autometa/seams");
        const h = Symbol.for("@autometa/suite-tree/wraps");
      `);
      expect(problems.map((problem) => problem.rule)).toEqual(Array(8).fill("symbol-key"));
    });
  });

  describe("string keys", () => {
    it("refuses a __AUTOMETA_ key, and accepts one in a template of generated code", () => {
      expect(check(`const KEY = "__AUTOMETA_STEP_SCOPE__";`).map((problem) => problem.rule)).toEqual(["string-key"]);
      expect(check("const code = `const __AUTOMETA_LOADERS = {};`;")).toEqual([]);
    });
  });

  describe("globalThis", () => {
    it("accepts the platform's own properties, however the global is typed", () => {
      expect(
        check(`
          const a = globalThis.fetch;
          const b = globalThis.process?.env;
          const c = (globalThis as { structuredClone?: <T>(value: T) => T }).structuredClone;
          const d = (globalThis as typeof globalThis & { crypto?: { randomUUID?: () => string } }).crypto;
          const e = globalThis.performance?.now;
        `)
      ).toEqual([]);
    });

    it("refuses state kept on it, and any other way of reaching one", () => {
      const problems = check(`
        const a = globalThis as unknown as Record<symbol, unknown>;
        const b = (globalThis as { [KEY]?: number })[KEY];
        const c = globalThis[KEY];
        const d = globalThis.something;
        globalThis.foo = 1;
      `);
      expect(problems.map((problem) => problem.rule)).toEqual(Array(5).fill("global-this"));
    });

    it("is for the helper to use, and nothing else", () => {
      expect(check(`const a = globalThis as unknown as Record<symbol, unknown>;`, "packages/errors/src/shared-state.ts")).toEqual([]);
    });
  });

  describe("sharedState calls", () => {
    const states = new Map([["@autometa/x/thing", state(2, "@autometa/x")]]);

    it("accepts a call that names a state of the table, with its version and the calling package", () => {
      expect(
        check(`const a = sharedState<number>("@autometa/x/thing", 2, "@autometa/x");`, "packages/x/src/a.ts", { states })
      ).toEqual([]);
      expect(
        check(`const a = sharedState<number>("@autometa/x/thing", 2, "@autometa/y");`, "packages/y/src/a.ts", { states }).map((problem) => problem.rule)
      ).toEqual(["shared-state-call"]);
    });

    it("refuses a name that is not in the table, another version, another owner, and a call that is not written in place", () => {
      const problems = check(
        `
          sharedState("@autometa/x/other", 1, "@autometa/x");
          sharedState("@autometa/x/thing", 1, "@autometa/x");
          sharedState("@autometa/x/thing", 2, "@autometa/z");
          sharedState(NAME, 2, "@autometa/x");
        `,
        "packages/x/src/a.ts",
        { states }
      );
      expect(problems.map((problem) => problem.rule)).toEqual(Array(4).fill("shared-state-call"));
    });

    it("takes the lifetime a state of the table has: process-lifetime states say so in the call, and no other does", () => {
      const lifetimes = new Map([
        ["@autometa/x/lasting", state(1, "@autometa/x", "process")],
        ["@autometa/x/thing", state(2, "@autometa/x")],
      ]);
      // Both written as the table says.
      expect(
        check(
          `
            sharedState("@autometa/x/lasting", 1, "@autometa/x", { lifetime: "process" });
            sharedState("@autometa/x/thing", 2, "@autometa/x");
          `,
          "packages/x/src/a.ts",
          { states: lifetimes }
        )
      ).toEqual([]);
      // A process state called without the option, a default state called with it, and an option that is not written in place.
      const problems = check(
        `
          sharedState("@autometa/x/lasting", 1, "@autometa/x");
          sharedState("@autometa/x/thing", 2, "@autometa/x", { lifetime: "process" });
          sharedState("@autometa/x/lasting", 1, "@autometa/x", options);
          sharedState("@autometa/x/lasting", 1, "@autometa/x", { lifetime: "global" });
        `,
        "packages/x/src/a.ts",
        { states: lifetimes }
      );
      expect(problems.map((problem) => problem.rule)).toEqual(Array(4).fill("shared-state-call"));
      expect(problems.map((problem) => problem.message).join("\n")).toMatch(/lifetime/u);
    });

    it("refuses a state of the table that its owner never keeps", () => {
      const problems = check(`const a = 1;`, "packages/x/src/a.ts", { states });
      expect(problems.map((problem) => problem.message)).toEqual([expect.stringContaining("has no sharedState call")]);
    });
  });
});
