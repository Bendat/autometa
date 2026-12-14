/**
 * Playbook: OpenAPI coverage from a real run.
 *
 * `configs/api-coverage` is a project whose steps call a small cafe service on a local port, through a client that
 * takes the spec by its name in the config (`spec: "cafe"`, which is `specs/cafe.yaml`). The run is written with
 * `--format messages`, and `autometa coverage openapi` measures the spec against that stream. The numbers are asserted:
 *
 *   operations   listOrders, createOrder, getOrder were called; cancelOrder never was   3 of 4
 *   statuses     200, 201, 400, 200, 404 seen; cancelOrder's 204 and 404 not             5 of 7
 *   findings     one undocumented call (GET /v1/admin/audit), one undeclared status (503)
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { autometa } from "./support/autometa-cli";

const CONFIG = "configs/api-coverage/autometa.config.ts";
const scratch = mkdtempSync(join(tmpdir(), "autometa-api-coverage-"));
const stream = join(scratch, "run.ndjson");

interface Report {
  version: number;
  spec: { name: string; hash: string };
  inputs: { sources?: number; exchanges: number; scenarios: number };
  measures: Record<"operations" | "statuses", { covered: number; total: number; percent: number }>;
  operations: {
    id: string;
    state: string;
    exchanges: number;
    scenarios: number;
    statuses: { status: string; covered: boolean }[];
    undeclaredStatuses: { status: number }[];
  }[];
  findings: { kind: string; method?: string; operationId?: string; status?: number; steps?: string[]; scenarios: { name: string }[] }[];
  skipped: { otherSpecs: unknown[]; withoutSpec: number };
  gate?: { passed: boolean; failures: string[] };
}

const readReport = (dir: string): Report => JSON.parse(readFileSync(join(dir, "cafe.coverage.json"), "utf8")) as Report;

beforeAll(async () => {
  const run = await autometa(["run", "--standalone", "-c", CONFIG, "--format", `messages:${stream}`]);
  expect(run.exitCode, run.output).toBe(0);
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe("autometa coverage openapi, against a real run", () => {
  it("measures operations and statuses and writes coverage.json and Markdown", async () => {
    const out = join(scratch, "single");
    const coverage = await autometa(["coverage", "openapi", "-c", CONFIG, "--messages", stream, "--out", out]);

    expect(coverage.exitCode, coverage.output).toBe(0);
    expect(coverage.output).toContain("cafe: operations 3/4 (75%), statuses 5/7 (71.4%), 2 findings");

    const report = readReport(out);
    expect(report.version).toBe(1);
    expect(report.spec.name).toBe("cafe");
    expect(report.inputs).toEqual({ sources: 1, exchanges: 8, scenarios: 7 });
    expect(report.measures.operations).toEqual({ covered: 3, total: 4, percent: 75 });
    expect(report.measures.statuses).toEqual({ covered: 5, total: 7, percent: 71.4 });
    expect(report.skipped).toEqual({ otherSpecs: [], withoutSpec: 0 });

    const byId = Object.fromEntries(report.operations.map((operation) => [operation.id, operation]));
    expect(byId.listOrders).toMatchObject({ state: "full", exchanges: 1, scenarios: 1 });
    // The setup call in a Given counts: createOrder has four exchanges in four scenarios.
    expect(byId.createOrder).toMatchObject({ state: "full", exchanges: 4, scenarios: 4, undeclaredStatuses: [{ status: 503, exchanges: 1 }] });
    expect(byId.getOrder).toMatchObject({ state: "full", exchanges: 2, scenarios: 2 });
    expect(byId.cancelOrder).toMatchObject({ state: "not-hit", exchanges: 0, scenarios: 0 });
    expect(byId.cancelOrder?.statuses.map((entry) => [entry.status, entry.covered])).toEqual([["204", false], ["404", false]]);

    expect(report.findings).toEqual([
      expect.objectContaining({
        kind: "undocumented",
        method: "GET",
        exchanges: 1,
        steps: ["I read the audit trail"],
        scenarios: [{ name: "Review the audit trail", uri: expect.stringContaining("orders.feature") }],
      }),
      expect.objectContaining({ kind: "undeclared-status", operationId: "createOrder", status: 503, exchanges: 1 }),
    ]);
    // A coverage report holds no path, no value, and no host.
    const text = readFileSync(join(out, "cafe.coverage.json"), "utf8");
    expect(text).not.toContain("admin");
    expect(text).not.toContain("127.0.0.1");
    expect(text).not.toContain("flat white");

    const markdown = readFileSync(join(out, "cafe.coverage.md"), "utf8");
    expect(markdown).toContain("| Operations | 3 | 4 | 75% |");
    expect(markdown).toContain("| Statuses | 5 | 7 | 71.4% |");
    expect(markdown).toContain("| `createOrder` | `POST /orders` | `201+` `400+` `503!` | 4 |");
    expect(markdown).toContain("| `cancelOrder` | `DELETE /orders/{orderId}` | not hit | 0 |");
    expect(markdown).toContain('- **undocumented** `GET` (no path is recorded), 1 exchange, from "Review the audit trail"');
    expect(markdown).toContain("- **undeclared status** `createOrder` returned 503");
  });

  it("merges streams: the same run twice counts every condition once and the exchanges twice", async () => {
    const out = join(scratch, "merged");
    const coverage = await autometa(["coverage", "openapi", "-c", CONFIG, "--messages", stream, stream, "--out", out]);

    expect(coverage.exitCode, coverage.output).toBe(0);
    const report = readReport(out);
    expect(report.inputs).toEqual({ sources: 2, exchanges: 16, scenarios: 7 });
    expect(report.measures.operations).toEqual({ covered: 3, total: 4, percent: 75 });
    expect(report.measures.statuses).toEqual({ covered: 5, total: 7, percent: 71.4 });
    expect(readFileSync(join(out, "cafe.coverage.md"), "utf8")).toContain("2 runs merged");
  });

  it("exits 8 when a threshold or failOn is not met, and still writes the report", async () => {
    const out = join(scratch, "gated");
    const coverage = await autometa([
      "coverage",
      "openapi",
      "-c",
      CONFIG,
      "--messages",
      stream,
      "--out",
      out,
      "--threshold",
      "operations=80",
      "statuses=70",
      "--fail-on",
      "undocumented-operation",
    ]);

    expect(coverage.exitCode, coverage.output).toBe(8);
    expect(coverage.output).toContain("gate failed: operations 75% < 80%; 1 undocumented exchange (undocumented-operation)");
    const report = readReport(out);
    expect(report.gate).toEqual({
      thresholds: { operations: 80, statuses: 70 },
      failOn: ["undocumented-operation"],
      passed: false,
      failures: ["operations 75% < 80%", "1 undocumented exchange (undocumented-operation)"],
    });
    expect(readFileSync(join(out, "cafe.coverage.md"), "utf8")).toContain("**Gate failed:**");
  });

  it("passes the gate when the numbers are met", async () => {
    const coverage = await autometa(["coverage", "openapi", "-c", CONFIG, "--messages", stream, "--out", join(scratch, "passing"), "--threshold", "operations=75", "statuses=71"]);

    expect(coverage.exitCode, coverage.output).toBe(0);
  });

  it("stops with exit 2 and AM4418 for a stream that is not there", async () => {
    const coverage = await autometa(["coverage", "openapi", "-c", CONFIG, "--messages", join(scratch, "missing.ndjson"), "--out", join(scratch, "none")]);

    expect(coverage.exitCode).toBe(2);
    expect(coverage.output).toContain("AM4418");
  });
});
