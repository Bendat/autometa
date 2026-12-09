import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runInThisContext } from "node:vm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { createScopes } from "../index";
import type { SourceRef } from "../types";

type Scopes = ReturnType<typeof createScopes>;

/** An absolute project path in the host's own form (`C:\\...\\virtual\\project` on Windows), not a hard-coded POSIX one. It is outside the repository, whose packages are skipped as Autometa's own. */
const projectFile = (...parts: string[]): string => resolve(tmpdir(), "virtual", "project", ...parts);

/**
 * Registrations made from this test file would be skipped (it lives in `packages/scopes/`), so
 * the user's step file is simulated: a script compiled under a project file name.
 */
const userFile = (file: string, body: string): ((scopes: Scopes) => void) =>
  runInThisContext(`(function (scopes) {\n${body}\n})`, { filename: file }) as (scopes: Scopes) => void;

describe("step and hook source capture", () => {
  const ordersFile = projectFile("src", "steps", "orders.steps.ts");
  const hooksFile = projectFile("src", "steps", "hooks.ts");

  it("points a step registered with scopes.given at the user's file and line", () => {
    const scopes = createScopes();
    userFile(
      ordersFile,
      `scopes.given("a customer", () => undefined);
scopes.when("they order", () => undefined);`
    )(scopes);
    const [given, when] = scopes.plan().root.steps;
    expect(given?.source?.file).toBe(ordersFile);
    expect(given?.source?.line).toBe(2);
    expect(when?.source).toMatchObject({ file: ordersFile, line: 3 });
  });

  it("records hooks the same way", () => {
    const scopes = createScopes();
    userFile(hooksFile, `scopes.beforeScenario("reset", () => undefined);`)(scopes);
    expect(scopes.plan().root.hooks[0]?.source).toMatchObject({
      file: hooksFile,
      line: 2,
    });
  });

  it("records the source a library gives with a hook, instead of capturing one", () => {
    const scopes = createScopes();
    userFile(hooksFile, `scopes.beforeScenario("reset", () => undefined, { source: { file: "src/cafe.steps.ts", line: 36, column: 6 } });`)(scopes);
    expect(scopes.plan().root.hooks[0]?.source).toEqual({ file: "src/cafe.steps.ts", line: 36, column: 6 });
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
    expect(source?.file.replace(/\\/gu, "/")).not.toContain("/packages/scopes/");
  });
});

describe("bundles outside the CLI's cache folders", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-custom-bundle-")));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const writeBundleIn = (folder: string, withMap: boolean, name: string): string => {
    mkdirSync(folder, { recursive: true });
    const map = {
      version: 3,
      sources: ["original/checkout.steps.ts"],
      sourcesContent: [""],
      names: [],
      mappings: "AAAA;AAAA;AAwCA",
    };
    const inline = `//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}`;
    const file = join(folder, name);
    writeFileSync(
      file,
      `exports.register = function (scopes) {\n\n  scopes.given("a basket", () => undefined);\n};\n${withMap ? inline : ""}\n`
    );
    return file;
  };

  const register = (bundle: string): SourceRef | undefined => {
    const loaded = createRequire(import.meta.url)(bundle) as { register: (scopes: Scopes) => void };
    const scopes = createScopes();
    loaded.register(scopes);
    return scopes.plan().root.steps[0]?.source;
  };

  it("maps a bundle with an inline source map in a custom cache folder", () => {
    const bundle = writeBundleIn(join(base, "custom-cache", "modules"), true, "a.cjs");
    const source = register(bundle);
    expect(source?.file).toBe(join(base, "custom-cache", "modules", "original", "checkout.steps.ts"));
    expect(source?.line).toBe(41);
  });

  it("keeps the frame of a file without an inline map, wherever it is", () => {
    const bundle = writeBundleIn(join(base, "plain"), false, "b.cjs");
    expect(register(bundle)).toMatchObject({ file: bundle, line: 3 });
  });

  it("keeps the bundle frame when the inline map cannot be read", () => {
    const folder = join(base, "broken");
    mkdirSync(folder, { recursive: true });
    const bundle = join(folder, "c.cjs");
    writeFileSync(
      bundle,
      `exports.register = function (scopes) {\n  scopes.given("a basket", () => undefined);\n};\n//# sourceMappingURL=data:application/json;base64,bm90LWpzb24=\n`
    );
    expect(register(bundle)).toMatchObject({ file: bundle, line: 2 });
  });

  it("reads a file once for all the steps it registers", () => {
    const bundle = writeBundleIn(join(base, "once"), true, "d.cjs");
    const loaded = createRequire(import.meta.url)(bundle) as { register: (scopes: Scopes) => void };
    const scopes = createScopes();
    loaded.register(scopes); // first capture reads and caches the file
    const reads = vi.spyOn(createRequire(import.meta.url)("node:fs") as typeof import("node:fs"), "readFileSync");
    try {
      loaded.register(scopes);
      loaded.register(scopes);
      expect(reads.mock.calls.filter(([file]) => file === bundle)).toHaveLength(0);
      // Guard: a spy that sees nothing proves nothing. A fresh file is read through it once.
      register(writeBundleIn(join(base, "once-probe"), true, "e.cjs"));
      expect(reads.mock.calls.length).toBeGreaterThan(0);
    } finally {
      reads.mockRestore();
    }
  });
});

