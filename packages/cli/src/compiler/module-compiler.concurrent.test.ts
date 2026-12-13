import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importUrl } from "../loaders/import-url";

import { compileModules, sweepStaleRunFolders } from "./module-compiler";

type Loaders = Record<string, () => Promise<Record<string, unknown>>>;

const loadersOf = async (bundlePath: string): Promise<Loaders> => {
  const bundle = (await import(importUrl(bundlePath))) as { loaders?: Loaders; default?: Loaders };
  return (bundle.loaders ?? bundle.default) as Loaders;
};

const hostTag = (): string => createHash("sha1").update(hostname()).digest("hex").slice(0, 6);

describe("compileModules when several runs share one cache folder", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-concurrent-"));
    for (const name of ["one", "two"]) {
      mkdirSync(join(dir, name), { recursive: true });
      writeFileSync(join(dir, name, "steps.ts"), `export const who = ${JSON.stringify(name)};\n`);
    }
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  for (const format of ["cjs", "esm"] as const) {
    it(`lets a run import its ${format} bundle after another run has compiled into the same cache folder`, async () => {
      const cacheDir = join(dir, ".cache");
      const options = (name: string, extra: object = {}) => ({
        cwd: join(dir, name),
        cacheDir,
        lazy: true,
        builder: { format, ...extra },
      });

      let secondDone!: () => void;
      const second = new Promise<void>((resolve) => {
        secondDone = resolve;
      });

      // The first run has written its bundle and is about to import it; the second run starts and
      // finishes its whole compile in that gap.
      const first = compileModules([join(dir, "one", "steps.ts")], {
        ...options("one", { hooks: { after: [() => second] } }),
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      const other = await compileModules([join(dir, "two", "steps.ts")], options("two"));
      secondDone();
      const mine = await first;

      const [a, b] = await Promise.all([loadersOf(mine.bundlePath), loadersOf(other.bundlePath)]);
      const keyOf = (name: string): string => join(dir, name, "steps.ts").replace(/\\/gu, "/");
      expect(((await (a[keyOf("one")] as () => Promise<{ who: string }>)()) as { who: string }).who).toBe("one");
      expect(((await (b[keyOf("two")] as () => Promise<{ who: string }>)()) as { who: string }).who).toBe("two");
      expect(mine.bundlePath).not.toBe(other.bundlePath);
      expect(mine.outDir).not.toBe(other.outDir);
    });
  }

  it("compiles two projects at the same instant, each into a folder of its own", async () => {
    const cacheDir = join(dir, ".cache");
    const results = await Promise.all(
      ["one", "two"].map((name) =>
        compileModules([join(dir, name, "steps.ts")], { cwd: join(dir, name), cacheDir, lazy: true })
      )
    );
    const folders = results.map((result) => result.outDir);
    expect(new Set(folders).size).toBe(2);
    for (const [index, name] of ["one", "two"].entries()) {
      const loaders = await loadersOf((results[index] as { bundlePath: string }).bundlePath);
      const exports = await (loaders[join(dir, name, "steps.ts").replace(/\\/gu, "/")] as () => Promise<{ who: string }>)();
      expect(exports.who).toBe(name);
    }
  });

  it("puts the aggregate entry in the run's folder too, not in the shared modules folder", async () => {
    const cacheDir = join(dir, ".cache");
    const result = await compileModules([join(dir, "one", "steps.ts")], { cwd: join(dir, "one"), cacheDir, lazy: true });
    expect(readdirSync(join(cacheDir, "modules"))).toEqual(["cjs"]);
    expect(existsSync(join(result.outDir as string, "__entry__.ts"))).toBe(true);
  });

  it("keeps a configured outDir working, with the run's folder inside it", async () => {
    const outDir = join(dir, "built");
    const result = await compileModules([join(dir, "one", "steps.ts")], {
      cwd: join(dir, "one"),
      cacheDir: join(dir, ".cache"),
      lazy: true,
      builder: { outDir },
    });
    expect((result.outDir as string).startsWith(join(outDir, "cjs"))).toBe(true);
    expect(result.bundlePath.startsWith(result.outDir as string)).toBe(true);
    const loaders = await loadersOf(result.bundlePath);
    expect(Object.keys(loaders)).toHaveLength(1);
  });

  it("hands the run's folder to the build hooks as outDir, ready before the build", async () => {
    const seen: { before?: string; after?: string; existedBefore?: boolean } = {};
    const result = await compileModules([join(dir, "one", "steps.ts")], {
      cwd: join(dir, "one"),
      cacheDir: join(dir, ".cache"),
      lazy: true,
      builder: {
        hooks: {
          before: [(context) => { seen.before = context.outDir; seen.existedBefore = existsSync(context.outDir); }],
          after: [(context) => { seen.after = context.outDir; }],
        },
      },
    });
    expect(seen.before).toBe(result.outDir);
    expect(seen.after).toBe(result.outDir);
    expect(seen.existedBefore).toBe(true);
  });

  it("removes only its own folder when disposed, and leaves another run's alone", async () => {
    const cacheDir = join(dir, ".cache");
    const one = await compileModules([join(dir, "one", "steps.ts")], { cwd: join(dir, "one"), cacheDir, lazy: true });
    const two = await compileModules([join(dir, "two", "steps.ts")], { cwd: join(dir, "two"), cacheDir, lazy: true });
    await one.dispose();
    await one.dispose();
    expect(existsSync(one.outDir as string)).toBe(false);
    expect(existsSync(two.bundlePath)).toBe(true);
    await two.dispose();
    expect(existsSync(two.outDir as string)).toBe(false);
  });

  describe("sweepStaleRunFolders", () => {
    const folder = (base: string, name: string, ageMs = 0): string => {
      const path = join(base, name);
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, "__modules__.cjs"), "");
      const when = new Date(Date.now() - ageMs);
      utimesSync(path, when, when);
      return path;
    };

    it("removes the folder of a run whose process is gone on this host", async () => {
      const base = join(dir, "cjs");
      const dead = folder(base, `${hostTag()}-2147483000-abcd1234`);
      await sweepStaleRunFolders(base);
      expect(existsSync(dead)).toBe(false);
    });

    it("keeps the folder of a run that is still alive, however old", async () => {
      const base = join(dir, "cjs");
      const alive = folder(base, `${hostTag()}-${process.pid}-abcd1234`, 3 * 24 * 60 * 60 * 1000);
      await sweepStaleRunFolders(base);
      expect(existsSync(alive)).toBe(true);
    });

    it("keeps a recent folder from another host, and removes it once it is a day old", async () => {
      const base = join(dir, "cjs");
      const recent = folder(base, "ffffff-2147483000-abcd1234", 60 * 1000);
      const old = folder(base, "ffffff-2147483001-abcd1234", 2 * 24 * 60 * 60 * 1000);
      await sweepStaleRunFolders(base);
      expect(existsSync(recent)).toBe(true);
      expect(existsSync(old)).toBe(false);
    });

    it("never touches an entry that is not a run folder", async () => {
      const base = join(dir, "cjs");
      const mine = folder(base, "keep-me", 5 * 24 * 60 * 60 * 1000);
      writeFileSync(join(base, "notes.txt"), "x");
      await sweepStaleRunFolders(base);
      expect(existsSync(mine)).toBe(true);
      expect(existsSync(join(base, "notes.txt"))).toBe(true);
    });

    it("does nothing when the folder does not exist", async () => {
      await expect(sweepStaleRunFolders(join(dir, "missing"))).resolves.toBeUndefined();
    });
  });
});
