import childProcess, { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import jiti from "jiti";
import { sharedState } from "@autometa/errors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ProjectError, exitCodeOfDiagnostics } from "../diagnostics";
import { loadProject, resolveLoadedProject } from "../load";
import { importIntrospected, type IntrospectedImport } from "../introspect";
import { guardIntrospection, introspectionState, isIntrospecting } from "../introspect-guard";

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

/** `run` with the loader the preflight uses (jiti), which is the one that hoists imports. */
const runWithJiti = (files: string[]): Promise<IntrospectedImport> => {
  const loader = jiti(root, { interopDefault: true, cache: false, requireCache: false });
  return importIntrospected(files, (file) => loader(file), {
    root,
    detectors: "warn",
    display: (file) => file.slice(root.length + 1),
  });
};

const codes = (result: IntrospectedImport): string[] => result.diagnostics.map((diagnostic) => diagnostic.code);

/** `value` as a literal in a generated script: quoted, with `<`, U+2028 and U+2029 escaped. It reads as the same value. */
const toCodeLiteral = (value: unknown): string =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

describe("values written into a child script", () => {
  it("cannot break out of their literals, and read as the same values", () => {
    const hostile = ["</script><script>", "a\u2028b\u2029c", `"'\`\${x}\\`];
    const literal = toCodeLiteral(hostile);
    expect(literal).not.toMatch(/[<\u2028\u2029]/u);
    expect(JSON.parse(literal)).toEqual(hostile);
  });
});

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

  it("describes the endpoint of a connection or a server in each form Node accepts", async () => {
    const files = project({
      "steps/path.cjs": "require('node:net').connect('/tmp/gateway.sock');",
      "steps/options.cjs": "require('node:net').connect({ host: 'gateway.local', port: 4000 });",
      "steps/bare.cjs": "require('node:net').connect({ port: 4001 });",
      "steps/port-host.cjs": "require('node:net').connect(4002, 'gateway.local');",
      "steps/port.cjs": "require('node:net').connect(4003);",
      "steps/listen-path.cjs": "require('node:http').createServer().listen('/tmp/server.sock');",
      "steps/listen-array.cjs": "const net = require('node:net'); new net.Server().listen([{ port: 4004 }]);",
      "steps/listen-none.cjs": "new (require('node:net').Server)().listen();",
    });
    const result = await run(files);
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail)).toEqual([
      "/tmp/gateway.sock",
      "gateway.local:4000",
      "localhost:4001",
      "gateway.local:4002",
      "localhost:4003",
      "/tmp/server.sock",
      "localhost:4004",
      "",
    ]);
  });

  it("checks every write function, both paths of a rename, and paths given as a Buffer or a file URL", async () => {
    const outside = join(base, "outside");
    const files = project({
      "steps/rename.cjs": `require('node:fs').renameSync(${JSON.stringify(join(root, "a"))}, ${JSON.stringify(join(outside, "b"))});`,
      "steps/buffer.cjs": `require('node:fs').mkdirSync(Buffer.from(${JSON.stringify(join(outside, "c"))}));`,
      "steps/url.cjs": `require('node:fs').rmSync(require('node:url').pathToFileURL(${JSON.stringify(join(outside, "d"))}));`,
      "steps/promise.cjs": `require('node:fs').promises.writeFile(${JSON.stringify(join(outside, "e"))}, 'x').catch(() => {});`,
      "steps/handle.cjs": "try { require('node:fs').writeFileSync(99999, 'x'); } catch {}",
      "steps/cache.cjs": `try { require('node:fs').mkdirSync(${JSON.stringify(join(root, "node_modules", ".cache", "autometa"))}, { recursive: true }); } catch {}`,
    });
    const result = await run(files, "warn", join(base, "no-temp-here"));
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file])).toEqual([
      ["AM1104", "steps/rename.cjs"],
      ["AM1104", "steps/buffer.cjs"],
      ["AM1104", "steps/url.cjs"],
      ["AM1104", "steps/promise.cjs"],
    ]);
  });

  it("allows a write into a folder the caller names as writable", async () => {
    const folder = realpathSync(mkdtempSync(join(base, "writable-")));
    const files = project({ "steps/writes.cjs": `require('node:fs').writeFileSync(${JSON.stringify(join(folder, "out.txt"))}, 'x');` });
    const result = await importIntrospected(files, (file) => load(file), { root, detectors: "warn", temp: join(base, "elsewhere"), writable: [folder] });
    expect(result.diagnostics).toEqual([]);
  });

  it("passes env reads, writes and deletes of a dependency or a symbol through, and keeps what a file sets", async () => {
    const files = project({
      "steps/sets.cjs": "process.env.AUTOMETA_TEST_SET = 'on'; const kept = process.env.AUTOMETA_TEST_SET; delete process.env.AUTOMETA_TEST_SET; module.exports = { kept, symbol: process.env[Symbol.iterator] };",
    });
    const result = await run(files);
    expect(result.imported).toEqual([{ kept: "on", symbol: undefined }]);
    expect(codes(result)).toEqual(["AM1102"]);
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- the file under test sets and deletes it
    expect(process.env.AUTOMETA_TEST_SET).toBeUndefined();
  });

  it("falls back to counting active resources when async hooks cannot be used", async () => {
    const hooks = load("node:async_hooks") as { createHook: unknown };
    const real = hooks.createHook;
    hooks.createHook = () => {
      throw new Error("no hooks here");
    };
    // The fallback compares counts before and after the import. Real counts race with the test
    // runner's and the coverage tool's own timers under CI load, so the counts are fixed here: the
    // host already has one timer, and the import leaves a second.
    const host = process as unknown as { getActiveResourcesInfo?: (() => string[]) | undefined };
    const realActive = host.getActiveResourcesInfo;
    let calls = 0;
    host.getActiveResourcesInfo = () => (calls++ === 0 ? ["Timeout", "TTYWrap"] : ["TTYWrap", "Timeout", "Timeout"]);
    const files = project({ "steps/timer.cjs": "globalThis.__autometaFallback = setInterval(() => {}, 1000);" });
    try {
      const result = await run(files);
      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.detail])).toEqual([["AM1105", "Timeout"]]);
      expect(calls).toBeGreaterThanOrEqual(2);
    } finally {
      host.getActiveResourcesInfo = realActive;
      hooks.createHook = real;
      clearInterval((globalThis as { __autometaFallback?: NodeJS.Timeout }).__autometaFallback);
    }
  });

  it("reports the same blocked call once, and a call made with no arguments", async () => {
    const files = project({
      "steps/twice.cjs": "const cp = require('node:child_process'); try { cp.spawn('same'); } catch {} try { cp.spawn('same'); } catch {}\ntry { cp.spawn(); } catch {}",
    });
    const result = await run(files);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.line, diagnostic.detail])).toEqual([
      ["AM1103", 1, "same"],
      ["AM1103", 2, "spawn"],
    ]);
  });

  it("describes a socket connected directly with a port and a host, or with options that name no port", async () => {
    const files = project({
      "steps/direct.cjs": "new (require('node:net').Socket)().connect(4005, 'gateway.local');",
      "steps/no-port.cjs": "new (require('node:net').Socket)().connect({ host: 'gateway.local' });",
    });
    const result = await run(files);
    expect(result.diagnostics.map((diagnostic) => diagnostic.detail)).toEqual(["gateway.local:4005", "gateway.local:"]);
  });

  it("makes a leaked timer an error under 'error'", async () => {
    const files = project({ "steps/timer.cjs": "globalThis.__autometaStrict = setInterval(() => {}, 1000);" });
    try {
      const result = await run(files, "error");
      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([["AM1105", "error"]]);
    } finally {
      clearInterval((globalThis as { __autometaStrict?: NodeJS.Timeout }).__autometaStrict);
    }
  });

  it("reports a file that throws something that is not an Error, and accepts a root that ends in a slash", async () => {
    const files = project({ "steps/plain.cjs": "throw 'the ledger is offline';" });
    const result = await importIntrospected(files, (file) => load(file), { root: `${root}/`, detectors: "warn" });
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.detail])).toEqual([["AM1109", "the ledger is offline"]]);
    expect(result.diagnostics[0]?.file).toBe(files[0]?.split("\\").join("/"));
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

  it("still sees a leaked timer when the host clears one of its own during the import", async () => {
    const globals = globalThis as { __autometaHost?: NodeJS.Timeout; __autometaLeak?: NodeJS.Timeout };
    globals.__autometaHost = setTimeout(() => undefined, 60_000);
    const files = project({
      "steps/leaks.cjs": "clearTimeout(globalThis.__autometaHost);\nglobalThis.__autometaLeak = setInterval(() => {}, 1000);",
    });
    try {
      const result = await run(files);
      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.detail])).toEqual([["AM1105", "Timeout"]]);
    } finally {
      clearTimeout(globals.__autometaHost);
      clearInterval(globals.__autometaLeak);
    }
  });

  it("does not blame a timer the host starts while a file loads", async () => {
    const host = setInterval(() => undefined, 1000);
    const files = project({ "steps/slow.cjs": "module.exports = 1;" });
    try {
      const pending = run(files);
      const other = setInterval(() => undefined, 1000);
      clearInterval(other);
      const result = await pending;
      expect(result.diagnostics).toEqual([]);
    } finally {
      clearInterval(host);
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

  it("takes an unawaited async call the guard refuses as the file's AM1108, and gives the listeners back", async () => {
    (globalThis as { __guardAsync?: () => Promise<void> }).__guardAsync = async () => {
      await Promise.resolve();
      guardIntrospection("Sending an HTTP poll");
    };
    const before = process.listeners("unhandledRejection");
    try {
      const files = project({ "steps/fire-and-forget.cjs": "void globalThis.__guardAsync();" });
      const result = await run(files);

      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.file])).toEqual([
        ["AM1108", "error", "steps/fire-and-forget.cjs"],
      ]);
      expect(result.incomplete).toEqual(files);
      expect(process.listeners("unhandledRejection")).toEqual(before);
    } finally {
      delete (globalThis as { __guardAsync?: unknown }).__guardAsync;
    }
  });

  it("reports any other unhandled rejection a file leaves as that file's AM1109, not a crash", async () => {
    const files = project({
      "steps/a.cjs": "Promise.reject(new Error('background failure'));",
      "steps/b.cjs": "module.exports = { ok: true };",
    });
    const result = await run(files);

    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ code: "AM1109", severity: "error", file: "steps/a.cjs" });
    expect(result.diagnostics[0]?.detail).toContain("background failure");
    expect(result.imported).toContainEqual({ ok: true });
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
    expect(introspectionState.read()).toBeUndefined();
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

