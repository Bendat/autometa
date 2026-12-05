import childProcess from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import jiti from "jiti";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ProjectError } from "../diagnostics";
import { loadProject, resolveLoadedProject } from "../load";
import { importIntrospected, type IntrospectedImport } from "../introspect";
import { INTROSPECTION_STATE_KEY, guardIntrospection, isIntrospecting } from "../introspect-guard";

const load = createRequire(import.meta.url);

let base: string;
let root: string;
const realSpawn = childProcess.spawn;
const realConnect = net.Socket.prototype.connect;
const realListen = net.Server.prototype.listen;

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-introspect-")));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

/** Writes a project of CommonJS files and returns the absolute paths in the order given. */
const project = (files: Record<string, string>): string[] => {
  root = realpathSync(mkdtempSync(join(base, "p-")));
  return Object.entries(files).map(([path, content]) => {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
    return target;
  });
};

const run = (files: string[], detectors: "error" | "warn" = "warn", temp?: string): Promise<IntrospectedImport> =>
  importIntrospected(files, (file) => load(file), {
    root,
    detectors,
    ...(temp ? { temp } : {}),
    display: (file) => file.slice(root.length + 1),
  });

const codes = (result: IntrospectedImport): string[] => result.diagnostics.map((diagnostic) => diagnostic.code);

