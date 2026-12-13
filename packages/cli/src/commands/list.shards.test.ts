import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { listProject, registerListCommand } from "./list";

/** `autometa list --by feature` and `--shards` against a small project on disk. */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "list-shards");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: [] },
    modules: {
      stepScoping: "scoped",
      groups: {
        orders: { root: "groups/orders", modules: ["cancellations"] },
        billing: { root: "groups/billing", modules: ["invoices"] },
      },
    },
  },
});
`;

const feature = (name: string, scenarios: number, tag = ""): string =>
  `${tag}Feature: ${name}\n\n${Array.from({ length: scenarios }, (_, index) => `  Scenario: ${name} ${index + 1}\n    Given a step\n`).join("\n")}`;

const files: Record<string, string> = {
  "autometa.config.ts": CONFIG,
  "features/health.feature": feature("Health", 1),
  "groups/orders/place.feature": feature("Place", 4, "@smoke\n"),
  "groups/orders/cancellations/refund.feature": feature("Refund", 3),
  "groups/billing/invoices/invoice.feature": feature("Invoice", 2),
};

let base: string;
let root: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
  root = join(base, "project");
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete env[key];
  }
  return env;
};

describe("listProject: features and shards", () => {
  it("lists the feature files with their scenario counts", async () => {
    const { listing } = await listProject({ cwd: root, env: cleanEnv(), includeFeatures: true });

    expect(listing.groups).toBeUndefined();
    expect(listing.features?.map((entry) => [entry.path, entry.node, entry.scenarios])).toEqual([
      ["features/health.feature", "root", 1],
      ["groups/billing/invoices/invoice.feature", "billing/invoices", 2],
      ["groups/orders/cancellations/refund.feature", "orders/cancellations", 3],
      ["groups/orders/place.feature", "orders", 4],
    ]);
  });

  it("narrows with the tags, so a shard never holds a feature with nothing to run", async () => {
    const { listing } = await listProject({ cwd: root, env: cleanEnv(), tags: "@smoke", shards: 3 });

    expect(listing.shards).toHaveLength(1);
    expect(listing.shards?.[0]).toMatchObject({
      features: ["groups/orders/place.feature"],
      args: ["-t", "@smoke", "groups/orders/place.feature"],
    });
  });

  it("balances by scenarios and keeps every feature once", async () => {
    const { listing } = await listProject({ cwd: root, env: cleanEnv(), shards: 2 });

    expect(listing.shards?.map((shard) => [shard.shard, shard.of, shard.scenarios, shard.features])).toEqual([
      [1, 2, 5, ["features/health.feature", "groups/orders/place.feature"]],
      [2, 2, 5, ["groups/billing/invoices/invoice.feature", "groups/orders/cancellations/refund.feature"]],
    ]);
  });

  it("writes feature paths relative to the working folder, as run reads them", async () => {
    const { listing } = await listProject({ cwd: join(root, "groups"), env: cleanEnv(), includeFeatures: true });

    expect(listing.features?.map((entry) => entry.path)).toContain("orders/place.feature");
    expect(listing.features?.map((entry) => entry.path)).toContain("../features/health.feature");
  });
});

describe("autometa list --by feature / --shards", () => {
  let out: string[];
  let err: string[];
  let previousExitCode: typeof process.exitCode;

  beforeEach(() => {
    out = [];
    err = [];
    previousExitCode = process.exitCode;
    process.exitCode = undefined;
    vi.spyOn(process, "cwd").mockReturnValue(root);
    vi.spyOn(console, "log").mockImplementation((...args) => void out.push(args.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...args) => void err.push(args.join(" ")));
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out.push(String(chunk));
      return true;
    });
  });

  afterEach(() => {
    process.exitCode = previousExitCode;
    vi.restoreAllMocks();
  });

  const run = async (...args: string[]): Promise<void> => {
    const program = new Command();
    registerListCommand(program);
    await program.parseAsync(["node", "autometa", "list", ...args]);
  };

  it("prints one matrix job per feature with --by feature", async () => {
    await run("--format", "github-matrix", "--by", "feature");
    const matrix = JSON.parse(out.join("")) as { include: { name: string; feature: string; args: string }[] };

    expect(matrix.include.map((job) => job.feature)).toEqual([
      "features/health.feature",
      "groups/billing/invoices/invoice.feature",
      "groups/orders/cancellations/refund.feature",
      "groups/orders/place.feature",
    ]);
    expect(matrix.include[1]).toMatchObject({ group: "billing", scenarios: 2, args: "groups/billing/invoices/invoice.feature" });
  });

  it("prints one matrix job per shard with --shards, and --by feature is implied", async () => {
    await run("--format", "github-matrix", "--shards", "2", "-t", "not @wip");
    const matrix = JSON.parse(out.join("")) as { include: { name: string; shard: number; args: string }[] };

    expect(matrix.include.map((job) => job.name)).toEqual(["shard 1/2", "shard 2/2"]);
    expect(matrix.include[0]?.args).toBe(
      "-t 'not @wip' features/health.feature groups/orders/place.feature"
    );
  });

  it("adds features and shards to the JSON listing", async () => {
    await run("--json", "--shards", "2");
    const listing = JSON.parse(out.join("")) as { features: unknown[]; shards: unknown[]; groups?: unknown };

    expect(listing.groups).toBeUndefined();
    expect(listing.features).toHaveLength(4);
    expect(listing.shards).toHaveLength(2);
  });

  it("lists features alongside groups with --features --groups", async () => {
    await run("--json", "--features", "--groups");
    const listing = JSON.parse(out.join("")) as { features: unknown[]; groups: unknown[] };

    expect(listing.features).toHaveLength(4);
    expect(listing.groups).toHaveLength(2);
  });

  it.each(["0", "-1", "two", "1.5", ""])("rejects --shards %j with exit code 2", async (value) => {
    await run("--format", "github-matrix", `--shards=${value}`);

    expect(process.exitCode).toBe(2);
    expect(err.join("\n")).toContain("Invalid --shards");
    expect(out).toEqual([]);
  });

  it("exits 2 with AM1005 and no stack for an environment the config does not define", async () => {
    await run("-e", "staging");

    expect(process.exitCode).toBe(2);
    expect(err).toEqual([
      'AM1005 error: Unknown environment "staging". Defined environments: default.',
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am1005",
    ]);
    expect(out).toEqual([]);
  });

  it("prints the same error as a document under --json, and nothing on stderr", async () => {
    await run("--json", "-e", "staging");

    expect(process.exitCode).toBe(2);
    expect(err).toEqual([]);
    const document = JSON.parse(out.join("")) as { schema: string; ok: boolean; exitCode: number; diagnostics: { code: string }[] };
    expect(document).toMatchObject({ schema: "autometa.list/v1", ok: false, exitCode: 2 });
    expect(document.diagnostics.map((entry) => entry.code)).toEqual(["AM1005"]);
  });

  it("rejects --shards with --by group, and --by group or module outside a matrix", async () => {
    await run("--format", "github-matrix", "--shards", "2", "--by", "group");
    expect(process.exitCode).toBe(2);
    expect(err.join("\n")).toContain("--shards splits feature files");

    err.length = 0;
    process.exitCode = undefined;
    await run("--by", "module");
    expect(process.exitCode).toBe(2);
    expect(err.join("\n")).toContain("only apply to --format github-matrix");

    // Under --json the same error is a document on stdout.
    out.length = 0;
    err.length = 0;
    process.exitCode = undefined;
    await run("--json", "--by", "module");
    expect(process.exitCode).toBe(2);
    expect(err).toEqual([]);
    expect(out.join("")).toContain("only apply to --format github-matrix");
  });
});
