import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutorConfig } from "@autometa/config";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({ spawn: spawnMock }));

import { fileFilter, nativeRunnerFilters, orchestrate } from "./index";

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pw-filter-"));
  mkdirSync(join(dir, "features"), { recursive: true });
  for (const name of ["case+1.feature", "case1.feature", "xcase+1.feature", "a (b).feature", "case[1].feature"]) {
    writeFileSync(join(dir, "features", name), "");
  }
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const matches = (filter: string, file: string): boolean => new RegExp(filter).test(join(dir, "features", file));

describe("nativeRunnerFilters", () => {
  const one = async (argument: string): Promise<string> => (await nativeRunnerFilters([argument], dir))[0] as string;

  it("anchors an existing file and escapes it, so a regular-expression character is literal", async () => {
    const filter = await one("features/case+1.feature");

    expect(matches(filter, "case+1.feature")).toBe(true);
    expect(matches(filter, "case1.feature")).toBe(false);
    expect(matches(filter, "xcase+1.feature")).toBe(false);
    expect(matches(await one("features/a (b).feature"), "a (b).feature")).toBe(true);
  });

  it("reads the glob-escaped name `autometa list` writes as the file it stands for", async () => {
    const filters = await nativeRunnerFilters(["features/case[[]1[]].feature"], dir);

    expect(filters).toHaveLength(1);
    expect(matches(filters[0] as string, "case[1].feature")).toBe(true);
    expect(matches(filters[0] as string, "case1.feature")).toBe(false);
  });

  it("expands a glob into one filter per file", async () => {
    const filters = await nativeRunnerFilters(["features/case*.feature"], dir);

    expect(filters).toHaveLength(3);
  });

  it("matches the file by its real path too, when the folder is a symlink (macOS /var)", async () => {
    const filter = await one("features/case+1.feature");
    expect(new RegExp(filter).test(realpathSync(join(dir, "features", "case+1.feature")))).toBe(true);
  });

  it("passes an argument that matches no file through unchanged", async () => {
    expect(await nativeRunnerFilters(["features", "features/missing.feature", "checkout|refund"], dir)).toEqual([
      "features",
      "features/missing.feature",
      "checkout|refund",
    ]);
  });
});

describe("fileFilter", () => {
  const matches = (filter: string, path: string): boolean => new RegExp(filter, "u").test(path);

  it("matches exactly one POSIX file, not one with the same tail in another folder", () => {
    const filter = fileFilter("/repo/features/case.feature", posix);
    expect(matches(filter, "/repo/features/case.feature")).toBe(true);
    expect(matches(filter, "/repo/nested/features/case.feature")).toBe(false);
    expect(matches(filter, "/repo/features/case.feature.bak")).toBe(false);
  });

  it("matches a Windows file with either separator and either drive-letter case", () => {
    const filter = fileFilter("C:\\repo\\features\\case+1.feature", win32);
    expect(matches(filter, "C:\\repo\\features\\case+1.feature")).toBe(true);
    expect(matches(filter, "c:/repo/features/case+1.feature")).toBe(true);
    expect(matches(filter, "C:\\repo\\nested\\features\\case+1.feature")).toBe(false);
    expect(matches(filter, "C:\\repo\\features\\casee1.feature")).toBe(false);
  });

  it("keeps the drive of a file on another Windows drive", () => {
    const filter = fileFilter("D:\\features\\case.feature", win32);
    expect(matches(filter, "D:\\features\\case.feature")).toBe(true);
    expect(matches(filter, "C:\\features\\case.feature")).toBe(false);
  });
});

describe.each(["jest", "playwright"] as const)("autometa run with %s", (runner) => {
  beforeEach(() => {
    spawnMock.mockReset();
    spawnMock.mockImplementation(() => ({
      on(event: string, handler: (value?: unknown) => void) {
        if (event === "close") {
          queueMicrotask(() => handler(0));
        }
      },
    }));
  });

  const filtersGiven = async (...patterns: string[]): Promise<string[]> => {
    await orchestrate({
      cwd: dir,
      config: { runner, roots: { features: ["features"], steps: ["steps"] } } as ExecutorConfig,
      patterns,
      groups: undefined,
      modules: undefined,
    });
    const args = spawnMock.mock.calls[0]?.[1] as string[];
    return runner === "playwright" ? args.slice(1) : args;
  };
  const hits = (filter: string | undefined, file: string): boolean => new RegExp(filter ?? "").test(join(dir, "features", file));

  it("gives a file with a regular-expression character a filter that matches only itself", async () => {
    const [filter] = await filtersGiven("features/case+1.feature");

    expect(hits(filter, "case+1.feature")).toBe(true);
    expect(hits(filter, "case1.feature")).toBe(false);
  });

  it("gives the glob-escaped name from `autometa list` a filter for the file it names", async () => {
    const [filter] = await filtersGiven("features/case[[]1[]].feature");

    expect(hits(filter, "case[1].feature")).toBe(true);
    expect(hits(filter, "case1.feature")).toBe(false);
  });

  it("anchors a plain name too, and leaves an argument that matches no file as it is", async () => {
    const [plain, other] = await filtersGiven("features/case1.feature", "refund");

    expect(hits(plain, "case1.feature")).toBe(true);
    expect(hits(plain, "xcase1.feature")).toBe(false);
    expect(other).toBe("refund");
  });
});
