import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveCliCacheDir } from "./cache-dir";

/** The per-project folder name used under a shared node_modules cache. */
function projectFolder(projectRoot: string): string {
  return createHash("sha1").update(resolve(projectRoot)).digest("hex").slice(0, 16);
}

describe("resolveCliCacheDir", () => {
  const saved = {
    AUTOMETA_CACHE_DIR: process.env.AUTOMETA_CACHE_DIR,
    AUTOMETA_HOME: process.env.AUTOMETA_HOME,
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
  };
  let base: string;

  beforeEach(() => {
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env.AUTOMETA_HOME;
    base = realpathSync(mkdtempSync(join(tmpdir(), "autometa-cache-dir-")));
    process.env.XDG_CACHE_HOME = join(base, "xdg");
  });

  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("uses node_modules/.cache/autometa in the project root when it has a node_modules", async () => {
    mkdirSync(join(base, "node_modules"));
    expect(await resolveCliCacheDir(base)).toBe(join(base, "node_modules", ".cache", "autometa"));
  });

  it("uses a per-project folder under a shared node_modules above the project root", async () => {
    mkdirSync(join(base, "node_modules"));
    const app = join(base, "packages", "app");
    mkdirSync(app, { recursive: true });
    expect(await resolveCliCacheDir(app)).toBe(
      join(base, "node_modules", ".cache", "autometa", projectFolder(app))
    );
  });

  it("gives sibling projects that share a node_modules separate cache folders", async () => {
    mkdirSync(join(base, "node_modules"));
    const first = join(base, "packages", "first");
    const second = join(base, "packages", "second");
    mkdirSync(first, { recursive: true });
    mkdirSync(second, { recursive: true });
    const firstDir = await resolveCliCacheDir(first);
    const secondDir = await resolveCliCacheDir(second);
    expect(firstDir).not.toBe(secondDir);
    expect(firstDir).toBe(join(base, "node_modules", ".cache", "autometa", projectFolder(first)));
    expect(secondDir).toBe(join(base, "node_modules", ".cache", "autometa", projectFolder(second)));
  });

  it("keeps AUTOMETA_HOME as the explicit base, with no project folder added", async () => {
    mkdirSync(join(base, "node_modules"));
    process.env.AUTOMETA_HOME = join(base, "home");
    expect(await resolveCliCacheDir(join(base, "packages", "app"))).toBe(join(base, "home", "cache"));
  });

  it("prefers the nearest node_modules over one further up", async () => {
    mkdirSync(join(base, "node_modules"));
    mkdirSync(join(base, "packages", "app", "node_modules"), { recursive: true });
    expect(await resolveCliCacheDir(join(base, "packages", "app"))).toBe(
      join(base, "packages", "app", "node_modules", ".cache", "autometa")
    );
  });

  it("falls back to the OS cache, keyed by project root, when no node_modules is found", async () => {
    const root = join(base, "plain");
    mkdirSync(root);
    const dir = await resolveCliCacheDir(root);
    // A node_modules above the temp folder would win; only assert the fallback when there is none.
    if (!dir.includes("node_modules")) {
      expect(dir.startsWith(join(base, "xdg", "autometa"))).toBe(true);
      expect(dir.endsWith("cache")).toBe(true);
    }
  });

  it("honours AUTOMETA_CACHE_DIR first, relative to the project root", async () => {
    process.env.AUTOMETA_CACHE_DIR = "cache-here";
    expect(await resolveCliCacheDir(base)).toBe(join(base, "cache-here"));
  });
});