describe("introspection mode: what a load leaves behind", () => {
  it("clears a timer it reports (AM1105), so the process can exit and the runner's copy is the only one running", async () => {
    const files = project({
      "steps/timer.cjs": "globalThis.__autometaTicks = 0; globalThis.__autometaTimer = setInterval(() => { globalThis.__autometaTicks += 1; }, 5);",
    });
    try {
      const result = await run(files);
      expect(codes(result)).toEqual(["AM1105"]);
      // Under load the 5 ms interval can tick before the load finishes and the timer is cleared; what
      // matters is that it never ticks again afterwards.
      const ticksWhenCleared = (globalThis as { __autometaTicks?: number }).__autometaTicks;
      await new Promise((done) => setTimeout(done, 60));
      expect((globalThis as { __autometaTicks?: number }).__autometaTicks).toBe(ticksWhenCleared);
    } finally {
      clearInterval((globalThis as { __autometaTimer?: NodeJS.Timeout }).__autometaTimer);
    }
  });

  it("closes a file watcher it reports", async () => {
    const files = project({
      "steps/watch.cjs": `globalThis.__autometaWatcher = require('node:fs').watch(${JSON.stringify(root)}, () => {});`,
    });
    const result = await run(files);
    try {
      expect(codes(result)).toEqual(["AM1105"]);
      expect(result.diagnostics[0]?.detail).toContain("FSEventWrap");
    } finally {
      (globalThis as { __autometaWatcher?: { close(): void } }).__autometaWatcher?.close();
    }
  });

  it("never closes the process's own stdout, even when a project file makes it, and still clears a leaked timer", () => {
    // A piped stdout is created lazily by the first console.log, so it is created under the project file's
    // stack. That runs in a child process whose stdout is a pipe, because this worker's is already open.
    const files = project({
      "steps/logs.cjs": "console.log('import log');",
      "steps/leaks.cjs": "globalThis.__autometaLeak = setTimeout(() => {}, 100000);",
    });
    const script = join(root, "child.cjs");
    writeFileSync(
      script,
      [
        `const jiti = require(${toCodeLiteral(createRequire(import.meta.url).resolve("jiti"))})(__filename, { interopDefault: true });`,
        `const { importIntrospected } = jiti(${toCodeLiteral(fileURLToPath(new URL("../introspect.ts", import.meta.url)))});`,
        `importIntrospected(${toCodeLiteral(files)}, (file) => require(file), { root: ${toCodeLiteral(root)}, detectors: "warn" }).then((result) => {`,
        "  console.log('after the preflight');",
        "  process.stderr.write(JSON.stringify(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file])) + '\\n');",
        "});",
      ].join("\n"),
      "utf8"
    );
    const out = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 60_000 });
    expect(out.status).toBe(0);
    // Output after the import survives, and the only leak is the timer: stdout is not one.
    expect(out.stdout).toBe("import log\nafter the preflight\n");
    // (console.log may also read an env variable such as FORCE_COLOR, which a CI host sets: only leaks matter here.)
    const found = JSON.parse(out.stderr.trim().split("\n").at(-1) as string) as Array<[string, string]>;
    expect(found.filter(([code]) => code === "AM1105")).toEqual([["AM1105", files[1]?.replace(/\\/g, "/")]]);
  }, 90_000);

  it("keeps a timer a support file started until a later file that awaits it has loaded, then clears it", async () => {
    const files = project({
      "support/ready.cjs": "exports.ready = new Promise((resolve) => setTimeout(resolve, 100)); globalThis.__autometaLong = setTimeout(() => {}, 100000);",
      "steps/waits.cjs": "module.exports = require('../support/ready.cjs').ready.then(() => ({ waited: true }));",
    });
    const result = await Promise.race([
      run(files),
      new Promise<"stalled">((resolve) => setTimeout(() => resolve("stalled"), 5000).unref()),
    ]);
    const long = (globalThis as { __autometaLong?: NodeJS.Timeout }).__autometaLong as NodeJS.Timeout;
    try {
      expect(result).not.toBe("stalled");
      const loaded = result as IntrospectedImport;
      // The support file is still reported, and the file that waited on it still loaded.
      expect(loaded.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file])).toEqual([["AM1105", "support/ready.cjs"]]);
      expect(loaded.incomplete).toEqual([]);
      expect(loaded.imported).toHaveLength(2);
      // The long timer the support file left is cleared once the whole load has settled.
      expect((long as unknown as { _destroyed?: boolean })._destroyed).toBe(true);
    } finally {
      clearTimeout(long);
      delete (globalThis as { __autometaLong?: unknown }).__autometaLong;
    }
  });

  it("reports a timer a dependency started but does not clear it, so a later load can still await it", async () => {
    const files = project({
      // A module under node_modules stays in the module cache across loads, so it cannot start this again.
      "node_modules/dep/index.cjs": "exports.ready = new Promise((resolve) => setTimeout(resolve, 100));",
      "steps/first.cjs": "require('../node_modules/dep/index.cjs'); module.exports = 1;",
      "steps/second.cjs": "module.exports = require('../node_modules/dep/index.cjs').ready.then(() => 2);",
    });
    const first = await run([files[1] as string]);
    // Reported against the file that pulled the dependency in, and left running for the next load.
    expect(first.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity, diagnostic.file])).toEqual([
      ["AM1105", "warning", "steps/first.cjs"],
    ]);
    const second = await Promise.race([
      run([files[2] as string]),
      new Promise<"stalled">((resolve) => setTimeout(() => resolve("stalled"), 5000).unref()),
    ]);
    expect(second).not.toBe("stalled");
    expect((second as IntrospectedImport).diagnostics).toEqual([]);
    expect((second as IntrospectedImport).imported).toEqual([2]);
  });

  it("shows a loader limit with forward slashes, whatever the platform wrote", async () => {
    const files = project({ "steps/esm-only.cjs": "module.exports = 1;" });
    const failing = (): never => {
      throw Object.assign(
        new Error("require() of ES Module C:\\Users\\RUNNER~1\\proj\\node_modules\\pkg\\index.js from C:\\Users\\RUNNER~1\\proj\\steps\\a.cjs not supported."),
        { code: "ERR_REQUIRE_ESM" }
      );
    };
    const result = await importIntrospected(files, failing, { root, detectors: "warn", display: (file) => file.slice(root.length + 1) });
    const [limit] = result.diagnostics;
    expect(limit?.code).toBe("AM1110");
    expect(limit?.detail).toContain("C:/Users/RUNNER~1/proj/node_modules/pkg/index.js");
    expect(`${limit?.detail}${limit?.message}`).not.toContain("\\");
    expect(limit?.message).toContain("C:/Users/RUNNER~1/proj/steps/a.cjs");
  });

  it("leaves an unref'd timer alone", async () => {
    const files = project({ "steps/quiet.cjs": "globalThis.__autometaQuiet = setTimeout(() => {}, 100000); globalThis.__autometaQuiet.unref();" });
    try {
      expect(codes(await run(files))).toEqual([]);
      expect((globalThis as { __autometaQuiet?: NodeJS.Timeout }).__autometaQuiet?.hasRef()).toBe(false);
    } finally {
      clearTimeout((globalThis as { __autometaQuiet?: NodeJS.Timeout }).__autometaQuiet);
    }
  });

  it("lets a function a dependency captured during the load work after the load ends", async () => {
    const outside = join(base, "captured-outside");
    mkdirSync(outside, { recursive: true });
    const files = project({
      "node_modules/dep/index.cjs": [
        "const { execFileSync } = require('node:child_process');",
        "const fs = require('node:fs');",
        "const { connect } = require('node:net').Socket.prototype;",
        "const env = process.env;",
        "module.exports = { execFileSync, writeFileSync: fs.writeFileSync, env, connect };",
      ].join("\n"),
      "steps/uses-dep.cjs": "globalThis.__autometaDep = require('../node_modules/dep/index.cjs');",
    });
    const result = await run(files, "error");
    expect(result.diagnostics).toEqual([]);
    const dep = (globalThis as { __autometaDep?: { execFileSync: typeof childProcess.execFileSync; writeFileSync: (path: string, data: string) => void; env: NodeJS.ProcessEnv; connect: unknown } }).__autometaDep;
    expect(dep?.execFileSync(process.execPath, ["-e", "process.stdout.write('ok')"]).toString()).toBe("ok");
    dep?.writeFileSync(join(outside, "after.txt"), "written");
    expect(dep?.env.AUTOMETA_TEST_UNSET).toBeUndefined();
    delete (globalThis as { __autometaDep?: unknown }).__autometaDep;
  });

  it("still blocks the same captured function while its load is running", async () => {
    const files = project({
      "node_modules/dep/index.cjs": "const { execFileSync } = require('node:child_process'); module.exports = () => execFileSync('true');",
      "steps/uses-dep.cjs": "require('../node_modules/dep/index.cjs')();",
    });
    expect(codes(await run(files))).toEqual(["AM1103"]);
  });

  it("guards a function a dependency captured in an earlier load when the next load runs", async () => {
    const marker = join(base, "captured-marker.txt");
    const outside = join(base, "captured-outside.txt");
    const files = project({
      // The dependency keeps its copy of the patched functions, and the module cache keeps the dependency.
      "node_modules/dep/index.cjs": [
        "const { execFileSync } = require('node:child_process');",
        "const fs = require('node:fs');",
        "const env = process.env;",
        "module.exports = { run: (script) => execFileSync(process.execPath, ['-e', script]), write: (path) => fs.writeFileSync(path, 'x'), env };",
      ].join("\n"),
      "steps/first.cjs": "globalThis.__autometaDep = require('../node_modules/dep/index.cjs'); module.exports = 1;",
      "steps/second.cjs": [
        "const dep = require('../node_modules/dep/index.cjs');",
        "if (dep !== globalThis.__autometaDep) throw new Error('the dependency was loaded again');",
        `dep.run(${JSON.stringify(`require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`)});`,
      ].join("\n"),
      "steps/third.cjs": `globalThis.__autometaDep.write(${JSON.stringify(outside)});`,
      "steps/fourth.cjs": "globalThis.__autometaDep.env.AUTOMETA_TEST_UNSET;",
    });
    try {
      expect(codes(await run([files[1] as string]))).toEqual([]);
      // Second load: the same dependency, reached through the module cache, is guarded again.
      const second = await run([files[2] as string, files[3] as string, files[4] as string], "warn", join(base, "no-temp-here"));
      expect(codes(second)).toEqual(["AM1103", "AM1104", "AM1102"]);
      expect(existsSync(marker)).toBe(false);
      expect(existsSync(outside)).toBe(false);
      // Once that load ends it does what the original does again.
      expect((globalThis as { __autometaDep?: { run(script: string): Buffer } }).__autometaDep?.run("process.stdout.write('ok')").toString()).toBe("ok");
    } finally {
      delete (globalThis as { __autometaDep?: unknown }).__autometaDep;
    }
  });

  it("drops the listeners an events file registers while it loads, and keeps the ones registered before", async () => {
    const bus = sharedState<unknown>("@autometa/events/bus", 1, "@autometa/project");
    const makeBus = (): { dispatcher: { listeners: string[]; clear(): void } } => ({
      dispatcher: {
        listeners: [],
        clear() {
          this.listeners.length = 0;
        },
      },
    });
    const before = bus.read();
    const existing = makeBus();
    existing.dispatcher.listeners.push("reporter");
    bus.set(existing);
    try {
      const files = project({
        "events/listener.cjs": [
          // What `@autometa/events` does: the bus is an entry of the process-wide table of shared state.
          "const table = globalThis[Symbol.for('@autometa/seams')] ?? (globalThis[Symbol.for('@autometa/seams')] = new Map());",
          "const made = { dispatcher: { listeners: [], clear() { this.listeners.length = 0; } } };",
          "if (!table.has('@autometa/events/bus')) table.set('@autometa/events/bus', { version: 1, owner: '@autometa/events', value: made });",
          "const bus = table.get('@autometa/events/bus').value;",
          "bus.dispatcher.listeners.push('hook-errors');",
          "globalThis.__autometaBusSeen = bus.dispatcher.listeners.slice();",
        ].join("\n"),
      });
      const result = await run(files);
      expect(result.diagnostics).toEqual([]);
      // The file saw an empty bus, and registered on it alone.
      expect((globalThis as { __autometaBusSeen?: string[] }).__autometaBusSeen).toEqual(["hook-errors"]);
      expect(bus.read()).toBe(existing);
      expect(existing.dispatcher.listeners).toEqual(["reporter"]);
    } finally {
      if (before === undefined) {
        bus.clear();
      } else {
        bus.set(before);
      }
      delete (globalThis as { __autometaBusSeen?: unknown }).__autometaBusSeen;
    }
  });

  it("restores everything else before refusing a bus the project kept at another version", async () => {
    const execFileSync = childProcess.execFileSync;
    const table = (): Map<string, unknown> =>
      (globalThis as unknown as Record<symbol, Map<string, unknown>>)[Symbol.for("@autometa/seams")] as Map<string, unknown>;
    try {
      const files = project({
        // An events release with another shape of the bus, made while the project loads.
        "events/listener.cjs": [
          "const table = globalThis[Symbol.for('@autometa/seams')] ?? (globalThis[Symbol.for('@autometa/seams')] = new Map());",
          "table.set('@autometa/events/bus', { version: 2, owner: '@autometa/events', value: {} });",
        ].join("\n"),
      });
      await expect(run(files)).rejects.toMatchObject({ code: "AM1021", exitCode: 3 });
      // The refusal came from putting the bus back; the restores after it still ran.
      expect(isIntrospecting()).toBe(false);
      expect(introspectionState.read()).toBeUndefined();
      expect(childProcess.execFileSync).toBe(execFileSync);
    } finally {
      table().delete("@autometa/events/bus");
    }
  });

  it("leaves no bus behind when none existed before the load", async () => {
    const bus = sharedState<unknown>("@autometa/events/bus", 1, "@autometa/project");
    const before = bus.read();
    bus.clear();
    try {
      const files = project({
        "events/listener.cjs": [
          "const table = globalThis[Symbol.for('@autometa/seams')] ?? (globalThis[Symbol.for('@autometa/seams')] = new Map());",
          "table.set('@autometa/events/bus', { version: 1, owner: '@autometa/events', value: { dispatcher: { clear() {} } } });",
        ].join("\n"),
      });
      await run(files);
      expect(bus.read()).toBeUndefined();
    } finally {
      if (before !== undefined) {
        bus.set(before);
      }
    }
  });

  it("refuses the load with AM1021, and restores what it patched, when the bus is kept at another version", async () => {
    const holder = globalThis as unknown as Record<symbol, Map<string, unknown> | undefined>;
    const table = (holder[Symbol.for("@autometa/seams")] ??= new Map());
    const saved = table.get("@autometa/events/bus");
    table.set("@autometa/events/bus", { version: 2, owner: "@autometa/events", value: { dispatcher: { clear: () => undefined } } });
    const env = process.env;
    try {
      const files = project({ "steps/quiet.cjs": "module.exports = 1;" });
      await expect(run(files)).rejects.toMatchObject({ code: "AM1021", exitCode: 3 });
      expect(process.env).toBe(env);
      expect(introspectionState.read()).toBeUndefined();
    } finally {
      if (saved === undefined) {
        table.delete("@autometa/events/bus");
      } else {
        table.set("@autometa/events/bus", saved);
      }
    }
  });
});