describe("introspection mode", () => {
  it("imports a clean file with no findings", async () => {
    const files = project({ "steps/clean.cjs": "module.exports = { steps: [] };" });
    const result = await run(files);
    expect(result.diagnostics).toEqual([]);
    expect(result.incomplete).toEqual([]);
    expect(result.imported).toEqual([{ steps: [] }]);
  });

  it("blocks a spawn (AM1103), names the file and line, and leaves the process alone", async () => {
    const files = project({
      "steps/spawns.cjs": "const { spawn } = require('node:child_process');\nspawn('true');\nmodule.exports = 1;",
    });
    const result = await run(files);
    expect(codes(result)).toEqual(["AM1103"]);
    expect(result.diagnostics[0]).toMatchObject({ severity: "warning", file: "steps/spawns.cjs", line: 2, detail: "true" });
    expect(result.incomplete).toEqual(files);
    expect(childProcess.spawn).toBe(realSpawn);
  });

  it("shows every file with forward slashes, whatever the display function returns", async () => {
    const files = project({ "steps/spawns.cjs": "require('node:child_process').spawn('true');" });
    const result = await importIntrospected(files, (file) => load(file), {
      root,
      detectors: "warn",
      display: (file) => file.slice(root.length + 1).split("/").join("\\"),
    });
    expect(result.diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["steps/spawns.cjs"]);
  });

  it("blocks a connection (AM1101) and a server (AM1101), restoring net afterwards", async () => {
    const files = project({
      "steps/connects.cjs": "require('node:net').connect(54321, '127.0.0.1');",
      "steps/listens.cjs": "require('node:http').createServer().listen(0);",
    });
    const result = await run(files);
    expect(codes(result)).toEqual(["AM1101", "AM1101"]);
    expect(result.diagnostics[0]?.detail).toBe("127.0.0.1:54321");
    expect(result.incomplete).toEqual(files);
    expect(net.Socket.prototype.connect).toBe(realConnect);
    expect(net.Server.prototype.listen).toBe(realListen);
  });

  it("blocks a write outside the temp folder (AM1104) and allows one inside it", async () => {
    const other = realpathSync(mkdtempSync(join(base, "tmp-")));
    const files = project({
      "steps/writes.cjs": `require('node:fs').writeFileSync(require('node:path').join(${JSON.stringify(join(base, "out.txt"))}), 'x');`,
      "steps/writes-temp.cjs": `require('node:fs').writeFileSync(require('node:path').join(${JSON.stringify(other)}, 'ok.txt'), 'x');`,
    });
    // The project sits inside the real temp folder, so name another folder as "the temp folder" for this load.
    const result = await run(files, "warn", other);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file])).toEqual([["AM1104", "steps/writes.cjs"]]);
    expect(result.incomplete).toEqual([files[0]]);
  });

  it("records an env read from a project file and lets it through under 'warn' (AM1102)", async () => {
    const files = project({ "steps/env.cjs": "module.exports = { url: process.env.AUTOMETA_TEST_URL ?? 'none' };" });
    const result = await run(files);
    expect(codes(result)).toEqual(["AM1102"]);
    expect(result.diagnostics[0]).toMatchObject({ severity: "warning", detail: "AUTOMETA_TEST_URL", line: 1 });
    expect(result.imported).toEqual([{ url: "none" }]);
    expect(result.incomplete).toEqual([]);
  });

  it("makes every detector finding an error under 'error', and stops an env read", async () => {
    const files = project({ "steps/env.cjs": "module.exports = process.env.AUTOMETA_TEST_URL;" });
    const result = await run(files, "error");
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([["AM1102", "error"]]);
    expect(result.incomplete).toEqual(files);
  });

  it("does not blame a dependency for reading env", async () => {
    const files = project({
      "node_modules/dep/index.js": "module.exports = process.env.AUTOMETA_TEST_DEP ?? 'x';",
      "steps/uses-dep.cjs": "module.exports = require('dep');",
    });
    const result = await run(files.slice(1));
    expect(codes(result)).toEqual([]);
  });

  it("flags a timer left running (AM1105) and stays quiet about an unref'd one", async () => {
    const files = project({
      "steps/timer.cjs": "globalThis.__autometaTimer = setInterval(() => {}, 1000);",
      "steps/quiet.cjs": "setInterval(() => {}, 1000).unref();",
    });
    try {
      const result = await run(files);
      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file, diagnostic.detail])).toEqual([
        ["AM1105", "steps/timer.cjs", "Timeout"],
      ]);
    } finally {
      clearInterval((globalThis as { __autometaTimer?: NodeJS.Timeout }).__autometaTimer);
    }
  });

  it("reports a file that throws (AM1109), goes on to the next, and restores the built-ins", async () => {
    const files = project({
      "steps/a.cjs": "throw new Error('boom');",
      "steps/b.cjs": "module.exports = { ok: true };",
    });
    const result = await run(files);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ code: "AM1109", severity: "error", file: "steps/a.cjs" });
    expect(result.diagnostics[0]?.detail).toContain("boom");
    expect(result.imported).toEqual([{ ok: true }]);
    expect(result.incomplete).toEqual([files[0]]);
    expect(isIntrospecting()).toBe(false);
  });

  it("does not report AM1109 on top of the blocked call a file then failed on", async () => {
    const files = project({
      "steps/spawns.cjs": "require('node:child_process').execSync('true');",
    });
    expect(codes(await run(files))).toEqual(["AM1103"]);
  });

  it("still reports AM1109 for a file that read env and then threw, because the env read did not stop it", async () => {
    const files = project({ "steps/needs-env.cjs": "if (!process.env.AUTOMETA_TEST_UNSET) { throw new Error('not configured'); }" });
    const result = await run(files);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([
      ["AM1102", "warning"],
      ["AM1109", "error"],
    ]);
  });

  it("makes Autometa's own guard an error under either strictness (AM1108)", async () => {
    (globalThis as { __guard?: () => void }).__guard = () => guardIntrospection("Building the http fixture");
    try {
      const files = project({ "steps/fixture.cjs": "globalThis.__guard();" });
      for (const detectors of ["warn", "error"] as const) {
        const result = await run(files, detectors);
        expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.line])).toEqual([["AM1108", "error", 1]]);
        expect(result.incomplete).toEqual(files);
      }
    } finally {
      delete (globalThis as { __guard?: () => void }).__guard;
    }
    expect(() => guardIntrospection("outside a load")).not.toThrow();
    expect((globalThis as Record<symbol, unknown>)[INTROSPECTION_STATE_KEY]).toBeUndefined();
  });

  it("names the file and the line of a TypeScript file loaded through jiti", async () => {
    const files = project({
      "steps/typed.ts": "const url: string = process.env.AUTOMETA_TEST_URL ?? 'x';\n\nrequire('node:net').connect(1, '127.0.0.1');\nexport const steps = url;\n",
    });
    const loader = jiti(root, { interopDefault: true });
    const result = await importIntrospected(files, (file) => loader(file), { root, detectors: "warn", display: (file) => file.slice(root.length + 1) });
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file, diagnostic.line])).toEqual([
      ["AM1102", "steps/typed.ts", 1],
      ["AM1101", "steps/typed.ts", 3],
    ]);
  });

  it("shows a thrown error with the project's own frames, relative to the root", async () => {
    const files = project({ "steps/broken.ts": "const x: number = 1;\nthrow new Error('the ledger is offline');\n" });
    const loader = jiti(root, { interopDefault: true });
    const result = await importIntrospected(files, (file) => loader(file), { root, detectors: "warn", display: (file) => file.slice(root.length + 1) });
    expect(result.diagnostics[0]?.detail).toBe("Error: the ledger is offline\n    at steps/broken.ts:2:7");
  });

  it("runs one load at a time", async () => {
    const files = project({ "steps/clean.cjs": "module.exports = 1;" });
    const results = await Promise.all([run(files), run(files), run(files)]);
    expect(results.map((result) => result.imported)).toEqual([[1], [1], [1]]);
  });
});

