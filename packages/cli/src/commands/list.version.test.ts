import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runCli } from "../index";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = join(packageDir, ".conformance", "list-version");

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
});
`,
  "features/a.feature": "Feature: A\n  Scenario: S\n    Given a step\n",
  "node_modules/@autometa/autometa/package.json": `{ "name": "@autometa/autometa", "version": "9.8.7" }`,
};

/** `list --json` (and every command's JSON head) names the release the project is on, as `--version` does. */
describe("the version in a command's JSON document", () => {
  beforeAll(() => {
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  });
  afterAll(() => {
    vi.restoreAllMocks();
    process.exitCode = 0;
    rmSync(dir, { recursive: true, force: true });
  });

  const document = async (...argv: string[]): Promise<{ autometaVersion?: string; ok?: boolean }> => {
    const printed: string[] = [];
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.spyOn(console, "log").mockImplementation((line: string) => void printed.push(line));
    await runCli(["node", "autometa", "list", "--json", ...argv]);
    vi.restoreAllMocks();
    return JSON.parse(printed.join("\n")) as { autometaVersion?: string; ok?: boolean };
  };

  it("is the installed @autometa/autometa's, for a listing and for a command that stopped", async () => {
    expect(await document()).toMatchObject({ ok: true, autometaVersion: "9.8.7" });
    expect(await document("-c", "missing.config.ts")).toMatchObject({ ok: false, autometaVersion: "9.8.7" });
  }, 60_000);
});
