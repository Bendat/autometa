import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { watchFolder, type WatchFs } from "./fs-source";

/** The real watcher: what `fs.watch` reports for a folder and everything below it. Recursive watching is Node's own on every platform. */
describe("watchFolder", () => {
  let dir = "";
  let handle: { close(): void } | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-watch-"));
  });
  afterEach(() => {
    handle?.close();
    handle = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  const waitFor = async (seen: string[], predicate: (files: string[]) => boolean): Promise<void> => {
    const deadline = Date.now() + 10_000;
    while (!predicate(seen) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(predicate(seen), `saw ${JSON.stringify(seen)}`).toBe(true);
  };

  it("reports a file written in a folder that did not exist when the watch started, from the root", async () => {
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);

    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(dir, "src", "deep", "orders.steps.ts"), "export {};\n", "utf8");

    await waitFor(seen, (files) => files.includes("src/deep/orders.steps.ts"));
  });

  it("reports a file changed again", async () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);

    writeFileSync(join(dir, "src", "a.ts"), "export const a = 2;\n", "utf8");
    await waitFor(seen, (files) => files.includes("src/a.ts"));
  });

  it("throws for a folder that is not there, so the supervisor can fail with AM3510", () => {
    expect(() => watchFolder(join(dir, "gone"), () => undefined, () => undefined)).toThrow(/ENOENT/u);
  });

  it("survives a folder that is created and removed again while the watch runs", async () => {
    const errors: Error[] = [];
    handle = watchFolder(dir, () => undefined, (error) => errors.push(error));

    for (let round = 0; round < 20; round += 1) {
      mkdirSync(join(dir, `scratch-${round}`, "deep"), { recursive: true });
      writeFileSync(join(dir, `scratch-${round}`, "deep", "a.ts"), "export {};\n", "utf8");
      rmSync(join(dir, `scratch-${round}`), { recursive: true, force: true });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(errors).toEqual([]);
  });

  it("does not watch a folder the caller ignores, and reports nothing from it", async () => {
    mkdirSync(join(dir, "cache"));
    mkdirSync(join(dir, "src"));
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, {
      ignore: (path) => path === join(dir, "cache"),
    });

    writeFileSync(join(dir, "cache", "noise.ts"), "export {};\n", "utf8");
    writeFileSync(join(dir, "src", "a.ts"), "export {};\n", "utf8");

    await waitFor(seen, (files) => files.includes("src/a.ts"));
    expect(seen.some((file) => file.startsWith("cache"))).toBe(false);
  });
});

/** A file system that lists and watches from a table, so a folder can vanish between the listing and the watch. */
const fakeFs = (tree: Record<string, readonly string[] | Error>) => {
  const listed: string[] = [];
  const watched: string[] = [];
  const closed: string[] = [];
  const listeners = new Map<string, (name: string | null) => void>();
  const errorHandlers = new Map<string, (error: Error) => void>();
  const directories = new Set(Object.keys(tree));
  const fs: WatchFs = {
    readdir: (dir) => {
      listed.push(dir);
      const entry = tree[dir];
      if (entry === undefined) {
        throw Object.assign(new Error(`ENOENT: no such file or directory, scandir '${dir}'`), { code: "ENOENT" });
      }
      if (entry instanceof Error) {
        throw entry;
      }
      return entry.map((name) => ({ name, directory: directories.has(`${dir}/${name}`) }));
    },
    watch: (dir, onEvent, onError) => {
      watched.push(dir);
      listeners.set(dir, onEvent);
      errorHandlers.set(dir, onError);
      return { close: () => closed.push(dir) };
    },
    isDirectory: (path) => directories.has(path),
  };
  return { fs, listed, watched, closed, listeners, errorHandlers, directories, tree };
};

const errno = (code: string, message: string): Error => Object.assign(new Error(`${code}: ${message}`), { code });

