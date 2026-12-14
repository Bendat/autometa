import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { watchFolder } from "./fs-source";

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

  it("reports a file written in a folder that did not exist when the watch started, from the root", async () => {
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);

    mkdirSync(join(dir, "src", "deep"), { recursive: true });
    writeFileSync(join(dir, "src", "deep", "orders.steps.ts"), "export {};\n", "utf8");

    await waitFor(seen, (files) => files.includes("src/deep/orders.steps.ts"));
  });

  it("reports a file changed again", async () => {
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src", "a.ts"), "export const a = 1;\n", "utf8");
    const seen: string[] = [];
    handle = watchFolder(dir, (file) => seen.push(file.replace(/\\/gu, "/")), () => undefined);

    writeFileSync(join(dir, "src", "a.ts"), "export const a = 2;\n", "utf8");
    await waitFor(seen, (files) => files.includes("src/a.ts"));
  });

  it("throws for a folder that is not there, so the supervisor can fail with AM3510", () => {
    expect(() => watchFolder(join(dir, "gone"), () => undefined, () => undefined)).toThrow(/ENOENT/u);
  });
});