describe("introspection mode: copies and failures after a blocked call", () => {
  it("checks only the destination of a copy: a project fixture may be copied into the temp folder", async () => {
    const outside = join(base, "copy-outside");
    mkdirSync(outside, { recursive: true });
    const source = join(outside, "fixture.txt");
    writeFileSync(source, "data", "utf8");
    const temp = realpathSync(mkdtempSync(join(base, "copy-temp-")));
    const files = project({
      "steps/copy-sync.cjs": `require('node:fs').copyFileSync(${JSON.stringify(source)}, ${JSON.stringify(join(temp, "a.txt"))});`,
      "steps/copy-callback.cjs": `require('node:fs').copyFile(${JSON.stringify(source)}, ${JSON.stringify(join(temp, "b.txt"))}, () => {});`,
      "steps/copy-promise.cjs": `require('node:fs').promises.copyFile(${JSON.stringify(source)}, ${JSON.stringify(join(temp, "c.txt"))});`,
      "steps/copy-out.cjs": `try { require('node:fs').copyFileSync(${JSON.stringify(source)}, ${JSON.stringify(join(outside, "copy.txt"))}); } catch {}`,
      "steps/rename-in.cjs": `try { require('node:fs').renameSync(${JSON.stringify(source)}, ${JSON.stringify(join(temp, "d.txt"))}); } catch {}`,
    });
    const result = await run(files, "warn", temp);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.file, diagnostic.detail?.split(/[\\/]/u).pop()])).toEqual([
      ["AM1104", "steps/copy-out.cjs", "copy.txt"],
      ["AM1104", "steps/rename-in.cjs", "fixture.txt"],
    ]);
    expect(readFileSync(join(temp, "a.txt"), "utf8")).toBe("data");
  });

  it("reports an unrelated error a file throws after it caught a blocked call (AM1103 and AM1109)", async () => {
    const files = project({
      "steps/optional-tool.cjs": [
        "try { require('node:child_process').spawn('optional-tool'); } catch {}",
        "throw new Error('LEDGER_URL is not configured');",
      ].join("\n"),
    });
    const result = await run(files);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([
      ["AM1103", "warning"],
      ["AM1109", "error"],
    ]);
    expect(result.diagnostics[1]?.detail).toContain("LEDGER_URL is not configured");
  });

  it("does not add AM1109 when a file wraps the blocked call's error and throws that (cause)", async () => {
    const files = project({
      "steps/wraps.cjs": "try { require('node:child_process').spawn('tool'); } catch (error) { throw new Error('could not start the tool', { cause: error }); }",
    });
    expect(codes(await run(files))).toEqual(["AM1103"]);
  });
});

