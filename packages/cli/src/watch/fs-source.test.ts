import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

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

  /** Writes a file in `folder` until the watcher reports one, so what a test does next cannot happen before the system is watching. */
  const settle = async (folder: string, seen: string[]): Promise<void> => {
    const deadline = Date.now() + 10_000;
    for (let round = 0; seen.length === 0 && Date.now() < deadline; round += 1) {
      writeFileSync(join(folder, "probe.ts"), `export const probe = ${round};\n`, "utf8");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    seen.length = 0;
  };

  it("reports a file written in a folder that did not exist when the watch started, from the root", async () => {
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);
    await settle(dir, seen);

    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(dir, "src", "deep", "orders.steps.ts"), "export {};\n", "utf8");

    await waitFor(seen, (files) => files.includes("src/deep/orders.steps.ts"));
  });

  it("reports a file changed again", async () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);
    await settle(dir, seen);

    writeFileSync(join(dir, "src", "a.ts"), "export const a = 2;\n", "utf8");
    await waitFor(seen, (files) => files.includes("src/a.ts"));
  });

  it("reports the files of a folder moved out of the tree", async () => {
    const root = join(dir, "project");
    mkdirSync(join(root, "steps", "deep"), { recursive: true });
    writeFileSync(join(root, "steps", "a.steps.ts"), "export {};\n", "utf8");
    writeFileSync(join(root, "steps", "deep", "b.steps.ts"), "export {};\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(root, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);
    await settle(root, seen);

    renameSync(join(root, "steps"), join(dir, "elsewhere"));

    await waitFor(seen, (files) => files.includes("steps/a.steps.ts") && files.includes("steps/deep/b.steps.ts"));
  });

  it("reports the files of a folder moved into a folder the caller ignores", async () => {
    const root = join(dir, "project");
    mkdirSync(join(root, "steps"), { recursive: true });
    mkdirSync(join(root, "cache"));
    writeFileSync(join(root, "steps", "a.steps.ts"), "export {};\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(root, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, {
      ignore: (path) => path === join(root, "cache"),
    });
    await settle(root, seen);

    renameSync(join(root, "steps"), join(root, "cache", "steps"));

    await waitFor(seen, (files) => files.includes("steps/a.steps.ts"));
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
    await settle(dir, seen);

    writeFileSync(join(dir, "cache", "noise.ts"), "export {};\n", "utf8");
    writeFileSync(join(dir, "src", "a.ts"), "export {};\n", "utf8");

    await waitFor(seen, (files) => files.includes("src/a.ts"));
    expect(seen.some((file) => file.startsWith("cache"))).toBe(false);
  });
});

