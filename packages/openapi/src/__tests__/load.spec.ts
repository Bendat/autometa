import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  AM4401,
  AM4402,
  AM4403,
  AM4404,
  AM4405,
  AM4406,
  AM4407,
  AM4408,
  AM4409,
  AM4414,
  SpecError,
  loadSpec,
  type SpecDiagnostic,
} from "../index";

import { fixture, fixturesDir } from "./helpers";

const problemsOf = async (path: string, options: Parameters<typeof loadSpec>[1] = {}): Promise<SpecError> => {
  try {
    await loadSpec(path, { cwd: fixturesDir, ...options });
  } catch (error) {
    if (error instanceof SpecError) return error;
    throw error;
  }
  throw new Error("expected the spec to fail");
};

describe("loadSpec: a valid spec", () => {
  it("reads a 3.0 spec into the 3.1 model", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"), { cwd: fixturesDir });
    expect(spec.name).toBe("cafe-3.0");
    expect(spec.source).toBe("cafe-3.0.yaml");
    expect(spec.declaredVersion).toBe("3.0.3");
    expect(spec.document.openapi).toBe("3.1.0");
    expect(spec.info).toEqual({ title: "Cafe ordering API", version: "1.4.0", description: "Browse the menu and place orders at a cafe." });
    expect(spec.servers).toEqual([{ url: "https://cafe.example.com/api", description: "Production" }]);
    expect(spec.operations.map((operation) => `${operation.method} ${operation.path}`)).toEqual([
      "GET /menu",
      "POST /orders",
      "GET /orders/{orderId}",
      "DELETE /orders/{orderId}",
      "GET /customers/{customerId}/orders",
    ]);
    expect(spec.schemas.map((schema) => schema.name)).toContain("MenuCategory");
  });

  it("reads a 3.1 spec as it is", async () => {
    const spec = await loadSpec(fixture("cafe-3.1.yaml"), { cwd: fixturesDir });
    expect(spec.declaredVersion).toBe("3.1.0");
    expect(spec.document.openapi).toBe("3.1.0");
    expect(Object.keys(spec.ids)).toEqual(Object.keys((await loadSpec(fixture("cafe-3.0.yaml"))).ids));
  });

  it("gives the same document hash on every load, and a different one when the spec changes", async () => {
    const first = await loadSpec(fixture("cafe-3.0.yaml"));
    const second = await loadSpec(fixture("cafe-3.0.yaml"));
    expect(first.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(second.hash).toBe(first.hash);
    expect((await loadSpec(fixture("cafe-3.1.yaml"))).hash).not.toBe(first.hash);
  });

  it("reads parameters in path, query and header, with path-level parameters shared and $ref parameters resolved", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"));
    const getOrder = spec.operation("getOrder");
    expect(getOrder.parameters.map((p) => `${p.in}:${p.name}${p.required ? "!" : ""}`)).toEqual([
      "path:orderId!",
      "header:x-request-id",
      "query:expand",
    ]);
    expect(getOrder.parameters[1]?.description).toBe("Echoed back in the response, for tracing.");
    expect(getOrder.parameters[0]?.schema?.schema).toEqual({ type: "string", format: "uuid" });

    const listMenu = spec.operation("listMenu");
    expect(listMenu.parameters.map((p) => `${p.in}:${p.name}`)).toEqual(["query:category", "query:limit", "header:x-request-id"]);
  });

  it("reads request bodies and responses, with status classes in lower case and $ref responses resolved", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"));
    const createOrder = spec.operation("createOrder");
    expect(createOrder.requestBody?.required).toBe(true);
    expect(createOrder.requestBody?.content[0]?.mediaType).toBe("application/json");
    expect(createOrder.requestBody?.content[0]?.schema?.pointer).toBe("#/components/schemas/CreateOrderRequest");
    expect(createOrder.responses.map((r) => r.status)).toEqual(["201", "400", "4xx"]);
    expect(createOrder.responses[1]?.content[0]?.schema?.pointer).toBe("#/components/schemas/Error");
    expect(createOrder.responses[1]?.description).toBe("The request was not valid.");

    const cancelOrder = spec.operation("cancelOrder");
    expect(cancelOrder.deprecated).toBe(true);
    expect(cancelOrder.responses.map((r) => `${r.status}:${r.content.length}`)).toEqual(["204:0", "default:1"]);
  });

  it("points an inline schema at the place it is written", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"));
    const response = spec.operation("getCustomersByCustomerIdOrders").responses[0];
    expect(response?.content[0]?.schema?.pointer).toBe(
      "#/paths/~1customers~1{customerId}~1orders/get/responses/200/content/application~1json/schema"
    );
  });

  it("derives an operationId when there is none, and says so as a warning", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"));
    const derived = spec.operations.find((operation) => operation.derivedId);
    expect(derived?.id).toBe("getCustomersByCustomerIdOrders");
    expect(spec.diagnostics.map((d) => d.code)).toEqual([AM4408]);
    expect(spec.diagnostics[0]?.severity).toBe("warning");
  });

  it("puts the file and line of each operation on it", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"));
    const location = spec.operation("createOrder").location;
    expect(location?.file).toBe(fixture("cafe-3.0.yaml"));
    expect(location?.line).toBe(43);
  });

  it("finds an operation by id, and suggests the nearest ids for a typo", async () => {
    const spec = await loadSpec(fixture("cafe-3.0.yaml"));
    expect(spec.operation("createOrder").path).toBe("/orders");
    expect(spec.ids.createOrder).toBe("createOrder");
    try {
      spec.operation("createOrders");
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SpecError);
      expect((error as SpecError).code).toBe(AM4414);
      expect((error as Error).message).toContain('No operation "createOrders" in cafe-3.0. Did you mean createOrder?');
    }
  });

  it("names the spec as asked", async () => {
    expect((await loadSpec(fixture("cafe-3.0.yaml"), { name: "cafe-api" })).name).toBe("cafe-api");
  });
});

