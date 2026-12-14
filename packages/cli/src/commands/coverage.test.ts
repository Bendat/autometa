import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCliProgram } from "../index";

import { coverageOpenapi } from "./coverage";

const CAFE = `openapi: 3.0.3
info:
  title: Cafe
  version: 1.0.0
paths:
  /menu:
    get:
      operationId: listMenu
      responses:
        '200':
          description: The menu.
  /menu/{item}:
    parameters:
      - { name: item, in: path, required: true, schema: { type: string } }
    get:
      operationId: getItem
      responses:
        '200':
          description: One item.
        '404':
          description: No such item.
`;

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } },
  },
});
`;

const BASE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".tmp-test-projects-coverage");

/** A project inside this package, so its config can import `@autometa/config` the way a real one does. */
const makeProject = (files: Record<string, string>): string => {
  mkdirSync(BASE, { recursive: true });
  const dir = mkdtempSync(join(BASE, "coverage-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};

/** A run stream with one scenario whose step made the calls given (the hash is filled in by the test). */
const stream = (hash: string, calls: { operationId?: string; status: number; match?: string }[]): string => {
  const lines: unknown[] = [
    { pickle: { id: "p1", name: "Order a flat white", uri: "features/menu.feature", steps: [] } },
    { testCase: { id: "tc1", pickleId: "p1", testSteps: [] } },
    { testCaseStarted: { id: "tcs1", testCaseId: "tc1", attempt: 0 } },
    ...calls.map((call) => ({
      attachment: {
        mediaType: "application/vnd.autometa.http-exchange+json",
        contentEncoding: "IDENTITY",
        testCaseStartedId: "tcs1",
        body: JSON.stringify({
          version: 1,
          method: "GET",
          spec: "cafe",
          specHash: hash,
          match: call.match ?? "matched",
          ...(call.operationId ? { operationId: call.operationId } : {}),
          status: call.status,
          durationMs: 1,
          attempts: 1,
          params: { query: [], header: [] },
        }),
      },
    })),
  ];
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
};

describe("autometa coverage openapi", () => {
  let dir: string;
  let hash: string;

  beforeEach(async () => {
    dir = makeProject({ "autometa.config.ts": CONFIG, "specs/cafe.yaml": CAFE });
    const { loadSpec } = await import("@autometa/openapi");
    hash = (await loadSpec("specs/cafe.yaml", { cwd: dir, name: "cafe" })).hash;
    writeFileSync(
      join(dir, "run.ndjson"),
      stream(hash, [{ operationId: "listMenu", status: 200 }, { operationId: "getItem", status: 404 }, { match: "undocumented", status: 200 }])
    );
  });

  afterEach(() => {
    rmSync(BASE, { recursive: true, force: true });
  });

  it("measures the configured spec against the stream and writes the report files", async () => {
    const outcome = await coverageOpenapi({ cwd: dir, messages: ["run.ndjson"] });

    expect(outcome).toEqual({
      exitCode: 0,
      stdout: [
        "cafe: operations 2/2 (100%), statuses 2/3 (66.7%), 1 finding",
        "  reports/cafe.coverage.json",
        "  reports/cafe.coverage.md",
      ],
      stderr: [],
    });
    const report = JSON.parse(readFileSync(join(dir, "reports", "cafe.coverage.json"), "utf8"));
    expect(report.spec.hash).toBe(hash);
    expect(report.findings).toEqual([expect.objectContaining({ kind: "undocumented" })]);
  });

  it("counts the calls of a spec a project built with createSpec, with no hash of its own", async () => {
    // A JSON document is a YAML document too, so the same text is the file the config names and what the project holds.
    const document = {
      openapi: "3.1.0",
      info: { title: "Cafe", version: "1.0.0" },
      paths: { "/menu": { get: { operationId: "listMenu", responses: { "200": { description: "The menu." } } } } },
    };
    const built = makeProject({ "autometa.config.ts": CONFIG, "specs/cafe.yaml": JSON.stringify(document) });
    const { createSpec } = await import("@autometa/openapi");
    const spec = createSpec({ name: "cafe", source: "specs/cafe.yaml", declaredVersion: "3.1.0", document });
    writeFileSync(join(built, "run.ndjson"), stream(spec.hash, [{ operationId: "listMenu", status: 200 }]));

    const outcome = await coverageOpenapi({ cwd: built, messages: ["run.ndjson"] });

    expect(outcome.stdout[0]).toBe("cafe: operations 1/1 (100%), statuses 1/1 (100%), 0 findings");
  });

  it("exits 8 when a threshold is missed, and 2 for a stream that is not there", async () => {
    const gated = await coverageOpenapi({ cwd: dir, messages: ["run.ndjson"], thresholds: ["statuses=90"], failOn: ["undocumented-operation"] });
    expect(gated.exitCode).toBe(8);
    expect(gated.stdout.at(-1)).toBe("  gate failed: statuses 66.7% < 90%; 1 undocumented exchange (undocumented-operation)");

    await expect(coverageOpenapi({ cwd: dir, messages: ["missing.ndjson"] })).rejects.toMatchObject({ exitCode: 2, code: "AM4418" });
  });

  describe("as a command", () => {
    let out: string[];
    let err: string[];
    let previousExitCode: typeof process.exitCode;

    beforeEach(() => {
      out = [];
      err = [];
      previousExitCode = process.exitCode;
      vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void out.push(args.join(" ")));
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void err.push(args.join(" ")));
      vi.spyOn(process, "cwd").mockReturnValue(dir);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      process.exitCode = previousExitCode;
    });

    const run = async (...args: string[]) => {
      const program = await createCliProgram();
      await program.parseAsync(["node", "autometa", "coverage", "openapi", ...args]);
    };

    it("prints a line per spec and leaves the exit code at 0", async () => {
      process.exitCode = undefined;
      await run("--messages", "run.ndjson", "--spec", "cafe", "--out", "out");
      expect(out[0]).toBe("cafe: operations 2/2 (100%), statuses 2/3 (66.7%), 1 finding");
      expect(out[1]).toBe("  out/cafe.coverage.json");
      expect(process.exitCode).toBe(0);
    });

    it("sets exit code 8 for a failed gate", async () => {
      await run("--messages", "run.ndjson", "--threshold", "operations=100", "statuses=100");
      expect(process.exitCode).toBe(8);
      expect(err).toEqual([]);
    });

    it("sets exit code 2 and prints the code for an option it cannot use", async () => {
      await run("--messages", "run.ndjson", "--threshold", "operations=lots");
      expect(process.exitCode).toBe(2);
      expect(err[0]).toMatch(/^AM4419 "operations=lots" is not a threshold/);
    });
  });
});
