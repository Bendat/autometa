import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerVerifyCommand } from "./verify";

/**
 * D-114: two copies of a package at different versions of a state they share are AM1021, and `autometa verify`
 * says so on one line and exits 3. The suite tree keeps its registry at version 2 here, as a release that
 * changed its shape would; this CLI reads version 1.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-shared-state");

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/root.steps.ts"] } },
});
`,
  "steps/root.steps.ts": `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;

Given("a coffee", () => undefined);
`,
  "features/coffee.feature": `Feature: Coffee

  Scenario: A coffee
    Given a coffee
`,
};

type Table = Map<string, { version: number; owner: string; value: unknown }>;
const SEAMS = Symbol.for("@autometa/seams");
const table = (): Table => {
  const holder = globalThis as unknown as Record<symbol, Table | undefined>;
  return (holder[SEAMS] ??= new Map());
};

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
  for (const [path, content] of Object.entries(FILES)) {
    const target = join(base, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("autometa verify, when two copies of a package disagree about a shared state", () => {
  const savedExitCode = process.exitCode;
  let out: string;
  let err: string;

  beforeEach(() => {
    out = "";
    err = "";
    process.exitCode = undefined;
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      out += `${args.map(String).join(" ")}\n`;
    });
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      err += `${args.map(String).join(" ")}\n`;
    });
    for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
      vi.stubEnv(key, "");
    }
    vi.spyOn(process, "cwd").mockReturnValue(base);
    table().set("@autometa/suite-tree/registry", { version: 2, owner: "@autometa/suite-tree", value: { nodes: new Map(), registrations: [] } });
  });

  afterEach(() => {
    table().delete("@autometa/suite-tree/registry");
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = savedExitCode;
  });

  const verify = async (...args: string[]): Promise<void> => {
    const program = new Command().exitOverride();
    registerVerifyCommand(program);
    await program.parseAsync(["node", "autometa", "verify", ...args]);
  };

  it("prints AM1021 on one line, then where to read about it, and exits 3", async () => {
    await verify();
    expect(process.exitCode).toBe(3);
    const lines = `${out}${err}`.split("\n").filter((line) => line.includes("AM1021"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\s*AM1021 error: Two Autometa packages in this process disagree about "@autometa\/suite-tree\/registry"/u);
    expect(lines[0]).toContain("@autometa/suite-tree keeps version 2 of it");
    expect(lines[0]).toContain('run "pnpm why @autometa/suite-tree"');
  });

  it("puts it in the document under --json, with exit code 3", async () => {
    await verify("--json");
    expect(process.exitCode).toBe(3);
    const document = JSON.parse(out) as { exitCode: number; diagnostics: { code: string; severity: string; message: string }[] };
    expect(document.exitCode).toBe(3);
    expect(document.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([["AM1021", "error"]]);
    expect(document.diagnostics[0]?.message.startsWith("Two Autometa packages in this process disagree")).toBe(true);
  });
});
