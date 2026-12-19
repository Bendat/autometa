import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { watchFolder, type WatchFs } from "./fs-source";

/**
 * The real watcher: what `fs.watch` reports for a folder and everything below it, in the mode of the platform the tests run on
 * (one watcher for each folder on Linux, Node's native recursive watch on macOS and Windows). On macOS the folder-by-folder mode
 * runs as well, since it works there; on Windows it cannot, as the system locks a folder that is watched.
 */
const MODES: readonly NodeJS.Platform[] = process.platform === "darwin" ? ["darwin", "linux"] : [process.platform];

describe.each(MODES)("watchFolder on the real file system (%s mode)", (platform) => {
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
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, { platform });
    await settle(dir, seen);

    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(dir, "src", "deep", "orders.steps.ts"), "export {};\n", "utf8");

    await waitFor(seen, (files) => files.includes("src/deep/orders.steps.ts"));
  });

  it("reports a file changed again", async () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, { platform });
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
    handle = watchFolder(root, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, { platform });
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
      platform,
      ignore: (path) => path === join(root, "cache"),
    });
    await settle(root, seen);

    renameSync(join(root, "steps"), join(root, "cache", "steps"));

    await waitFor(seen, (files) => files.includes("steps/a.steps.ts"));
  });

  it("lets the folder being watched be renamed, and reports its files", async () => {
    const root = join(dir, "project");
    mkdirSync(join(root, "steps"), { recursive: true });
    writeFileSync(join(root, "steps", "a.steps.ts"), "export {};\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(root, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, { platform });
    await settle(root, seen);

    // On Windows a folder with a watch handle on it cannot be renamed: the watch must not hold one on any folder below the root.
    expect(() => renameSync(join(root, "steps"), join(root, "specs"))).not.toThrow();

    await waitFor(seen, (files) => files.includes("steps/a.steps.ts"));
  });

  it.skipIf(process.platform === "win32")(
    "watches the files of a folder that another folder replaced",
    async () => {
      const root = join(dir, "project");
      mkdirSync(join(root, "steps"), { recursive: true });
      writeFileSync(join(root, "steps", "old.steps.ts"), "export {};\n", "utf8");
      mkdirSync(join(dir, "replacement"));
      writeFileSync(join(dir, "replacement", "new.steps.ts"), "export {};\n", "utf8");
      const seen: string[] = [];
      handle = watchFolder(root, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined, { platform });
      await settle(root, seen);

      renameSync(join(root, "steps"), join(dir, "moved-away"));
      renameSync(join(dir, "replacement"), join(root, "steps"));
      await waitFor(seen, (files) => files.includes("steps/new.steps.ts"));
      seen.length = 0;

      writeFileSync(join(root, "steps", "new.steps.ts"), "export const changed = true;\n", "utf8");
      await waitFor(seen, (files) => files.includes("steps/new.steps.ts"));
    }
  );

  it("throws for a folder that is not there, so the supervisor can fail with AM3510", () => {
    expect(() => watchFolder(join(dir, "gone"), () => undefined, () => undefined, { platform })).toThrow(/ENOENT/u);
  });

  it("survives a folder that is created and removed again while the watch runs", async () => {
    const errors: Error[] = [];
    handle = watchFolder(dir, () => undefined, (error) => errors.push(error), { platform });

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
      platform,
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
  const treeListeners = new Map<string, (name: string | null) => void>();
  const treeErrorHandlers = new Map<string, (error: Error) => void>();
  const watchedTrees: string[] = [];
  const closedTrees: string[] = [];
  /** Which folder is at a path, by a made-up id: change it to say another folder now stands there. */
  const identities = new Map<string, string>();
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
    watchTree: (dir, onEvent, onError) => {
      watchedTrees.push(dir);
      treeListeners.set(dir, onEvent);
      treeErrorHandlers.set(dir, onError);
      return { close: () => closedTrees.push(dir) };
    },
    isDirectory: (path) => directories.has(path),
    identity: (path) => (directories.has(path) ? (identities.get(path) ?? path) : undefined),
  };
  return {
    fs,
    listed,
    watched,
    closed,
    listeners,
    errorHandlers,
    directories,
    tree,
    treeListeners,
    treeErrorHandlers,
    watchedTrees,
    closedTrees,
    identities,
  };
};

const errno = (code: string, message: string): Error => Object.assign(new Error(`${code}: ${message}`), { code });

describe("watchFolder, one watcher for each folder (Linux), with a file system that changes under it", () => {
  const root = resolve("/p");
  const at = (...parts: string[]): string => join(root, ...parts);

  it("skips a folder that is gone by the time it is read, and watches the rest", () => {
    const fake = fakeFs({ [root]: ["src", "gone"], [at("src")]: [], [at("gone")]: errno("ENOENT", `scandir '${at("gone")}'`) });
    const errors: Error[] = [];

    const handle = watchFolder(root, () => undefined, (error) => errors.push(error), { platform: "linux", fs: fake.fs });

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

    expect(() => watchFolder(root, () => undefined, () => undefined, { platform: "linux", fs: fake.fs }).close()).not.toThrow();
    expect(fake.watched).toContain(at("src"));
  });

  it("still throws when the root itself cannot be read, so the supervisor can fail with AM3510", () => {
    const fake = fakeFs({ [root]: errno("ENOENT", "scandir root") });

    expect(() => watchFolder(root, () => undefined, () => undefined, { platform: "linux", fs: fake.fs })).toThrow(/ENOENT/u);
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
      platform: "linux",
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
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

    fake.directories.add(at("new"));
    fake.tree[at("new")] = ["early.ts"];
    fake.listeners.get(root)?.("new");

    expect(fake.watched).toContain(at("new"));
    expect(seen).toEqual(["new", join("new", "early.ts")]);
    handle.close();
  });

  it("does not watch an ignored folder that appears later", () => {
    const fake = fakeFs({ [root]: [] });
    const handle = watchFolder(root, () => undefined, () => undefined, { platform: "linux", fs: fake.fs, ignore: (path) => path === at("cache") });

    fake.directories.add(at("cache"));
    fake.tree[at("cache")] = [];
    fake.listeners.get(root)?.("cache");

    expect(fake.watched).toEqual([root]);
    handle.close();
  });

  it("survives a new folder that is removed before it is read", () => {
    const fake = fakeFs({ [root]: [] });
    const errors: Error[] = [];
    const handle = watchFolder(root, () => undefined, (error) => errors.push(error), { platform: "linux", fs: fake.fs });

    fake.directories.add(at("fleeting"));
    fake.listeners.get(root)?.("fleeting");

    expect(errors).toEqual([]);
    handle.close();
  });

  it("stops watching a folder that was removed, and what is below it", () => {
    const fake = fakeFs({ [root]: ["src"], [at("src")]: ["deep"], [at("src", "deep")]: [] });
    const handle = watchFolder(root, () => undefined, () => undefined, { platform: "linux", fs: fake.fs });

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
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });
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
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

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
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

    fake.errorHandlers.get(at("steps"))?.(errno("ENOENT", "watch steps"));

    expect(seen).toEqual([join("steps", "a.steps.ts")]);
    handle.close();
  });

  it("reports the files of a removed folder once, however often the system reports the removal", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

    fake.directories.delete(at("steps"));
    fake.listeners.get(root)?.("steps");
    fake.listeners.get(root)?.("steps");

    expect(seen.filter((file) => file.endsWith("a.steps.ts"))).toHaveLength(1);
    handle.close();
  });

  it("reports nothing for the files of the folders it watches when it is closed", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
    const seen: string[] = [];

    watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs }).close();

    expect(seen).toEqual([]);
  });

  it("drops a folder watch that fails because the folder is gone, and reports any other failure", () => {
    const fake = fakeFs({ [root]: ["src"], [at("src")]: [] });
    const errors: Error[] = [];
    const handle = watchFolder(root, () => undefined, (error) => errors.push(error), { platform: "linux", fs: fake.fs });

    fake.errorHandlers.get(at("src"))?.(errno("ENOENT", "watch src"));
    expect(errors).toEqual([]);
    expect(fake.closed).toEqual([at("src")]);

    const other = errno("ENOSPC", "watch root");
    fake.errorHandlers.get(root)?.(other);
    expect(errors).toEqual([other]);
    handle.close();
  });
});

