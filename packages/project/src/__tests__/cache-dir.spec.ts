import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolveProjectCacheDir } from "../cache-dir";

let base: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "autometa-cache-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("resolveProjectCacheDir", () => {
  it("uses AUTOMETA_CACHE_DIR, absolute or relative to the project root", () => {
    const root = join(base, "a");
    expect(resolveProjectCacheDir(root, { AUTOMETA_CACHE_DIR: join(base, "elsewhere") })).toBe(join(base, "elsewhere"));
    expect(resolveProjectCacheDir(root, { AUTOMETA_CACHE_DIR: ".autometa-cache" })).toBe(resolve(root, ".autometa-cache"));
  });

  it("uses AUTOMETA_HOME/cache", () => {
    const root = join(base, "b");
    expect(resolveProjectCacheDir(root, { AUTOMETA_HOME: "home" })).toBe(join(resolve(root, "home"), "cache"));
    expect(resolveProjectCacheDir(root, { AUTOMETA_HOME: join(base, "abs-home") })).toBe(join(base, "abs-home", "cache"));
  });

  it("uses node_modules/.cache/autometa beside the project, and a sub-folder per project under a shared one", () => {
    const workspace = join(base, "workspace");
    const pkg = join(workspace, "packages", "app");
    mkdirSync(join(workspace, "node_modules"), { recursive: true });
    mkdirSync(pkg, { recursive: true });
    mkdirSync(join(pkg, "node_modules"), { recursive: true });

    expect(resolveProjectCacheDir(pkg, {})).toBe(join(pkg, "node_modules", ".cache", "autometa"));

    const other = join(workspace, "packages", "other");
    mkdirSync(other, { recursive: true });
    const shared = resolveProjectCacheDir(other, {});
    expect(dirname(shared)).toBe(join(workspace, "node_modules", ".cache", "autometa"));
    expect(shared).not.toBe(resolveProjectCacheDir(join(workspace, "packages", "third"), {}));
    expect(resolveProjectCacheDir(other, {})).toBe(shared);
  });

  it("names a project's folder under a shared node_modules by the first 16 hex digits of the root's sha1", () => {
    // The CLI's compiled modules already live at this path, so the name must not change.
    const workspace = join(base, "named");
    const pkg = join(workspace, "packages", "app");
    mkdirSync(join(workspace, "node_modules"), { recursive: true });
    mkdirSync(pkg, { recursive: true });
    const folder = createHash("sha1").update(resolve(pkg)).digest("hex").slice(0, 16);

    expect(resolveProjectCacheDir(pkg, {})).toBe(join(workspace, "node_modules", ".cache", "autometa", folder));
  });

  it("prefers the nearest node_modules over one further up", () => {
    const workspace = join(base, "nearest");
    const pkg = join(workspace, "packages", "app");
    mkdirSync(join(workspace, "node_modules"), { recursive: true });
    mkdirSync(join(pkg, "node_modules"), { recursive: true });

    expect(resolveProjectCacheDir(pkg, {})).toBe(join(pkg, "node_modules", ".cache", "autometa"));
  });

  it("falls back to a per-project folder in the OS cache when there is no node_modules", () => {
    const root = join(base, "no-node-modules");
    mkdirSync(root, { recursive: true });
    const dir = resolveProjectCacheDir(root, { XDG_CACHE_HOME: join(base, "xdg") });
    expect(dir.startsWith(join(base, "xdg", "autometa"))).toBe(true);
    expect(dir.endsWith("cache")).toBe(true);
  });
});

describe("the OS cache folder", () => {
  const homed = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => {
    const original = process.platform;
    Object.defineProperty(process, "platform", { value: platform });
    try {
      const root = join(base, "homed");
      mkdirSync(root, { recursive: true });
      return resolveProjectCacheDir(root, env);
    } finally {
      Object.defineProperty(process, "platform", { value: original });
    }
  };

  it.each([
    ["darwin", {}, join("Library", "Caches", "autometa")],
    ["linux", {}, join(".cache", "autometa")],
    ["win32", {}, join("AppData", "Local", "autometa", "Cache")],
    ["win32", { LOCALAPPDATA: "local-data" }, join("local-data", "autometa", "Cache")],
  ] as const)("is the platform's own on %s with %j", (platform, env, folder) => {
    expect(homed(platform, env)).toContain(folder);
  });
});
