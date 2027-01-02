import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runCli } from "../index";
import { checkEnv } from "../env/check";

import { verifyProject } from "./verify";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = join(packageDir, ".conformance", "list-version");

const other = join(packageDir, ".conformance", "list-version-other");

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

/** A command's document names the release of the folder it was asked about: `cwd`, not where the caller's process is. */
describe("the version in a document for another folder's project", () => {
  const write = (root: string, version: string): void => {
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(root, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content.replace("9.8.7", version), "utf8");
    }
  };
  beforeAll(() => {
    write(dir, "9.8.7");
    write(other, "2.3.4");
  });
  afterAll(() => {
    vi.restoreAllMocks();
    process.exitCode = 0;
    rmSync(dir, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  });

  it("is the requested cwd's from checkEnv and verifyProject, and for a check that was stopped", async () => {
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const env = { ...process.env };
    delete env.AUTOMETA_ENVIRONMENT;

    expect((await checkEnv({ cwd: other, env })).report.autometaVersion).toBe("2.3.4");
    expect((await checkEnv({ cwd: other, env, paths: ["features/missing.feature"] })).report.autometaVersion).toBe("2.3.4");
    expect((await checkEnv({ cwd: other, env, configPath: "missing.config.ts" })).report.autometaVersion).toBe("2.3.4");
    expect((await verifyProject({ cwd: other, env })).report.autometaVersion).toBe("2.3.4");
    vi.restoreAllMocks();
  }, 60_000);

  it("is the folder the command runs in, also when -c names another project's config", async () => {
    const config = join(other, "autometa.config.ts");
    for (const command of ["list", "steps"]) {
      const printed: string[] = [];
      vi.spyOn(process, "cwd").mockReturnValue(dir);
      vi.spyOn(console, "log").mockImplementation((line: string) => void printed.push(line));
      await runCli(["node", "autometa", command, "--json", "-c", config]);
      vi.restoreAllMocks();
      expect([command, (JSON.parse(printed.join("\n")) as { autometaVersion?: string }).autometaVersion]).toEqual([command, "9.8.7"]);
    }
  }, 60_000);
});