describe("folders named like Autometa's own", () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-lookalike-")));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  it("treats a user's packages/runner and packages/scopes folders as the user's code", () => {
    const scopes = createScopes();
    for (const folder of ["runner", "scopes"]) {
      const dir = join(base, "my-repo", "packages", folder, "steps");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(base, "my-repo", "packages", folder, "package.json"), JSON.stringify({ name: `my-${folder}` }));
      const file = join(dir, "x.steps.ts");
      userFile(file, `scopes.given("a step in ${folder}", () => undefined);`)(scopes);
    }
    const [runner, scopesStep] = scopes.plan().root.steps;
    expect(runner?.source).toMatchObject({ file: join(base, "my-repo", "packages", "runner", "steps", "x.steps.ts"), line: 2 });
    expect(scopesStep?.source?.file).toBe(join(base, "my-repo", "packages", "scopes", "steps", "x.steps.ts"));
  });

  it("still skips the files of the real @autometa/scopes and @autometa/runner packages", () => {
    const scopes = createScopes();
    const dir = join(base, "workspace", "packages", "runner", "src");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(base, "workspace", "packages", "runner", "package.json"), JSON.stringify({ name: "@autometa/runner" }));
    const library = join(dir, "steps.ts");
    const user = join(base, "workspace", "app", "steps.ts");
    const wrapper = runInThisContext(`(function (scopes) {\n  scopes.given("wrapped", () => undefined);\n})`, {
      filename: library,
    }) as (scopes: Scopes) => void;
    const caller = runInThisContext(`(function (wrapper, scopes) {\n\n  wrapper(scopes);\n})`, { filename: user }) as (
      wrapper: (scopes: Scopes) => void,
      scopes: Scopes
    ) => void;
    caller(wrapper, scopes);
    expect(scopes.plan().root.steps[0]?.source).toMatchObject({ file: user, line: 3 });
  });

  it("skips the source files of the real @autometa/suite-tree package, which registers steps for the user", () => {
    const scopes = createScopes();
    const dir = join(base, "workspace", "packages", "suite-tree", "src");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(base, "workspace", "packages", "suite-tree", "package.json"), JSON.stringify({ name: "@autometa/suite-tree" }));
    const library = join(dir, "node.ts");
    const user = join(base, "workspace", "app", "steps.ts");
    const wrapper = runInThisContext(`(function (scopes) {\n  scopes.given("wrapped", () => undefined);\n})`, {
      filename: library,
    }) as (scopes: Scopes) => void;
    const caller = runInThisContext(`(function (wrapper, scopes) {\n\n  wrapper(scopes);\n})`, { filename: user }) as (
      wrapper: (scopes: Scopes) => void,
      scopes: Scopes
    ) => void;
    caller(wrapper, scopes);
    expect(scopes.plan().root.steps[0]?.source).toMatchObject({ file: user, line: 3 });
  });

  it("keeps the first frame of a step pack that ships in an @autometa package when the registration is for a library", async () => {
    const { captureCallSite } = await import("../index");
    const workspace = join(base, "library-workspace");
    const registrarDir = join(workspace, "packages", "suite-tree", "src");
    const packDir = join(workspace, "app", "node_modules", "@autometa", "fake-steps", "dist");
    mkdirSync(registrarDir, { recursive: true });
    mkdirSync(packDir, { recursive: true });
    writeFileSync(join(workspace, "packages", "suite-tree", "package.json"), JSON.stringify({ name: "@autometa/suite-tree" }));
    writeFileSync(join(workspace, "app", "node_modules", "@autometa", "fake-steps", "package.json"), JSON.stringify({ name: "@autometa/fake-steps" }));
    const registrar = join(registrarDir, "packs.ts");
    const packFile = join(packDir, "index.js");
    const user = join(workspace, "app", "node.ts");
    type Capture = typeof captureCallSite;
    const register = runInThisContext(`(function (capture, options) {\n  return capture(options);\n})`, { filename: registrar }) as (
      capture: Capture,
      options: Parameters<Capture>[0]
    ) => ReturnType<Capture>;
    const pack = runInThisContext(`(function (register, capture, options) {\n  return register(capture, options);\n})`, { filename: packFile }) as (
      register: typeof register,
      capture: Capture,
      options: Parameters<Capture>[0]
    ) => ReturnType<Capture>;
    const attach = runInThisContext(`(function (pack, register, capture, options) {\n\n  return pack(register, capture, options);\n})`, {
      filename: user,
    }) as (pack: unknown, register: unknown, capture: Capture, options: Parameters<Capture>[0]) => ReturnType<Capture>;
    // For a user's own registration, an @autometa frame is never the answer: the pack's file is skipped, and the user's is found.
    expect(attach(pack, register, captureCallSite, undefined)).toMatchObject({ file: user, line: 3 });
    // For a library's registration, the pack's own file is the location, not a frame inside the registering package.
    expect(attach(pack, register, captureCallSite, { registeredBy: "library" })).toMatchObject({ file: packFile, line: 2 });
  });

  it("exports captureCallSite for the packages that register on a user's behalf", async () => {
    const { captureCallSite } = await import("../index");
    expect(captureCallSite()).toMatchObject({ file: expect.any(String) });
  });
});
