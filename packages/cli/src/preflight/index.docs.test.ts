/* eslint-disable turbo/no-undeclared-env-vars -- the test clears the variable the guide's example reads */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadExecutorConfig } from "../loaders/config";

import { PreflightError, runPreflight } from "./index";

/**
 * The guide's examples are the real thing: the files in `getting-started/preflight.md` are written to
 * disk as they appear there, and each output block must be what the preflight prints for them.
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = resolve(packageDir, "../../documentation/website/docs");
/** Windows can check files out with `\r\n`; the blocks are compared with `\n`. */
const guide = readFileSync(join(docsDir, "getting-started/preflight.md"), "utf8").replace(/\r\n/g, "\n");

/** The text of the `text` block that follows the command block ending with `marker`. */
const outputAfter = (marker: string, section = ""): string => {
  const start = guide.indexOf(marker, Math.max(0, guide.indexOf(section)));
  if (start === -1) throw new Error(`marker not found: ${marker}`);
  const open = /```text\n/u.exec(guide.slice(start));
  if (!open) throw new Error(`no output block after: ${marker}`);
  const from = start + open.index + open[0].length;
  return guide.slice(from, guide.indexOf("\n```", from) + 1);
};

const scratch = join(packageDir, ".conformance", "preflight-docs");
let root: string;
/** A title that appears twice is a file the guide rewrites: its later block is the fix, applied by the test that needs it. */
const rewrites = new Map<string, string>();

const write = (path: string, content: string): void => {
  const target = join(root, ...path.split("/"));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${content}\n`, "utf8");
};

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  root = mkdtempSync(join(scratch, "guide-"));
  const written = new Set<string>();
  for (const match of guide.matchAll(/```\w+ title="([^"]+)"\n([\s\S]*?)\n```/gu)) {
    const path = match[1] as string;
    if (written.has(path)) {
      rewrites.set(path, match[2] as string);
      continue;
    }
    written.add(path);
    write(path, match[2] as string);
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** What `autometa run` prints before it starts, and what stops it, for the project in `folder`. */
const preflightOf = async (folder: string, strict = false): Promise<{ printed: string; error?: PreflightError }> => {
  const dir = join(root, folder);
  const loaded = await loadExecutorConfig(dir, {});
  const printed: string[] = [];
  try {
    await runPreflight({
      cwd: dir,
      projectRoot: dir,
      config: loaded.config,
      configPath: loaded.filePath,
      cacheDir: join(dir, ".cache"),
      print: (text) => printed.push(text),
      strict,
    });
    return { printed: printed.join("\n") };
  } catch (error) {
    if (error instanceof PreflightError) {
      return { printed: printed.join("\n"), error };
    }
    throw error;
  }
};

describe("the preflight guide's examples are the real thing", () => {
  const saved: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const key of ["LEDGER_URL", "PAYMENTS_URL", "CAFE_TOKEN", "CAFE_URL"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value !== undefined) {
        process.env[key] = value;
      }
    }
  });

  it("prints what the guide shows for undefined and ambiguous steps, and goes on", async () => {
    const { printed, error } = await preflightOf("orders");
    expect(error).toBeUndefined();
    expect(printed).toBe(outputAfter("pnpm exec autometa run\n```"));
  });

  it("stops under --strict with the report the guide shows, and exit code 4", async () => {
    const { error } = await preflightOf("orders", true);
    expect(error?.exitCode).toBe(4);
    expect(`${error?.message}\n`).toBe(outputAfter("pnpm exec autometa run --strict\necho $?   # 4\n```"));
  });

  it("stops with exit code 3 and the report the guide shows for a step file that throws", async () => {
    const { error } = await preflightOf("ledger");
    expect(error?.exitCode).toBe(3);
    expect(`${error?.message}\n`).toBe(outputAfter("pnpm exec autometa run\necho $?   # 3\n```"));
  });

  it("prints what the guide shows for a file that connects and reads env while it loads", async () => {
    const { printed, error } = await preflightOf("payments");
    expect(error).toBeUndefined();
    expect(printed).toBe(outputAfter("pnpm exec autometa run\n```", 'title="payments/autometa.config.ts"'));
  });

  it("prints what the guide shows for a file only the runner can load, and goes on even under --strict", async () => {
    const { printed, error } = await preflightOf("inventory");
    expect(error).toBeUndefined();
    expect(printed).toBe(outputAfter("pnpm exec autometa run\n```", 'title="inventory/vitest.config.ts"'));
    expect((await preflightOf("inventory", true)).error).toBeUndefined();
  });

  it("prints what the guide shows for a node whose env would fail, and stops under --strict with exit code 4", async () => {
    const { printed, error } = await preflightOf("cafe");
    expect(error).toBeUndefined();
    expect(printed).toBe(outputAfter("pnpm exec autometa run\n```", 'title="cafe/autometa.config.ts"'));
    const strict = await preflightOf("cafe", true);
    expect(strict.error?.exitCode).toBe(4);
    expect(strict.error?.message).toContain("Env (1)");
  });

  it("loads the fixed version without a finding", async () => {
    const fixed = rewrites.get("payments/src/suite.ts");
    if (fixed === undefined) throw new Error("the guide no longer rewrites payments/src/suite.ts");
    write("payments/src/suite.ts", fixed);
    const { printed, error } = await preflightOf("payments");
    expect(error).toBeUndefined();
    expect(printed).toBe("");
  });
});