describe("watchFolder with a file system that changes under it", () => {
  const roots = "/p";

  it("skips a folder that is gone by the time it is read, and watches the rest", () => {
    const fake = fakeFs({ "/p": ["src", "gone"], "/p/src": [], "/p/gone": errno("ENOENT", "scandir '/p/gone'") });
    const errors: Error[] = [];

    const handle = watchFolder(roots, () => undefined, (error) => errors.push(error), { fs: fake.fs });

    expect(errors).toEqual([]);
    expect(fake.watched).toContain("/p/src");
    expect(fake.closed).toContain("/p/gone");
    handle.close();
  });

  it("skips an entry that stopped being a folder (ENOTDIR) and one it may not read (EACCES)", () => {
    const fake = fakeFs({
      "/p": ["swapped", "locked", "src"],
      "/p/swapped": errno("ENOTDIR", "scandir '/p/swapped'"),
      "/p/locked": errno("EACCES", "scandir '/p/locked'"),
      "/p/src": [],
    });

    expect(() => watchFolder(roots, () => undefined, () => undefined, { fs: fake.fs }).close()).not.toThrow();
    expect(fake.watched).toContain("/p/src");
  });

  it("still throws when the root itself cannot be read, so the supervisor can fail with AM3510", () => {
    const fake = fakeFs({ "/p": errno("ENOENT", "scandir '/p'") });

    expect(() => watchFolder(roots, () => undefined, () => undefined, { fs: fake.fs })).toThrow(/ENOENT/u);
  });

  it("neither lists nor watches the folders the caller ignores", () => {
    const fake = fakeFs({ "/p": ["cache", "node_modules", "src"], "/p/cache": ["watch"], "/p/cache/watch": [], "/p/node_modules": [], "/p/src": [] });

    const handle = watchFolder(roots, () => undefined, () => undefined, {
      fs: fake.fs,
      ignore: (path) => path === "/p/cache" || path.endsWith("/node_modules"),
    });

    expect(fake.watched.sort()).toEqual(["/p", "/p/src"]);
    expect(fake.listed.some((dir) => dir.includes("cache") || dir.includes("node_modules"))).toBe(false);
    handle.close();
  });

  it("watches a folder that appears later and reports the files already in it", () => {
    const fake = fakeFs({ "/p": [] });
    const seen: string[] = [];
    const handle = watchFolder(roots, (file) => seen.push(file), () => undefined, { fs: fake.fs });

    fake.directories.add("/p/new");
    fake.tree["/p/new"] = ["early.ts"];
    fake.listeners.get("/p")?.("new");

    expect(fake.watched).toContain("/p/new");
    expect(seen).toEqual(["new", "new/early.ts"]);
    handle.close();
  });

  it("does not watch an ignored folder that appears later", () => {
    const fake = fakeFs({ "/p": [] });
    const handle = watchFolder(roots, () => undefined, () => undefined, { fs: fake.fs, ignore: (path) => path === "/p/cache" });

    fake.directories.add("/p/cache");
    fake.tree["/p/cache"] = [];
    fake.listeners.get("/p")?.("cache");

    expect(fake.watched).toEqual(["/p"]);
    handle.close();
  });

  it("survives a new folder that is removed before it is read", () => {
    const fake = fakeFs({ "/p": [] });
    const errors: Error[] = [];
    const handle = watchFolder(roots, () => undefined, (error) => errors.push(error), { fs: fake.fs });

    fake.directories.add("/p/fleeting");
    fake.listeners.get("/p")?.("fleeting");

    expect(errors).toEqual([]);
    handle.close();
  });

  it("stops watching a folder that was removed, and what is below it", () => {
    const fake = fakeFs({ "/p": ["src"], "/p/src": ["deep"], "/p/src/deep": [] });
    const handle = watchFolder(roots, () => undefined, () => undefined, { fs: fake.fs });

    fake.directories.delete("/p/src");
    fake.directories.delete("/p/src/deep");
    fake.listeners.get("/p")?.("src");

    expect(fake.closed.sort()).toEqual(["/p/src", "/p/src/deep"]);
    handle.close();
  });

  it("drops a folder watch that fails because the folder is gone, and reports any other failure", () => {
    const fake = fakeFs({ "/p": ["src"], "/p/src": [] });
    const errors: Error[] = [];
    const handle = watchFolder(roots, () => undefined, (error) => errors.push(error), { fs: fake.fs });

    fake.errorHandlers.get("/p/src")?.(errno("ENOENT", "watch /p/src"));
    expect(errors).toEqual([]);
    expect(fake.closed).toEqual(["/p/src"]);

    const other = errno("ENOSPC", "watch /p");
    fake.errorHandlers.get("/p")?.(other);
    expect(errors).toEqual([other]);
    handle.close();
  });
});
