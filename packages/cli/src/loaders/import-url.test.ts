import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { importUrl } from "./import-url";

describe("importUrl", () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes a tilde plainly, as in a Windows short name", () => {
    const url = importUrl(join(tmpdir(), "RUNNER~1", "x.mjs"));
    expect(url).toContain("/RUNNER~1/x.mjs");
    expect(url).not.toMatch(/%7E/i);
  });

  it("still names the same file", () => {
    const path = join(tmpdir(), "RUNNER~1", "x.mjs");
    expect(fileURLToPath(importUrl(path))).toBe(path);
  });

  it("keeps escaping characters that must be escaped", () => {
    expect(importUrl(join(tmpdir(), "a b#c", "x.mjs"))).toContain("/a%20b%23c/x.mjs");
  });

  it("imports a module from a folder with a tilde in its name", async () => {
    const root = mkdtempSync(join(tmpdir(), "autometa-import-url-"));
    made.push(root);
    const folder = join(root, "RUNNER~1");
    mkdirSync(folder);
    const file = join(folder, "answer.mjs");
    writeFileSync(file, "export const answer = 42;\n");
    const module = (await import(importUrl(file))) as { answer: number };
    expect(module.answer).toBe(42);
  });
});