describe("watchFolder, one folder replacing another at the same path (Linux)", () => {
  const root = resolve("/p");
  const at = (...parts: string[]): string => join(root, ...parts);

  it("reports the files of the folder that was replaced, then lists and watches the replacement and reports its files", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["old.steps.ts"] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

    fake.identities.set(at("steps"), "another folder");
    fake.tree[at("steps")] = ["new.steps.ts"];
    fake.listeners.get(root)?.("steps");

    expect(seen.sort()).toEqual(["steps", join("steps", "new.steps.ts"), join("steps", "old.steps.ts")].sort());
    expect(fake.closed).toEqual([at("steps")]);
    expect(fake.watched).toEqual([root, at("steps"), at("steps")]);
    handle.close();
  });

  it("sees a change in the replacement through its new watcher", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: [] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });
    fake.identities.set(at("steps"), "another folder");
    fake.listeners.get(root)?.("steps");
    seen.length = 0;

    fake.listeners.get(at("steps"))?.("late.steps.ts");

    expect(seen).toEqual([join("steps", "late.steps.ts")]);
    handle.close();
  });

  it("replaces the folders below the replaced one as well", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["deep"], [at("steps", "deep")]: ["old.steps.ts"] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

    fake.identities.set(at("steps"), "another folder");
    fake.tree[at("steps", "deep")] = ["new.steps.ts"];
    fake.listeners.get(root)?.("steps");

    expect(fake.closed.sort()).toEqual([at("steps"), at("steps", "deep")].sort());
    expect(seen).toContain(join("steps", "deep", "old.steps.ts"));
    expect(seen).toContain(join("steps", "deep", "new.steps.ts"));
    handle.close();
  });

  it("keeps the watcher of a folder that is still the same folder", () => {
    const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
    const seen: string[] = [];
    const handle = watchFolder(root, (file) => seen.push(file), () => undefined, { platform: "linux", fs: fake.fs });

    fake.listeners.get(root)?.("steps");

    expect(seen).toEqual(["steps"]);
    expect(fake.closed).toEqual([]);
    expect(fake.watched).toEqual([root, at("steps")]);
    handle.close();
  });
});