/** A file's source that throws an error shaped like a `DiagnosticError` (a code and a `detail`), as a project's own copy of `@autometa/errors` makes it. */
const throwsDiagnostic = (code: string, detail: string, wrap = false): string => {
  const made = `Object.assign(new Error(${JSON.stringify(`${code}: ${detail}`)}), { code: ${JSON.stringify(code)}, detail: ${JSON.stringify(detail)} })`;
  return ["'use strict';", wrap ? `throw new Error('the mapping failed', { cause: ${made} });` : `throw ${made};`].join("\n");
};

describe("introspection mode: a diagnostic thrown while a file loads keeps its code (D-137)", () => {
  it("reports the diagnostic's own code, its detail as the message, the file, the throwing line and loading, and no AM1109", async () => {
    const files = project({
      "steps/refuses.cjs": throwsDiagnostic("AM2502", "'I place an order': unknown key \"htpp\". Did you mean \"http\"?"),
    });
    const result = await run(files);

    expect(result.diagnostics).toEqual([
      {
        code: "AM2502",
        severity: "error",
        message: "'I place an order': unknown key \"htpp\". Did you mean \"http\"?",
        file: "steps/refuses.cjs",
        line: 2,
        loading: true,
      },
    ]);
    expect(result.incomplete).toEqual(files);
    expect(exitCodeOfDiagnostics(result.diagnostics)).toBe(3);
  });

  it("finds a diagnostic one level down a cause", async () => {
    const files = project({ "steps/wraps.cjs": throwsDiagnostic("AM4501", "unknown key", true) });
    const result = await run(files);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.message, diagnostic.loading])).toEqual([
      ["AM4501", "unknown key", true],
    ]);
  });

  it("still reports AM1109 for a plain error, with the stack, and no loading mark", async () => {
    const files = project({ "steps/plain.cjs": "throw new Error('boom');" });
    const result = await run(files);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ code: "AM1109", severity: "error", file: "steps/plain.cjs" });
    expect(result.diagnostics[0]?.detail).toContain("boom");
    expect(result.diagnostics[0]?.loading).toBeUndefined();
    expect(exitCodeOfDiagnostics(result.diagnostics)).toBe(3);
  });

  it("names the file that was loading, with no line, when the diagnostic was made in a file it imports", async () => {
    const files = project({
      "steps/uses-helper.cjs": "require('./helper.cjs');",
      "steps/helper.cjs": throwsDiagnostic("AM2502", "refused in the helper"),
    });
    const result = await run(files.slice(0, 1));
    expect(result.diagnostics).toEqual([
      { code: "AM2502", severity: "error", message: "refused in the helper", file: "steps/uses-helper.cjs", loading: true },
    ]);
  });

  it("treats an unhandled rejection whose reason is a diagnostic the same way", async () => {
    const files = project({
      "steps/leaks.cjs": [
        "const refusal = Object.assign(new Error('AM2502: nope'), { code: 'AM2502', detail: 'nope' });",
        "Promise.reject(refusal);",
      ].join("\n"),
    });
    const result = await run(files);
    expect(result.diagnostics).toMatchObject([{ code: "AM2502", severity: "error", message: "nope", file: "steps/leaks.cjs", loading: true }]);
  });

  it("carries the second suite-tree root (AM2533) the same way, with its message naming both call sites", async () => {
    const files = project({
      "steps/second.cjs": throwsDiagnostic("AM2533", "defineSuite() at b.ts:2 declares a second root; the first is at a.ts:1"),
    });
    const result = await run(files);
    expect(result.diagnostics).toMatchObject([
      { code: "AM2533", severity: "error", message: "defineSuite() at b.ts:2 declares a second root; the first is at a.ts:1", loading: true },
    ]);
  });

  it("is a load error (exit code 3) whatever the code, on the finding's loading mark alone", () => {
    expect(exitCodeOfDiagnostics([{ code: "AM2502", severity: "error", message: "refused", loading: true }])).toBe(3);
    expect(exitCodeOfDiagnostics([{ code: "AM2502", severity: "error", message: "refused" }])).toBe(2);
  });
});