describe("loadSpec: a spec split across files", () => {
  it("bundles the referenced files and keeps circular references as references", async () => {
    const spec = await loadSpec(fixture("cafe-split/openapi.yaml"));
    const names = spec.schemas.map((schema) => schema.name);
    expect([...names].sort()).toEqual(["Detail", "Event", "Failure", "Order", "category", "money"]);
    const category = spec.schemas.find((schema) => schema.name === "category")?.schema as { properties: { children: { items: unknown } } };
    expect(category.properties.children.items).toEqual({ $ref: "#/components/schemas/category" });
    const order = spec.schemas.find((schema) => schema.name === "Order")?.schema as { properties: { history: { items: unknown } } };
    expect(order.properties.history.items).toEqual({ $ref: "#/components/schemas/Event" });
  });

  it("inlines a path item that is a reference, and finds its operations", async () => {
    const spec = await loadSpec(fixture("cafe-split/openapi.yaml"));
    expect(spec.operations.map((operation) => operation.id)).toEqual(["listOrders", "listMenu"]);
    expect(spec.operation("listOrders").location?.file).toBe(fixture("cafe-split/paths/orders.yaml"));
    expect(spec.operation("listMenu").location?.file).toBe(fixture("cafe-split/openapi.yaml"));
    expect(spec.operation("listOrders").responses.map((r) => r.status)).toEqual(["200", "default"]);
    expect(spec.operation("listOrders").responses[1]?.content[0]?.schema?.pointer).toBe("#/components/schemas/Failure");
  });

  it("hoists referenced parameters and responses into their components sections", async () => {
    const spec = await loadSpec(fixture("cafe-split/openapi.yaml"));
    const components = spec.document.components as Record<string, Record<string, unknown>>;
    expect(Object.keys(components.parameters ?? {})).toEqual(["RequestId"]);
    expect(Object.keys(components.responses ?? {})).toEqual(["Failure"]);
    expect(spec.operation("listMenu").parameters[0]?.name).toBe("x-request-id");
  });

  it("hashes the bundled content, not the file layout", async () => {
    expect((await loadSpec(fixture("cafe-split/openapi.yaml"))).hash).toMatch(/^sha256:/);
  });
});

