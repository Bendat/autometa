import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runInThisContext } from "node:vm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { parseFormattedFrame } from "../call-site";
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

  it("does not ask a runner's prepareStackTrace for a frame an inline map already mapped", () => {
    const bundle = writeBundle(true);
    const { register } = createRequire(import.meta.url)(bundle) as { register: (scopes: Scopes) => void };
    const before = Error.prepareStackTrace;
    const host = vi.fn((_error: Error, frames: NodeJS.CallSite[]) => frames);
    const scopes = createScopes();
    try {
      Error.prepareStackTrace = host;
      register(scopes);
    } finally {
      Error.prepareStackTrace = before;
    }
    expect(host).not.toHaveBeenCalled();
    expect(scopes.plan().root.steps[0]?.source?.line).toBe(41);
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

  describe("a file the project loader rewrote and runs from memory", () => {
    const key = Symbol.for("@autometa/call-site/source-maps");
    const registry = (): Map<string, unknown> => {
      const holder = globalThis as { [k: symbol]: Map<string, unknown> | undefined };
      return (holder[key] ??= new Map<string, unknown>());
    };
    /** A map of the code that runs (the function wrapper takes line 1) to the file the author wrote. */
    const mapOfLineTwo = {
      version: 3,
      sources: ["till.ts"],
      names: [],
      mappings: ";AAAA",
    };

    it("maps a frame through the map the loader kept for its path", () => {
      const file = projectFile("src", "steps", "rewritten.ts");
      // `;AAAA` maps generated line 2, column 0 to line 1, column 0 of the author's file.
      registry().set(file, mapOfLineTwo);
      try {
        const scopes = createScopes();
        userFile(file, `scopes.given("a basket", () => undefined);`)(scopes);
        expect(scopes.plan().root.steps[0]?.source).toMatchObject({ file, line: 1 });
      } finally {
        registry().delete(file);
      }
    });

    it("keeps the frame as it is once the loader has forgotten the path", () => {
      const file = projectFile("src", "steps", "forgotten.ts");
      registry().set(file, mapOfLineTwo);
      registry().delete(file);
      const scopes = createScopes();
      userFile(file, `scopes.given("a basket", () => undefined);`)(scopes);
      expect(scopes.plan().root.steps[0]?.source).toMatchObject({ file, line: 2 });
    });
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

  it("skips every file of a package named in `through`, whichever folder it sits in, to reach the code that called it", async () => {
    const { captureCallSite } = await import("../index");
    const workspace = join(base, "through-workspace");
    const installedDir = join(workspace, "app", "node_modules", "@autometa", "fake-http", "dist");
    const sourceDir = join(workspace, "packages", "fake-http", "src");
    mkdirSync(installedDir, { recursive: true });
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(workspace, "app", "node_modules", "@autometa", "fake-http", "package.json"), JSON.stringify({ name: "@autometa/fake-http" }));
    writeFileSync(join(workspace, "packages", "fake-http", "package.json"), JSON.stringify({ name: "@autometa/fake-http" }));
    writeFileSync(join(workspace, "app", "package.json"), JSON.stringify({ name: "cafe-app", private: true }));
    type Capture = typeof captureCallSite;
    type Call = (capture: Capture, options: Parameters<Capture>[0]) => ReturnType<Capture>;
    const inside = (file: string): Call =>
      runInThisContext(`(function (capture, options) {\n  return capture(options);\n})`, { filename: file }) as Call;
    const user = join(workspace, "app", "node.ts");
    const caller = runInThisContext(`(function (library, capture, options) {\n\n  return library(capture, options);\n})`, {
      filename: user,
    }) as (library: Call, capture: Capture, options: Parameters<Capture>[0]) => ReturnType<Capture>;
    const options = { through: ["@autometa/fake-http"] };
    // The package's built files (installed) and its source files (a workspace) are both its own.
    for (const file of [join(installedDir, "index.js"), join(sourceDir, "index.ts")]) {
      expect(caller(inside(file), captureCallSite, options)).toMatchObject({ file: user, line: 3 });
      expect(caller(inside(file), captureCallSite, { registeredBy: "library", ...options })).toMatchObject({ file: user, line: 3 });
    }
    // Without it, the source of a package that is not a registering one is the answer (a project's own files may live there).
    expect(caller(inside(join(sourceDir, "index.ts")), captureCallSite, {})).toMatchObject({ file: join(sourceDir, "index.ts"), line: 2 });
    // A package of another name is not skipped.
    expect(caller(inside(join(sourceDir, "index.ts")), captureCallSite, { through: ["@autometa/other"] })).toMatchObject({
      file: join(sourceDir, "index.ts"),
    });
  });

  it("exports captureCallSite for the packages that register on a user's behalf", async () => {
    const { captureCallSite } = await import("../index");
    expect(captureCallSite()).toMatchObject({ file: expect.any(String) });
  });
});

describe("reading a frame from a runner's formatted stack", () => {
  const stack = (...lines: string[]): string => ["Error", ...lines.map((line) => `    ${line}`)].join("\n");

  const file = projectFile("src", "a.steps.ts");
  const spaced = projectFile("my app (copy)", "a.steps.ts");

  it("reads a named frame, with its line and column", () => {
    expect(parseFormattedFrame(stack(`at Object.<anonymous> (${file}:35:11)`))).toEqual({
      file,
      line: 35,
      column: 11,
    });
  });

  it("reads an anonymous frame, and an async or constructor one", () => {
    expect(parseFormattedFrame(stack(`at ${file}:7:3`))).toMatchObject({ line: 7, column: 3 });
    expect(parseFormattedFrame(stack(`at async run (${file}:8:4)`))).toMatchObject({ line: 8 });
    expect(parseFormattedFrame(stack(`at new Suite (${file}:9:5)`))).toMatchObject({ line: 9 });
  });

  it("reads a frame without a column", () => {
    const frame = parseFormattedFrame(stack(`at fn (${file}:12)`));
    expect(frame).toEqual({ file, line: 12 });
  });

  it("keeps the drive letter of a Windows path, so its line and column are not read from the drive", () => {
    const named = parseFormattedFrame(stack("at fn (C:\\repo\\src\\a.steps.ts:35:11)"));
    const bare = parseFormattedFrame(stack("at C:\\repo\\src\\a.steps.ts:4:2"));
    expect(named).toMatchObject({ line: 35, column: 11 });
    expect(bare).toMatchObject({ line: 4, column: 2 });
    // On Windows the path is absolute and kept as written; elsewhere it is not a path and is resolved like any relative one.
    expect(named?.file.endsWith("a.steps.ts")).toBe(true);
    if (process.platform === "win32") {
      expect(named?.file).toBe("C:\\repo\\src\\a.steps.ts");
    }
  });

  it("turns a file URL into a path", () => {
    const url = pathToFileURL(file).href;
    expect(parseFormattedFrame(stack(`at fn (${url}:21:6)`))).toEqual({
      file,
      line: 21,
      column: 6,
    });
  });

  it("keeps a folder name with spaces and brackets", () => {
    expect(parseFormattedFrame(stack(`at ${spaced}:5:1`))).toMatchObject({
      file: spaced,
      line: 5,
    });
    expect(parseFormattedFrame(stack(`at fn (${spaced}:5:1)`))).toMatchObject({
      file: spaced,
      line: 5,
    });
  });

  it("reads only the first frame", () => {
    expect(parseFormattedFrame(stack("at a (/x/one.ts:1:1)", "at b (/x/two.ts:2:2)"))).toMatchObject({ line: 1 });
  });

  it("gives nothing for a stack it cannot read", () => {
    expect(parseFormattedFrame("Error")).toBeUndefined();
    expect(parseFormattedFrame(stack("at <anonymous>"))).toBeUndefined();
    expect(parseFormattedFrame(stack("at fn (native)"))).toBeUndefined();
  });
});

describe("a runner that maps stacks itself", () => {
  const stepsFile = projectFile("src", "steps", "mapped.steps.ts");
  const register = userFile(stepsFile, `scopes.given("a mapped step", () => undefined);`);

  /** A `prepareStackTrace` like the one Vitest and Jest install: it formats a stack with every frame moved by `shift` lines. */
  const installHost = (format: (frames: NodeJS.CallSite[]) => unknown): (() => void) => {
    const before = Error.prepareStackTrace;
    Error.prepareStackTrace = (_error, frames) => format(frames);
    return () => {
      Error.prepareStackTrace = before;
    };
  };
  const shifted = (shift: number) => (frames: NodeJS.CallSite[]) =>
    `Error\n${frames
      .map((frame) => `    at ${frame.getFunctionName() ?? "<anonymous>"} (${frame.getFileName()}:${(frame.getLineNumber() ?? 0) + shift}:9)`)
      .join("\n")}`;

  const capture = (): SourceRef | undefined => {
    const scopes = createScopes();
    register(scopes);
    return scopes.plan().root.steps[0]?.source;
  };

  it("records the line and column the runner maps the frame to", () => {
    const restore = installHost(shifted(33));
    try {
      expect(capture()).toEqual({ file: stepsFile, line: 35, column: 9 });
    } finally {
      restore();
    }
  });

  it("records the position the engine gives when the runner returns something else than a string", () => {
    const restore = installHost((frames) => frames);
    try {
      expect(capture()).toMatchObject({ file: stepsFile, line: 2 });
    } finally {
      restore();
    }
  });

  it("records the position the engine gives when the runner throws or formats a line that cannot be read", () => {
    let restore = installHost(() => {
      throw new Error("no map");
    });
    try {
      expect(capture()).toMatchObject({ file: stepsFile, line: 2 });
    } finally {
      restore();
    }
    restore = installHost(() => "Error\n    at <anonymous>");
    try {
      expect(capture()).toMatchObject({ file: stepsFile, line: 2 });
    } finally {
      restore();
    }
  });

  it("leaves the runner's function in place afterwards", () => {
    const restore = installHost(shifted(0));
    const installed = Error.prepareStackTrace;
    try {
      capture();
      expect(Error.prepareStackTrace).toBe(installed);
    } finally {
      restore();
    }
  });
});
