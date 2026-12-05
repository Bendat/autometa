import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInThisContext } from "node:vm";
import { afterAll, describe, expect, it } from "vitest";

import { createScopes } from "../index";

type Scopes = ReturnType<typeof createScopes>;

/**
 * Registrations made from this test file would be skipped (it lives in `packages/scopes/`), so
 * the user's step file is simulated: a script compiled under a project file name.
 */
const userFile = (file: string, body: string): ((scopes: Scopes) => void) =>
  runInThisContext(`(function (scopes) {\n${body}\n})`, { filename: file }) as (scopes: Scopes) => void;

describe("step and hook source capture", () => {
  it("points a step registered with scopes.given at the user's file and line", () => {
    const scopes = createScopes();
    userFile(
      "/virtual/project/src/steps/orders.steps.ts",
      `scopes.given("a customer", () => undefined);
scopes.when("they order", () => undefined);`
    )(scopes);
    const [given, when] = scopes.plan().root.steps;
    expect(given?.source?.file).toBe("/virtual/project/src/steps/orders.steps.ts");
    expect(given?.source?.line).toBe(2);
    expect(when?.source).toMatchObject({ file: "/virtual/project/src/steps/orders.steps.ts", line: 3 });
  });

  it("records hooks the same way", () => {
    const scopes = createScopes();
    userFile("/virtual/project/src/steps/hooks.ts", `scopes.beforeScenario("reset", () => undefined);`)(scopes);
    expect(scopes.plan().root.hooks[0]?.source).toMatchObject({
      file: "/virtual/project/src/steps/hooks.ts",
      line: 2,
    });
  });

  it("skips an Autometa package that is not in the path patterns", () => {
    const scopes = createScopes();
    const base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-callsite-")));
    try {
      const libraryFolder = join(base, "libs", "toolkit", "dist");
      mkdirSync(libraryFolder, { recursive: true });
      writeFileSync(join(base, "libs", "toolkit", "package.json"), JSON.stringify({ name: "@autometa/toolkit" }));
      const library = join(libraryFolder, "index.js");
      const user = join(base, "src", "steps.ts");
      // user code -> library wrapper -> scopes.given
      const wrapper = runInThisContext(
        `(function (scopes) {\n  scopes.given("wrapped", () => undefined);\n})`,
        { filename: library }
      ) as (scopes: Scopes) => void;
      const caller = runInThisContext(
        `(function (wrapper, scopes) {\n\n  wrapper(scopes);\n})`,
        { filename: user }
      ) as (wrapper: (scopes: Scopes) => void, scopes: Scopes) => void;
      caller(wrapper, scopes);
      expect(scopes.plan().root.steps[0]?.source).toMatchObject({ file: user, line: 3 });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("step files compiled by the CLI", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-bundle-")));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  /**
   * A bundle in the CLI's cache folder: generated line 3 maps to line 41 of `src/steps/menu.steps.ts`
   * (source-map mapping `AAAA;AAAA;AAwCA`: line, line, then +40 lines).
   */
  const writeBundle = (withMap: boolean): string => {
    const folder = join(base, withMap ? "mapped" : "unmapped", "node_modules", ".cache", "autometa", "modules", "cjs");
    mkdirSync(folder, { recursive: true });
    const map = {
      version: 3,
      sources: ["../../../../../src/steps/menu.steps.ts"],
      sourcesContent: [""],
      names: [],
      mappings: "AAAA;AAAA;AAwCA",
    };
    const inline = `//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}`;
    const file = join(folder, "__modules__.cjs");
    writeFileSync(
      file,
      `exports.register = function (scopes) {\n\n  scopes.given("the menu is open", () => undefined);\n};\n${withMap ? inline : ""}\n`
    );
    return file;
  };

  it("maps a frame in the bundle back to the user's source file and line", () => {
    const bundle = writeBundle(true);
    const { register } = createRequire(import.meta.url)(bundle) as { register: (scopes: Scopes) => void };
    const scopes = createScopes();
    register(scopes);
    const source = scopes.plan().root.steps[0]?.source;
    expect(source?.file).toBe(join(base, "mapped", "src", "steps", "menu.steps.ts"));
    expect(source?.line).toBe(41);
  });

  it("keeps the bundle frame, never the registering library, when the bundle has no source map", () => {
    const bundle = writeBundle(false);
    const { register } = createRequire(import.meta.url)(bundle) as { register: (scopes: Scopes) => void };
    const scopes = createScopes();
    register(scopes);
    const source = scopes.plan().root.steps[0]?.source;
    expect(source?.file).toBe(bundle);
    expect(source?.file).not.toContain("/packages/scopes/");
  });
});

describe("isMappedBundlePath", () => {
  it("is true for the CLI's cache folders and false for any other", async () => {
    const { isMappedBundlePath } = await import("../index");
    expect(isMappedBundlePath("/repo/node_modules/.cache/autometa/modules/cjs/__modules__.cjs")).toBe(true);
    expect(isMappedBundlePath("/repo/.autometa/cache/modules/cjs/__modules__.cjs")).toBe(true);
    expect(isMappedBundlePath("C:\\repo\\.autometa-cli\\cache\\modules\\cjs\\__modules__.cjs")).toBe(true);
    expect(isMappedBundlePath("/repo/elsewhere/modules/cjs/__modules__.cjs")).toBe(false);
  });
});
