import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { computeCoverage, createSpec, loadSpec, SpecError, type CoverageObservation } from "../index";
import { generateOpenapi } from "../generate";

import { fixture, fixturesDir, useTempFiles } from "./helpers";

const tempFiles = useTempFiles();

/** OpenAPI 3.2 path items may have a `query` operation: the safe, idempotent method that carries a body (D-156). */
describe("OpenAPI 3.2 query operations", () => {
  it("reads a 3.2 document and its query operations, with the version it declared", async () => {
    const spec = await loadSpec(fixture("cafe-3.2.yaml"));

    expect(spec.declaredVersion).toBe("3.2.0");
    expect(spec.operations.map((operation) => [operation.id, operation.method, operation.path])).toEqual([
      ["listOrders", "GET", "/orders"],
      ["searchOrders", "QUERY", "/orders/search"],
      ["queryMenuSearch", "QUERY", "/menu/search"],
    ]);
    const search = spec.operation("searchOrders");
    expect(search.responses.map((response) => response.status)).toEqual(["200", "400"]);
    expect(search.requestBody?.content[0]?.schema?.pointer).toBe("#/components/schemas/OrderFilter");
  });

  it("warns that an operation without an operationId got a derived one, naming QUERY", async () => {
    const spec = await loadSpec(fixture("cafe-3.2.yaml"));
    expect(spec.diagnostics.map((entry) => entry.message)).toEqual([
      'QUERY /menu/search has no operationId; using "queryMenuSearch". Add an operationId to keep the name stable.',
    ]);
  });

  it("routes a QUERY call to its operation, and not a GET to the same path", async () => {
    const spec = await loadSpec(fixture("cafe-3.2.yaml"));

    expect(spec.match("QUERY", "/orders/search")).toMatchObject({ operationId: "searchOrders", template: "/orders/search" });
    expect(spec.match("query", "/menu/search")).toMatchObject({ operationId: "queryMenuSearch" });
    expect(spec.match("GET", "/orders/search")).toBeUndefined();
    expect(spec.match("QUERY", "/orders")).toBeUndefined();
  });

  it("rebuilds the same spec from its document, as the generated spec.ts does", async () => {
    const loaded = await loadSpec(fixture("cafe-3.2.yaml"));
    const rebuilt = createSpec({ name: "cafe", source: "cafe-3.2.yaml", document: loaded.document, declaredVersion: "3.2.0" });

    expect(rebuilt.operations.map((operation) => `${operation.method} ${operation.path}`)).toEqual(
      loaded.operations.map((operation) => `${operation.method} ${operation.path}`)
    );
    expect(rebuilt.match("QUERY", "/orders/search")?.operationId).toBe("searchOrders");
  });

  it("generates types and a spec that name the QUERY operations", async () => {
    const spec = await loadSpec(fixture("cafe-3.2.yaml"), { name: "cafe", cwd: fixturesDir });
    const files = await generateOpenapi(spec, { root: fixturesDir });
    const text = (path: string) => files.find((file) => file.path === path)?.content ?? "";

    expect(text("spec.ts")).toContain('searchOrders: { method: "QUERY", path: "/orders/search"');
    expect(text("types.ts")).toContain("export type SearchOrdersRequest");
    expect(text("types.ts")).toContain("export type SearchOrdersResponse");
  });

  it("counts a query operation, and its statuses, in the coverage report", async () => {
    const spec = await loadSpec(fixture("cafe-3.2.yaml"));
    const hit = (status: number): CoverageObservation => ({
      exchange: { method: "QUERY", spec: spec.name, specHash: spec.hash, operationId: "searchOrders", match: "matched", status },
      scenario: { name: "Search the open orders", uri: "features/orders.feature" },
    });

    const none = computeCoverage(spec, []);
    expect(none.measures.operations).toEqual({ covered: 0, total: 3, percent: 0 });

    const report = computeCoverage(spec, [hit(200)]);
    expect(report.measures.operations).toEqual({ covered: 1, total: 3, percent: 33.3 });
    const search = report.operations.find((entry) => entry.id === "searchOrders");
    expect(search).toMatchObject({ method: "QUERY", path: "/orders/search", state: "partial" });
    expect(search?.statuses.map((status) => [status.status, status.covered])).toEqual([["200", true], ["400", false]]);
  });

  it("leaves older specs as they were: a query operation in 3.0 or 3.1 is still not valid", async () => {
    for (const version of ["3.0.3", "3.1.0"]) {
      const cwd = tempFiles({
        "old.yaml": `openapi: ${version}\ninfo: { title: t, version: '1' }\npaths:\n  /search:\n    query:\n      operationId: search\n      responses:\n        '200': { description: ok }\n`,
      });
      const error = await loadSpec("old.yaml", { cwd }).catch((caught: unknown) => caught as SpecError);
      expect(error).toBeInstanceOf(SpecError);
      expect((error as SpecError).message).toContain('paths["/search"]');
    }
  });

  it("checks a 3.2 document against the 3.2 schema", async () => {
    const cwd = tempFiles({
      "bad.yaml": "openapi: 3.2.0\ninfo: { title: t, version: '1' }\npaths:\n  /search:\n    query:\n      operationId: search\n      parameters: [{ name: q, in: nowhere }]\n      responses:\n        '200': { description: ok }\n",
    });
    const error = await loadSpec("bad.yaml", { cwd }).catch((caught: unknown) => caught as SpecError);
    expect(error).toBeInstanceOf(SpecError);
    expect((error as SpecError).message).toContain('paths["/search"].query.parameters[0].in must be one of:');
  });

  it("still stops at a version it does not read", async () => {
    const cwd = tempFiles({ "future.yaml": "openapi: 3.3.0\ninfo: { title: t, version: '1' }\npaths: {}\n" });
    const error = await loadSpec("future.yaml", { cwd }).catch((caught: unknown) => caught as SpecError);
    expect((error as SpecError).message).toContain('OpenAPI version "3.3.0" is not supported');
    expect((error as SpecError).message).toContain("3.2.x");
  });

  it("keeps the fixture readable as the source of the examples in the docs", () => {
    expect(readFileSync(join(fixturesDir, "cafe-3.2.yaml"), "utf8")).toContain("query:");
  });
});
