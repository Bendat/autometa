import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AM4404, AM4405, AM4407, AM4408, AM4409, SpecError, deriveOperationId, loadSpec } from "../index";

import { fixture, fixturesDir } from "./helpers";

describe("deriveOperationId", () => {
  it.each([
    ["post", "/v1/admin/cities/contract-repairs", "postV1AdminCitiesContractRepairs"],
    ["get", "/orders/{orderId}", "getOrdersByOrderId"],
    ["GET", "/customers/{customerId}/orders", "getCustomersByCustomerIdOrders"],
    ["delete", "/orders/{order_id}/lines/{lineNo}", "deleteOrdersByOrderIdLinesByLineNo"],
    ["get", "/", "get"],
    ["get", "/health.check", "getHealthCheck"],
  ])("%s %s is %s", (method, path, expected) => {
    expect(deriveOperationId(method, path)).toBe(expected);
  });
});

describe("OpenAPI 3.1 specs are checked too", () => {
  it("reports an empty responses object and a missing reference, with lines", async () => {
    let error: SpecError | undefined;
    try {
      await loadSpec(fixture("invalid/broken-3.1.yaml"), { cwd: fixturesDir });
    } catch (caught) {
      error = caught as SpecError;
    }
    expect(error?.diagnostics.map((d) => `${d.code}@${d.line}`)).toEqual([`${AM4404}@15`, `${AM4405}@24`]);
    expect(error?.message).toContain("paths[\"/orders\"].get.responses must NOT have fewer than 1 properties");
  });
});

describe("what a 3.1 check does not see", () => {
  it("does not check the content of a 3.1 schema, as the reference says", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openapi-31-"));
    try {
      const path = join(dir, "api.yaml");
      writeFileSync(
        path,
        "openapi: 3.1.0\ninfo: {title: t, version: '1'}\ncomponents:\n  schemas:\n    Odd: {type: strng}\n"
      );
      expect((await loadSpec(path, { cwd: dir })).schemas.map((schema) => schema.name)).toEqual(["Odd"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("model quality checks", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const load = (yaml: string) => {
    const dir = mkdtempSync(join(tmpdir(), "openapi-model-"));
    dirs.push(dir);
    const path = join(dir, "api.yaml");
    writeFileSync(path, yaml);
    return () => loadSpec(path, { cwd: dir });
  };

  const header = "openapi: 3.0.3\ninfo: {title: t, version: '1'}\n";

  it("lets an operation's own parameter replace a path-level one with the same name and location", async () => {
    const spec = await load(
      `${header}paths:
  /orders/{orderId}:
    parameters:
      - {name: orderId, in: path, required: true, schema: {type: string}}
      - {name: x-trace, in: header, schema: {type: string}}
    get:
      operationId: getOrder
      parameters:
        - {name: x-trace, in: header, required: true, schema: {type: integer}}
      responses: {'200': {description: ok}}
`
    )();
    const parameters = spec.operation("getOrder").parameters;
    expect(parameters.map((p) => `${p.in}:${p.name}:${p.required}`)).toEqual(["path:orderId:true", "header:x-trace:true"]);
    expect(parameters[1]?.schema?.schema).toEqual({ type: "integer" });
  });

  it("numbers derived ids that collide, and warns for each", async () => {
    const spec = await load(
      `${header}paths:
  /a-b:
    get: {responses: {'200': {description: ok}}}
  /a/b:
    get: {responses: {'200': {description: ok}}}
`
    )();
    expect(spec.operations.map((o) => o.id)).toEqual(["getAB", "getAB2"]);
    expect(spec.diagnostics.map((d) => d.code)).toEqual([AM4408, AM4408]);
  });

  it("rejects a path parameter that is declared but not in the path", async () => {
    try {
      await load(
        `${header}paths:
  /orders:
    get:
      operationId: listOrders
      parameters:
        - {name: orderId, in: path, required: true, schema: {type: string}}
      responses: {'200': {description: ok}}
`
      )();
      expect.unreachable();
    } catch (error) {
      expect((error as SpecError).diagnostics.map((d) => d.code)).toEqual([AM4409]);
      expect((error as Error).message).toContain('declares the path parameter "orderId", which is not in the path');
    }
  });

  it("rejects duplicate operationIds, pointing at the second", async () => {
    try {
      await load(
        `${header}paths:
  /a:
    get: {operationId: same, responses: {'200': {description: ok}}}
  /b:
    get: {operationId: same, responses: {'200': {description: ok}}}
`
      )();
      expect.unreachable();
    } catch (error) {
      const [problem] = (error as SpecError).diagnostics;
      expect(problem?.code).toBe(AM4407);
      expect(problem?.line).toBe(7);
    }
  });

  it("reads a path item that refers to another path item inside the same file", async () => {
    const spec = await load(
      `${header}paths:
  /a:
    get: {responses: {'200': {description: ok}}}
  /b:
    $ref: '#/paths/~1a'
`
    )();
    expect(spec.operations.map((o) => `${o.id} ${o.path}`)).toEqual(["getA /a", "getB /b"]);
  });
});
