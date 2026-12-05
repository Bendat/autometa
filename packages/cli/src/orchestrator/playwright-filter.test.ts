import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecutorConfig } from "@autometa/config";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", () => ({ spawn: spawnMock }));
vi.mock("../utils/glob", () => ({
  expandFilePatterns: vi.fn(async (patterns: readonly string[]) => [...patterns]),
}));

import { fileFilter, orchestrate, playwrightFilter } from "./index";

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "pw-filter-"));
  mkdirSync(join(dir, "features"), { recursive: true });
  for (const name of ["case+1.feature", "case1.feature", "xcase+1.feature", "a (b).feature"]) {
    writeFileSync(join(dir, "features", name), "");
  }
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const matches = (filter: string, file: string): boolean => new RegExp(filter).test(join(dir, "features", file));

describe("playwrightFilter", () => {
  it("anchors an existing file and escapes it, so a regular-expression character is literal", () => {
    const filter = playwrightFilter("features/case+1.feature", dir);

    expect(matches(filter, "case+1.feature")).toBe(true);
    expect(matches(filter, "case1.feature")).toBe(false);
    expect(matches(filter, "xcase+1.feature")).toBe(false);
    expect(matches(playwrightFilter("features/a (b).feature", dir), "a (b).feature")).toBe(true);
  });

  it("matches the file by its real path too, when the folder is a symlink (macOS /var)", () => {
    const filter = playwrightFilter("features/case+1.feature", dir);
    expect(new RegExp(filter).test(realpathSync(join(dir, "features", "case+1.feature")))).toBe(true);
  });

  it("passes anything that is not an existing file through unchanged", () => {
    expect(playwrightFilter("features", dir)).toBe("features");
    expect(playwrightFilter("features/missing.feature", dir)).toBe("features/missing.feature");
    expect(playwrightFilter("checkout|refund", dir)).toBe("checkout|refund");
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

describe("autometa run with Playwright", () => {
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

  it("hands Playwright the anchored path for a file and other arguments as they are", async () => {
    await orchestrate({
      cwd: dir,
      config: { runner: "playwright", roots: { features: ["features"], steps: ["steps"] } } as ExecutorConfig,
      patterns: ["features/case+1.feature", "refund"],
      groups: undefined,
      modules: undefined,
    });

    const args = spawnMock.mock.calls[0]?.[1] as string[];
    expect(args[0]).toBe("test");
    expect(new RegExp(args[1] as string).test(join(dir, "features", "case+1.feature"))).toBe(true);
    expect(new RegExp(args[1] as string).test(join(dir, "features", "case1.feature"))).toBe(false);
    expect(args[2]).toBe("refund");
  });
});