describe("watchFolder on macOS and Windows: one native recursive watch on the root", () => {
  const root = resolve("/p");
  const at = (...parts: string[]): string => join(root, ...parts);
  const PLATFORMS: readonly NodeJS.Platform[] = ["darwin", "win32"];

  describe.each(PLATFORMS)("%s", (platform) => {
    const start = (
      fake: ReturnType<typeof fakeFs>,
      seen: string[],
      options: { ignore?: (path: string) => boolean; errors?: Error[] } = {}
    ) =>
      watchFolder(root, (file) => seen.push(file), (error) => options.errors?.push(error), {
        platform,
        fs: fake.fs,
        ignore: options.ignore,
      });
    const event = (fake: ReturnType<typeof fakeFs>, name: string | null): void => fake.treeListeners.get(root)?.(name);

    it("holds one watch, on the root, and none on any other folder", () => {
      const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["deep"], [at("steps", "deep")]: [] });

      const handle = start(fake, []);

      expect(fake.watchedTrees).toEqual([root]);
      expect(fake.watched).toEqual([]);
      handle.close();
      expect(fake.closedTrees).toEqual([root]);
    });

    it("reports a file the system names, from the root, and nothing it lists at the start", () => {
      const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
      const seen: string[] = [];
      const handle = start(fake, seen);
      expect(seen).toEqual([]);

      event(fake, join("steps", "a.steps.ts"));
      event(fake, null);
      event(fake, "");

      expect(seen).toEqual([join("steps", "a.steps.ts")]);
      handle.close();
    });

    it("lists neither a folder the caller ignores nor reports what the system says is in it or below it", () => {
      const fake = fakeFs({ [root]: ["cache", "src"], [at("cache")]: ["deep"], [at("cache", "deep")]: [], [at("src")]: [] });
      const seen: string[] = [];
      const handle = start(fake, seen, { ignore: (path) => path === at("cache") });

      event(fake, "cache");
      event(fake, join("cache", "noise.ts"));
      event(fake, join("cache", "deep", "noise.ts"));
      event(fake, join("src", "a.ts"));

      expect(fake.listed.some((dir) => dir.includes("cache"))).toBe(false);
      expect(seen).toEqual([join("src", "a.ts")]);
      handle.close();
    });

    it("lists the folder that appears and reports the files already in it, at any depth", () => {
      const fake = fakeFs({ [root]: [] });
      const seen: string[] = [];
      const handle = start(fake, seen);

      fake.directories.add(at("new"));
      fake.directories.add(at("new", "deep"));
      fake.tree[at("new")] = ["early.ts", "deep"];
      fake.tree[at("new", "deep")] = ["deeper.ts"];
      event(fake, "new");

      expect(seen.sort()).toEqual(["new", join("new", "early.ts"), join("new", "deep", "deeper.ts")].sort());
      handle.close();
    });

    it("survives a new folder that is removed before it is read", () => {
      const fake = fakeFs({ [root]: [] });
      const errors: Error[] = [];
      const handle = start(fake, [], { errors });

      fake.directories.add(at("fleeting"));
      event(fake, "fleeting");

      expect(errors).toEqual([]);
      handle.close();
    });

    it("skips a folder that is gone when listed at the start, and one it may not read", () => {
      const fake = fakeFs({
        [root]: ["gone", "locked", "src"],
        [at("gone")]: errno("ENOENT", "scandir gone"),
        [at("locked")]: errno("EACCES", "scandir locked"),
        [at("src")]: [],
      });

      expect(() => start(fake, []).close()).not.toThrow();
    });

    it("throws when the root cannot be read, so the supervisor can fail with AM3510", () => {
      const fake = fakeFs({ [root]: errno("ENOENT", "scandir root") });

      expect(() => start(fake, [])).toThrow(/ENOENT/u);
      expect(fake.closedTrees).toEqual([root]);
    });

    it("reports every file it knew of in a folder that is removed, and in the folders below it, once", () => {
      const fake = fakeFs({
        [root]: ["steps", "keep.ts"],
        [at("steps")]: ["a.steps.ts", "deep"],
        [at("steps", "deep")]: ["b.steps.ts"],
      });
      const seen: string[] = [];
      const handle = start(fake, seen);

      fake.directories.delete(at("steps"));
      fake.directories.delete(at("steps", "deep"));
      event(fake, "steps");
      event(fake, "steps");

      expect(seen.sort()).toEqual(["steps", "steps", join("steps", "a.steps.ts"), join("steps", "deep", "b.steps.ts")].sort());
      handle.close();
    });

    it("reports the files a folder was seen to gain, when it is moved into a folder the caller ignores", () => {
      const fake = fakeFs({ [root]: ["steps", "cache"], [at("steps")]: [], [at("cache")]: [] });
      const seen: string[] = [];
      const handle = start(fake, seen, { ignore: (path) => path === at("cache") });

      event(fake, join("steps", "late.steps.ts"));
      seen.length = 0;
      fake.directories.delete(at("steps"));
      event(fake, "steps");
      event(fake, join("cache", "steps"));

      expect(seen).toContain(join("steps", "late.steps.ts"));
      expect(seen.some((file) => file.startsWith("cache"))).toBe(false);
      handle.close();
    });

    it("reports the files of a folder renamed within the tree, under the old name, and lists the new one", () => {
      const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
      const seen: string[] = [];
      const handle = start(fake, seen);

      fake.directories.delete(at("steps"));
      fake.directories.add(at("specs"));
      fake.tree[at("specs")] = ["a.steps.ts"];
      event(fake, "steps");
      event(fake, "specs");

      expect(seen).toContain(join("steps", "a.steps.ts"));
      expect(seen).toContain(join("specs", "a.steps.ts"));
      handle.close();
    });

    it("lists a folder that another folder replaced and reports the files of both", () => {
      const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["old.steps.ts"] });
      const seen: string[] = [];
      const handle = start(fake, seen);

      fake.identities.set(at("steps"), "another folder");
      fake.tree[at("steps")] = ["new.steps.ts"];
      event(fake, "steps");

      expect(seen).toContain(join("steps", "old.steps.ts"));
      expect(seen).toContain(join("steps", "new.steps.ts"));
      handle.close();
    });

    it("reports the files it knew of when the watch fails because the folder is gone, and any other failure as an error", () => {
      const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
      const seen: string[] = [];
      const errors: Error[] = [];
      const handle = start(fake, seen, { errors });

      fake.treeErrorHandlers.get(root)?.(errno("EPERM", "watch root"));
      expect(seen).toEqual([join("steps", "a.steps.ts")]);
      expect(errors).toEqual([]);

      const other = errno("ENOSPC", "watch root");
      fake.treeErrorHandlers.get(root)?.(other);
      expect(errors).toEqual([other]);
      handle.close();
    });

    it("reports nothing once closed", () => {
      const fake = fakeFs({ [root]: ["steps"], [at("steps")]: ["a.steps.ts"] });
      const seen: string[] = [];

      start(fake, seen).close();
      event(fake, join("steps", "a.steps.ts"));

      expect(seen).toEqual([]);
    });
  });
});

describe("watchFolder picks its mode by platform", () => {
  const root = resolve("/p");

  it.each(["linux", "freebsd", "aix"] as const)("watches each folder on %s", (platform) => {
    const fake = fakeFs({ [root]: ["steps"], [join(root, "steps")]: [] });

    watchFolder(root, () => undefined, () => undefined, { platform, fs: fake.fs }).close();

    expect(fake.watched).toEqual([root, join(root, "steps")]);
    expect(fake.watchedTrees).toEqual([]);
  });

  it.each(["darwin", "win32"] as const)("makes one native recursive watch on %s", (platform) => {
    const fake = fakeFs({ [root]: ["steps"], [join(root, "steps")]: [] });

    watchFolder(root, () => undefined, () => undefined, { platform, fs: fake.fs }).close();

    expect(fake.watched).toEqual([]);
    expect(fake.watchedTrees).toEqual([root]);
  });
});