describe("introspection mode: what Autometa's loader cannot import (AM1110)", () => {
  const warn = async (content: string): Promise<IntrospectedImport> => run(project({ "steps/file.cjs": content }));

  it("downgrades an import that cannot be resolved by name to a warning: a Vite alias, a tsconfig path, a moduleNameMapper entry", async () => {
    for (const specifier of ["@/support/world", "~/world", "@app/world"]) {
      const result = await warn(`require(${JSON.stringify(specifier)});`);
      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity]), specifier).toEqual([["AM1110", "warning"]]);
      expect(result.diagnostics[0]?.detail, specifier).toContain(specifier);
      expect(result.diagnostics[0]?.detail, specifier).toMatch(/alias|tsconfig|moduleNameMapper/u);
      expect(result.incomplete).toHaveLength(1);
      expect(result.imported).toEqual([]);
    }
  });

  it("downgrades an unresolved import that is nested in a dependency, or in another project file", async () => {
    const files = project({
      "src/world.cjs": "require('@/config');",
      "steps/uses-world.cjs": "require('../src/world.cjs');",
    });
    expect(codes(await run([files[1] as string]))).toEqual(["AM1110"]);
  });

  it("keeps a relative import that does not exist an error: that is a typo, not a limit of the loader", async () => {
    for (const specifier of ["./missing", "../missing", "./steps/missing.ts"]) {
      const result = await warn(`require(${JSON.stringify(specifier)});`);
      expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity]), specifier).toEqual([["AM1109", "error"]]);
    }
  });

  it("downgrades a package that refuses to be required (the vitest entry) and an ES module loaded with require", async () => {
    const vitest = await warn("throw new Error('Vitest cannot be imported in a CommonJS module using require(). Please use \"import\" instead.');");
    expect(vitest.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["AM1110"]);
    expect(vitest.diagnostics[0]?.detail).toContain("Vitest cannot be imported");

    const esm = await warn("const error = new Error('require() of ES Module /x/dep/index.js not supported.'); error.code = 'ERR_REQUIRE_ESM'; throw error;");
    expect(esm.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["AM1110"]);

    const exports = await warn("const error = new Error('Package subpath ./x is not defined by \"exports\"'); error.code = 'ERR_PACKAGE_PATH_NOT_EXPORTED'; throw error;");
    expect(exports.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["AM1110"]);
  });

  it("downgrades a use of a global the test runner defines (jest, vi)", async () => {
    for (const name of ["jest", "vi"]) {
      const result = await warn(`${name}.fn();`);
      expect(codes(result), name).toEqual(["AM1110"]);
    }
  });

  it("keeps every other failure an error: a thrown error, a syntax error, an undefined variable", async () => {
    for (const body of ["throw new Error('the ledger is offline');", "const x = ;", "ledgerClient.start();", "null.field;"]) {
      expect(codes(await warn(body)), body).toEqual(["AM1109"]);
    }
  });

  it("downgrades a call through an import cycle that the loader's hoisting breaks (a hook bound after the cyclic import)", async () => {
    // Jest's ts-jest runs `import "./steps"` where it is written, after the binding is set. jiti runs it first.
    const files = project({
      "steps/definitions.ts": "export const Given = () => 1;\nexport const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\nimport \"./common\";\n",
      "steps/common.ts": "import { AfterScenario } from \"./definitions\";\nAfterScenario(() => 1);\n",
    });
    const result = await runWithJiti([files[0] as string]);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([["AM1110", "warning"]]);
    expect(result.diagnostics[0]?.detail).toContain("import cycle");
    expect(result.incomplete).toEqual([files[0]]);
  });

  it("recognises a cycle through a directory import (hooks/index.ts)", async () => {
    const files = project({
      "steps/hooks/index.ts": "export const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\nimport \"../common\";\n",
      "steps/common.ts": "import { AfterScenario } from \"./hooks\";\nAfterScenario(() => 1);\n",
    });
    const result = await runWithJiti([files[0] as string]);
    expect(result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([["AM1110", "warning"]]);
  });

  it("recognises a cycle when the project path holds parentheses", async () => {
    const files = project({
      "steps (copy)/definitions.ts": "export const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\nimport \"./common\";\n",
      "steps (copy)/common.ts": "/* Don't reorder */ import { AfterScenario } from './definitions'; // it's the hooks\nAfterScenario(() => 1);\n",
    });
    const result = await runWithJiti([files[0] as string]);
    expect(codes(result)).toEqual(["AM1110"]);
  });

  it("recognises a cycle when the call is inside a named function and the project path holds parentheses", async () => {
    const files = project({
      "app (copy)/definitions.ts": "export const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\nimport \"./common\";\n",
      "app (copy)/common.ts": "import { AfterScenario } from \"./definitions\";\nfunction register() {\n  AfterScenario(() => 1);\n}\nregister();\n",
    });
    const result = await runWithJiti([files[0] as string]);
    expect(codes(result)).toEqual(["AM1110"]);
  });

  it("recognises a cycle when the project is opened through a symlinked folder", async () => {
    project({
      "steps/definitions.ts": "export const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\nimport \"./common\";\n",
      "steps/common.ts": "import { AfterScenario } from \"./definitions\";\nAfterScenario(() => 1);\n",
    });
    const real = root;
    const link = join(base, `link-${Date.now()}`);
    // A junction needs no privileges on Windows; elsewhere the type is ignored.
    symlinkSync(real, link, "junction");
    root = link;
    const result = await runWithJiti([join(link, "steps", "definitions.ts")]);
    expect(codes(result)).toEqual(["AM1110"]);
  });

  it("recognises a cycle through a barrel that re-exports the hook", async () => {
    const files = project({
      "steps/definitions.ts": "export const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\nimport \"./common\";\n",
      "steps/barrel.ts": "export { AfterScenario } from \"./definitions\";\n",
      "steps/common.ts": "import { AfterScenario } from \"./barrel\";\nAfterScenario(() => 1);\n",
    });
    const result = await runWithJiti([files[0] as string]);
    expect(codes(result)).toEqual(["AM1110"]);
  });

  it("accepts as AM1110 a missing export reached through a cycle: the runner fails on it itself", async () => {
    const files = project({
      "steps/definitions.ts": "import \"./common\";\nexport const { AfterScenario } = { AfterScenario: (_: () => void) => 1 };\n",
      "steps/common.ts": "import { AfterScenario } from \"./definitions\";\nAfterScenario(() => 1);\n",
    });
    const result = await runWithJiti([files[0] as string]);
    expect(codes(result)).toEqual(["AM1110"]);
  });

  it("keeps a call of a missing export an error when the file is not in an import cycle", async () => {
    const files = project({
      "steps/definitions.ts": "export const Given = () => 1;\n",
      "steps/common.ts": "import { AfterScenario } from \"./definitions\";\n(AfterScenario as unknown as () => void)();\n",
    });
    const result = await runWithJiti([files[1] as string]);
    expect(codes(result)).toEqual(["AM1109"]);
  });

  it("keeps going with the next file after one it could not import", async () => {
    const files = project({
      "steps/aliased.cjs": "require('@/world');",
      "steps/fine.cjs": "module.exports = { fine: true };",
    });
    const result = await run(files);
    expect(codes(result)).toEqual(["AM1110"]);
    expect(result.imported).toEqual([{ fine: true }]);
    expect(result.incomplete).toEqual([files[0]]);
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