/**
 * A file system that lists and watches from a table, so a folder can vanish between the listing and the watch. Every path (the
 * keys of the table, the ones given to the watcher, the ones it reports) is made with `join` and `resolve`, as the watcher makes
 * its own, so the table means the same on a platform whose separator is not `/`.
 */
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
      return entry.map((name) => ({ name, directory: directories.has(join(dir, name)) }));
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
  const root = resolve("/p");
  const at = (...parts: string[]): string => join(root, ...parts);

  it("skips a folder that is gone by the time it is read, and watches the rest", () => {
    const fake = fakeFs({ [root]: ["src", "gone"], [at("src")]: [], [at("gone")]: errno("ENOENT", `scandir '${at("gone")}'`) });
    const errors: Error[] = [];

    const handle = watchFolder(root, () => undefined, (error) => errors.push(error), { fs: fake.fs });

    expect(errors).toEqual([]);
    expect(fake.watched).toContain(at("src"));
    expect(fake.closed).toContain(at("gone"));
    handle.close();
  });

  it("skips an entry that stopped being a folder (ENOTDIR) and one it may not read (EACCES)", () => {
    const fake = fakeFs({
      [root]: ["swapped", "locked", "src"],
      [at("swapped")]: errno("ENOTDIR", "scandir swapped"),
      [at("locked")]: errno("EACCES", "scandir locked"),
      [at("src")]: [],
    });

    expect(() => watchFolder(root, () => undefined, () => undefined, { fs: fake.fs }).close()).not.toThrow();
    expect(fake.watched).toContain(at("src"));
  });

  it("still throws when the root itself cannot be read, so the supervisor can fail with AM3510", () => {
    const fake = fakeFs({ [root]: errno("ENOENT", "scandir root") });

    expect(() => watchFolder(root, () => undefined, () => undefined, { fs: fake.fs })).toThrow(/ENOENT/u);
  });

  it("neither lists nor watches the folders the caller ignores", () => {
    const fake = fakeFs({
      [root]: ["cache", "node_modules", "src"],
      [at("cache")]: ["watch"],
      [at("cache", "watch")]: [],
      [at("node_modules")]: [],
      [at("src")]: [],
    });

    const handle = watchFolder(root, () => undefined, () => undefined, {
      fs: fake.fs,
      ignore: (path) => path === at("cache") || basename(path) === "node_modules",
    });

    expect(fake.watched.sort()).toEqual([root, at("src")].sort());
    expect(fake.listed.some((dir) => dir.includes("cache") || dir.includes("node_modules"))).toBe(false);
    handle.close();
  });

  it("watches a folder that appears later and reports the files already in it", () => {
    const fake = fakeFs({ [root]: [] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { fs: fake.fs });

    fake.directories.add(at("new"));
    fake.tree[at("new")] = ["early.ts"];
    fake.listeners.get(root)?.("new");

    expect(fake.watched).toContain(at("new"));
    expect(seen).toEqual(["new", join("new", "early.ts")]);
    handle.close();
  });

  it("does not watch an ignored folder that appears later", () => {
    const fake = fakeFs({ [root]: [] });
    const handle = watchFolder(root, () => undefined, () => undefined, { fs: fake.fs, ignore: (path) => path === at("cache") });

    fake.directories.add(at("cache"));
    fake.tree[at("cache")] = [];
    fake.listeners.get(root)?.("cache");

    expect(fake.watched).toEqual([root]);
    handle.close();
  });

  it("survives a new folder that is removed before it is read", () => {
    const fake = fakeFs({ [root]: [] });
    const errors: Error[] = [];
    const handle = watchFolder(root, () => undefined, (error) => errors.push(error), { fs: fake.fs });

    fake.directories.add(at("fleeting"));
    fake.listeners.get(root)?.("fleeting");

    expect(errors).toEqual([]);
    handle.close();
  });

  it("stops watching a folder that was removed, and what is below it", () => {
    const fake = fakeFs({ [root]: ["src"], [at("src")]: ["deep"], [at("src", "deep")]: [] });
    const handle = watchFolder(root, () => undefined, () => undefined, { fs: fake.fs });

    fake.directories.delete(at("src"));
    fake.directories.delete(at("src", "deep"));
    fake.listeners.get(root)?.("src");

    expect(fake.closed.sort()).toEqual([at("src"), at("src", "deep")].sort());
    handle.close();
  });

  it("reports every file it had seen in a folder that is removed, and in the folders below it", () => {
    const fake = fakeFs({
      [root]: ["steps", "keep.ts"],
      [at("steps")]: ["a.steps.ts", "deep"],
      [at("steps", "deep")]: ["b.steps.ts"],
    });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { fs: fake.fs });
    expect(seen).toEqual([]);

    fake.directories.delete(at("steps"));
    fake.directories.delete(at("steps", "deep"));
    fake.listeners.get(root)?.("steps");

    expect(seen.sort()).toEqual(
      ["steps", join("steps", "a.steps.ts"), join("steps", "deep", "b.steps.ts")].sort()
    );
    handle.close();
  });

  it("reports a file that was written in a folder after the watch began when the folder is removed", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: [] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { fs: fake.fs });

    fake.listeners.get(at("steps"))?.("late.steps.ts");
    seen.length = 0;
    fake.directories.delete(at("steps"));
    fake.listeners.get(root)?.("steps");

    expect(seen).toContain(join("steps", "late.steps.ts"));
    handle.close();
  });

  it("reports the files of a folder whose watch fails because the folder is gone", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { fs: fake.fs });

    fake.errorHandlers.get(at("steps"))?.(errno("ENOENT", "watch steps"));

    expect(seen).toEqual([join("steps", "a.steps.ts")]);
    handle.close();
  });

  it("reports the files of a removed folder once, however often the system reports the removal", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { fs: fake.fs });

    fake.directories.delete(at("steps"));
    fake.listeners.get(root)?.("steps");
    fake.listeners.get(root)?.("steps");

    expect(seen.filter((file) => file.endsWith("a.steps.ts"))).toHaveLength(1);
    handle.close();
  });

  it("reports nothing for the files of the folders it watches when it is closed", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
    const seen: string[] = [];

    watchFolder(root, (file) => seen.push(file), () => undefined, { fs: fake.fs }).close();

    expect(seen).toEqual([]);
  });

  it("drops a folder watch that fails because the folder is gone, and reports any other failure", () => {
    const fake = fakeFs({ [root]: ["src"], [at("src")]: [] });
    const errors: Error[] = [];
    const handle = watchFolder(root, () => undefined, (error) => errors.push(error), { fs: fake.fs });

    fake.errorHandlers.get(at("src"))?.(errno("ENOENT", "watch src"));
    expect(errors).toEqual([]);
    expect(fake.closed).toEqual([at("src")]);

    const other = errno("ENOSPC", "watch root");
    fake.errorHandlers.get(root)?.(other);
    expect(errors).toEqual([other]);
    handle.close();
  });
});