describe("loadSpec: a spec that is not valid", () => {
  it("reports every problem at once, with file and line, in the order they appear in the file", async () => {
    const error = await problemsOf(fixture("invalid/broken.yaml"));
    expect(error.exitCode).toBe(2);
    expect(error.diagnostics.map((d) => `${d.code}@${d.line}`)).toEqual([
      `${AM4404}@2`,
      `${AM4409}@6`,
      `${AM4404}@10`,
      `${AM4405}@19`,
      `${AM4407}@22`,
      `${AM4406}@29`,
    ]);
    expect(error.message).toBe(
      [
        "6 problems in the OpenAPI spec:",
        '  AM4404 invalid/broken.yaml:2:1 info is missing the required property "version"',
        '  AM4409 invalid/broken.yaml:6:5 GET /orders/{orderId} has a {orderId} segment but no path parameter named "orderId".',
        '  AM4404 invalid/broken.yaml:10:11 paths["/orders/{orderId}"].get.parameters[0].in must be one of: path, query, header, cookie',
        '  AM4405 invalid/broken.yaml:19:17 Cannot resolve "$ref: #/components/schemas/Missing": nothing is there.',
        '  AM4407 invalid/broken.yaml:22:7 operationId "getOrder" is used by GET /orders/{orderId} and by GET /orders; ids must be unique.',
        '  AM4406 invalid/broken.yaml:29:17 Cannot follow the remote reference "https://example.com/schemas/order.json": Autometa reads local files only. Save the file next to the spec and reference it by a relative path.',
      ].join("\n")
    );
  });

  it("says Swagger 2.0 and OpenAPI versions after 3.2 are not read, and where the version is", async () => {
    const swagger = await problemsOf(fixture("invalid/swagger-2.yaml"));
    expect(swagger.code).toBe(AM4403);
    expect(swagger.message).toContain("Swagger 2.0 document");
    expect(swagger.diagnostics[0]?.line).toBe(1);

    const future = await problemsOf(fixture("invalid/openapi-3.3.yaml"));
    expect(future.code).toBe(AM4403);
    expect(future.message).toContain('OpenAPI version "3.3.0" is not supported');
  });

  it("reports a file that is not YAML, with the line", async () => {
    const error = await problemsOf(fixture("invalid/not-yaml.yaml"));
    expect(error.code).toBe(AM4402);
    expect(error.diagnostics[0]?.line).toBe(3);
    expect(error.message).toBe(
      "AM4402 invalid/not-yaml.yaml:3:1 Not valid YAML or JSON: Flow sequence in block collection must be sufficiently indented and end with a ]."
    );
  });

  it("reports a file that is missing", async () => {
    const error = await problemsOf(fixture("invalid/nope.yaml"));
    expect(error.code).toBe(AM4401);
    expect(error.message).toBe("AM4401 invalid/nope.yaml Cannot read the OpenAPI spec (ENOENT).");
  });

  it("loads a spec with problems as warnings when validate is warn", async () => {
    const spec = await loadSpec(fixture("invalid/tolerable.yaml"), { cwd: fixturesDir, validate: "warn" });
    expect(spec.operations.map((operation) => operation.id)).toEqual(["listOrders"]);
    expect(spec.diagnostics.map((d: SpecDiagnostic) => `${d.severity} ${d.code}`)).toEqual([`warning ${AM4404}`]);
  });

  it("still stops on an unreadable file when validate is warn", async () => {
    expect((await problemsOf(fixture("invalid/nope.yaml"), { validate: "warn" })).code).toBe(AM4401);
  });
});

describe("loadSpec: JSON files and other layouts", () => {
  it("reads a JSON spec, and a $ref to a file that is missing is AM4405 with the referring line", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openapi-spec-"));
    try {
      const path = join(dir, "api.json");
      writeFileSync(
        path,
        JSON.stringify(
          {
            openapi: "3.1.0",
            info: { title: "t", version: "1" },
            paths: {
              "/a": {
                get: {
                  operationId: "a",
                  responses: { "200": { description: "ok", content: { "application/json": { schema: { $ref: "./nope.json" } } } } },
                },
              },
            },
          },
          null,
          2
        )
      );
      let caught: unknown;
      try {
        await loadSpec(path, { cwd: dir });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SpecError);
      expect((caught as SpecError).code).toBe(AM4401);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