describe("loadProject in introspection mode", () => {
  const config = `import { defineConfig } from "@autometa/config";
export default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });
`;
  const feature = "Feature: Orders\n  Scenario: Place\n    Given a basket\n";

  const setup = (steps: Record<string, string>): string => {
    root = realpathSync(mkdtempSync(join(base, "l-")));
    const files: Record<string, string> = { "autometa.config.ts": config, "features/orders.feature": feature };
    for (const [name, text] of Object.entries(steps)) {
      files[`steps/${name}`] = text;
    }
    for (const [path, content] of Object.entries(files)) {
      const target = join(root, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    return root;
  };

  it("puts the findings on the model, marks the file incomplete and keeps loading", async () => {
    const cwd = setup({
      "a.steps.ts": "throw new Error('boom');\n",
      "b.steps.ts": "export const fine = 1;\n",
      "c.steps.ts": "const x = process.env.AUTOMETA_TEST_URL;\nexport { x };\n",
    });
    const loaded = await loadProject({ cwd, definitions: true, mode: "introspect", detectors: "warn", fingerprints: false });
    expect(loaded.incomplete).toEqual(["steps/a.steps.ts"]);
    const model = resolveLoadedProject(loaded);
    expect(model.diagnostics.map((d) => [d.code, d.severity, d.file, d.line])).toEqual([
      ["AM1109", "error", "steps/a.steps.ts", undefined],
      ["AM1102", "warning", "steps/c.steps.ts", 1],
    ]);
  });

  it("shares a module between the files of one load, and runs the files again for the next load", async () => {
    const counter = globalThis as { __autometaShared?: number };
    counter.__autometaShared = 0;
    const cwd = setup({
      "shared.ts": "(globalThis as { __autometaShared?: number }).__autometaShared = ((globalThis as { __autometaShared?: number }).__autometaShared ?? 0) + 1;\nexport const value = 1;\n",
      "a.steps.ts": "import { value } from './shared';\nexport const a = value;\n",
      "b.steps.ts": "import { value } from './shared';\nexport const b = value;\n",
    });
    const options = { cwd, definitions: true, mode: "introspect", detectors: "warn", fingerprints: false } as const;
    await loadProject(options);
    expect(counter.__autometaShared).toBe(1);
    await loadProject(options);
    expect(counter.__autometaShared).toBe(2);
    delete counter.__autometaShared;
  });

  it("throws on the first failing file without the mode, as before", async () => {
    const cwd = setup({ "a.steps.ts": "throw new Error('boom');\n" });
    await expect(loadProject({ cwd, definitions: true, fingerprints: false })).rejects.toThrow(/boom/u);
  });

  it("gives AM11xx errors exit code 3, above the 2 of a selection error", async () => {
    const error = new ProjectError([
      { code: "AM1201", severity: "error", message: "unknown group" },
      { code: "AM1109", severity: "error", message: "threw" },
    ]);
    expect(error.exitCode).toBe(3);
  });
});
