import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    expect(new RegExp(filter).test("C:\\work\\features\\case+1.feature")).toBe(true);
  });

  it("passes anything that is not an existing file through unchanged", () => {
    expect(playwrightFilter("features", dir)).toBe("features");
    expect(playwrightFilter("features/missing.feature", dir)).toBe("features/missing.feature");
    expect(playwrightFilter("checkout|refund", dir)).toBe("checkout|refund");
  });
});

describe("fileFilter", () => {
  const matches = (filter: string, path: string): boolean => new RegExp(filter, "u").test(path);

  it("matches a Windows file under the working folder, with either separator", () => {
    const filter = fileFilter("C:\\repo\\features\\case+1.feature", "C:\\repo", win32);
    expect(matches(filter, "C:\\repo\\features\\case+1.feature")).toBe(true);
    expect(matches(filter, "C:/repo/features/case+1.feature")).toBe(true);
    expect(matches(filter, "C:\\repo\\features\\casee1.feature")).toBe(false);
  });

  it("matches a file on another Windows drive by the path after its root", () => {
    const filter = fileFilter("D:\\features\\case.feature", "C:\\repo", win32);
    expect(filter).not.toContain("D:");
    expect(matches(filter, "D:\\features\\case.feature")).toBe(true);
    expect(matches(filter, "D:/features/case.feature")).toBe(true);
  });

  it("matches a POSIX file outside the working folder by its tail", () => {
    const filter = fileFilter("/shared/features/a.feature", "/repo/app", posix);
    expect(matches(filter, "/shared/features/a.feature")).toBe(true);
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
