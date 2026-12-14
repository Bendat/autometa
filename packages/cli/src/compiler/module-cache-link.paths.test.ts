import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the file system says on Windows: `readlink` of a junction and the message of a failed `symlink` hold
 * native paths with backslashes. AM1023 shows every path with forward slashes, as other diagnostics do.
 */
const fs = vi.hoisted(() => ({
  symlink: vi.fn<(...args: unknown[]) => Promise<void>>(),
  lstat: vi.fn<(...args: unknown[]) => Promise<{ isSymbolicLink: () => boolean }>>(),
  readlink: vi.fn<(...args: unknown[]) => Promise<string>>(),
}));

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
  symlink: fs.symlink,
  lstat: fs.lstat,
  readlink: fs.readlink,
}));

const { ensureProjectModulesReachable } = await import("./module-cache-link");

const failure = (code: string, message: string): NodeJS.ErrnoException =>
  Object.assign(new Error(message), { code });

describe("AM1023 shows Windows paths with forward slashes", () => {
  let root: string;
  let project: string;
  let cache: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "autometa-link-paths-"));
    project = join(root, "project");
    cache = join(root, "cache");
    mkdirSync(join(project, "node_modules"), { recursive: true });
    mkdirSync(cache, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.resetAllMocks();
  });

  it("in the place an existing junction points to", async () => {
    fs.symlink.mockRejectedValue(failure("EEXIST", "EEXIST: file already exists"));
    fs.lstat.mockResolvedValue({ isSymbolicLink: () => true });
    fs.readlink.mockResolvedValue("C:\\work\\other-project\\node_modules\\");

    const error = await ensureProjectModulesReachable(cache, project).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: "AM1023" });
    expect((error as Error).message).toContain("a link to C:/work/other-project/node_modules/");
    expect((error as Error).message).not.toContain("\\");
  });

  it("in the message of a link that could not be made", async () => {
    fs.symlink.mockRejectedValue(
      failure("EPERM", "EPERM: operation not permitted, symlink 'C:\\repo\\node_modules' -> 'D:\\cache\\node_modules'")
    );
    fs.lstat.mockRejectedValue(failure("ENOENT", "ENOENT: no such file or directory"));

    const error = await ensureProjectModulesReachable(cache, project).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: "AM1023" });
    expect((error as Error).message).toContain("symlink 'C:/repo/node_modules' -> 'D:/cache/node_modules'");
    expect((error as Error).message).not.toContain("\\");
  });
});
