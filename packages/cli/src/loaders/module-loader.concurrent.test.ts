import { mkdtempSync, promises as fsPromises, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadModule } from "./module-loader";

describe("loadModule when several runs load the same config at once", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-config-race-"));
    writeFileSync(join(dir, "autometa.config.ts"), `export default { answer: 42, padding: ${JSON.stringify("x".repeat(200_000))} };\n`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives every loader the whole module and leaves no half-written files in the cache folder", async () => {
    const cacheDir = join(dir, ".cache");
    const results = await Promise.all(
      Array.from({ length: 12 }, () => loadModule(join(dir, "autometa.config.ts"), { cwd: dir, cacheDir }))
    );
    for (const result of results) {
      // A CommonJS module comes back as the namespace of its `exports`, whose own `default` is the config.
      const exported = (result as { default?: { default?: { answer?: number } } }).default;
      expect(exported?.default?.answer).toBe(42);
    }
    const folders = readdirSync(join(cacheDir, "configs"));
    expect(folders).toHaveLength(1);
    expect(readdirSync(join(cacheDir, "configs", folders[0] as string)).filter((name) => name.includes(".tmp"))).toEqual([]);
  });

  it("never writes the cached file in place, so a run that finds it never reads half of it", async () => {
    const cacheDir = join(dir, ".cache");
    const written: string[] = [];
    const original = fsPromises.writeFile.bind(fsPromises);
    vi.spyOn(fsPromises, "writeFile").mockImplementation(((path: Parameters<typeof original>[0], ...rest: unknown[]) => {
      written.push(String(path));
      return (original as (...args: unknown[]) => Promise<void>)(path, ...rest);
    }) as typeof fsPromises.writeFile);

    await loadModule(join(dir, "autometa.config.ts"), { cwd: dir, cacheDir });

    expect(written.length).toBeGreaterThan(0);
    expect(written.filter((path) => path.endsWith(".cjs"))).toEqual([]);
    expect(readdirSync(join(cacheDir, "configs", readdirSync(join(cacheDir, "configs"))[0] as string))).toContain("config.cjs");
  });
});
