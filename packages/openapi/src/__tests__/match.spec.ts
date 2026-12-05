import { HTTP, type HttpSpec } from "@autometa/http";
import { describe, expect, it } from "vitest";

import { loadSpec } from "../index";

import { useTempFiles } from "./helpers";

const tempFiles = useTempFiles();

const op = (id: string, path: string): string => {
  const names = [...path.matchAll(/\{([A-Za-z]+)\}/g)].map((found) => found[1] as string);
  const parameters = names.map((name) => `{ name: ${name}, in: path, required: true, schema: { type: string } }`);
  return (
    `      operationId: ${id}\n` +
    (parameters.length > 0 ? `      parameters: [${parameters.join(", ")}]\n` : "") +
    `      responses:\n        "200": { description: ok }\n`
  );
};

const specText = (paths: Record<string, string[]>, server?: string): string => {
  const lines = ["openapi: 3.0.3", "info: { title: Cafe, version: '1' }"];
  if (server) lines.push(`servers: [{ url: "${server}" }]`);
  lines.push("paths:");
  for (const [path, methods] of Object.entries(paths)) {
    lines.push(`  ${JSON.stringify(path)}:`);
    for (const method of methods) {
      const id = `${method}${path.replace(/[^A-Za-z0-9]+/g, "_")}`;
      lines.push(`    ${method}:`, op(id, path).trimEnd());
    }
  }
  return `${lines.join("\n")}\n`;
};

const load = async (paths: Record<string, string[]>, server?: string) => {
  const dir = tempFiles({ "spec.yaml": specText(paths, server) });
  return loadSpec("spec.yaml", { cwd: dir, name: "cafe" });
};

describe("spec.match", () => {
  it("matches a method and a relative path to the template and the operation id", async () => {
    const spec = await load({ "/orders": ["get", "post"], "/orders/{orderId}": ["get"] });

    expect(spec.match("GET", "/orders/42")).toEqual({
      operationId: "get_orders_orderId_",
      template: "/orders/{orderId}",
      ambiguous: false,
    });
    expect(spec.match("post", "/orders")).toMatchObject({ template: "/orders", ambiguous: false });
  });

  it("returns undefined for an unknown path, an undocumented method, or the wrong number of segments", async () => {
    const spec = await load({ "/orders": ["get"], "/orders/{orderId}": ["get"] });

    expect(spec.match("DELETE", "/orders/42")).toBeUndefined();
    expect(spec.match("GET", "/menu")).toBeUndefined();
    expect(spec.match("GET", "/orders/42/lines")).toBeUndefined();
  });

  it("ignores trailing and doubled slashes, a query string and a fragment", async () => {
    const spec = await load({ "/orders/{orderId}": ["get"] });

    for (const path of ["/orders/42/", "//orders//42", "/orders/42?expand=items", "/orders/42#top"]) {
      expect(spec.match("GET", path)?.template, path).toBe("/orders/{orderId}");
    }
  });

  it("prefers a concrete path over a template without calling it ambiguous", async () => {
    const spec = await load({ "/orders/{orderId}": ["get"], "/orders/recent": ["get"] });

    expect(spec.match("GET", "/orders/recent")).toMatchObject({ template: "/orders/recent", ambiguous: false });
    expect(spec.match("GET", "/orders/7")).toMatchObject({ template: "/orders/{orderId}", ambiguous: false });
  });

  it("breaks a tie between templates by the fewest parameter segments, then the longest literal prefix, and says so", async () => {
    const spec = await load({
      "/{area}/{id}": ["get"],
      "/orders/{id}": ["get"],
      "/{area}/latest": ["get"],
    });

    // Two templates fit /orders/latest and /orders/7; the one with one parameter beats two.
    expect(spec.match("GET", "/orders/7")).toEqual({
      operationId: "get_orders_id_",
      template: "/orders/{id}",
      ambiguous: true,
    });
    // /{area}/latest and /{area}/{id} and /orders/{id}: one parameter each for the first two.
    expect(spec.match("GET", "/orders/latest")?.ambiguous).toBe(true);
    // The longest literal prefix: "/orders/" beats "/".
    expect(spec.match("GET", "/orders/latest")?.template).toBe("/orders/{id}");
    // Only one template fits here, so it is not ambiguous.
    expect(spec.match("GET", "/menu/latest")).toMatchObject({ template: "/{area}/latest", ambiguous: true });
  });

  it("matches a segment that mixes text and a parameter, and decodes percent-encoding", async () => {
    const spec = await load({ "/files/{name}.json": ["get"], "/tags/{a}-{b}": ["get"] });

    expect(spec.match("GET", "/files/report.json")?.template).toBe("/files/{name}.json");
    expect(spec.match("GET", "/files/.json")).toBeUndefined();
    expect(spec.match("GET", "/files/my%20report.json")?.template).toBe("/files/{name}.json");
    expect(spec.match("GET", "/tags/hot-iced")?.template).toBe("/tags/{a}-{b}");
    expect(spec.match("GET", "/tags/-iced")).toBeUndefined();
  });

  it("matches a template whose literals are percent-encoded, and a request that is encoded or not", async () => {
    const spec = await load({ "/files/a%20b.json": ["get"], "/tags/{tag}": ["get"] }, "https://api.example.test/my%20api");

    expect(spec.match("GET", "/files/a%20b.json")?.template).toBe("/files/a%20b.json");
    expect(spec.match("GET", "/files/a b.json")?.template).toBe("/files/a%20b.json");
    expect(spec.match("GET", "/my%20api/tags/hot")?.template).toBe("/tags/{tag}");
    expect(spec.match("GET", "/my api/tags/hot")?.template).toBe("/tags/{tag}");
    // An encoded ? is path data, not the start of a query.
    expect(spec.match("GET", "/tags/a%3Fb")?.template).toBe("/tags/{tag}");
  });

  it("strips the path of the spec's first server when the request path starts with it", async () => {
    const spec = await load({ "/orders": ["get"] }, "https://api.example.test/v2");

    expect(spec.match("GET", "/v2/orders")?.template).toBe("/orders");
    expect(spec.match("GET", "/orders")?.template).toBe("/orders");
    expect((await load({ "/orders": ["get"] }, "/v2")).match("GET", "/v2/orders")?.template).toBe("/orders");
  });

  it("does not use a server url that has a variable in it", async () => {
    const spec = await load({ "/orders": ["get"] }, "https://{region}.example.test/v2");

    expect(spec.match("GET", "/v2/orders")).toBeUndefined();
    expect(spec.match("GET", "/orders")?.template).toBe("/orders");
  });

  it("answers quickly for a hostile segment", async () => {
    const spec = await load({ "/x/{a}-{b}-{c}-{d}": ["get"] });
    const started = performance.now();
    expect(spec.match("GET", `/x/${"a-".repeat(20_000)}`)?.template).toBe("/x/{a}-{b}-{c}-{d}");
    expect(spec.match("GET", `/x/${"a".repeat(20_000)}`)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("a loaded spec on an HTTP client", () => {
  it("is accepted as it is by HTTP.create and withSpec", async () => {
    const spec = await load({ "/orders": ["get"] });
    const asHttpSpec: HttpSpec = spec;

    expect(HTTP.create({ spec })).toBeInstanceOf(HTTP);
    expect(HTTP.create().withSpec(asHttpSpec)).toBeInstanceOf(HTTP);
  });
});
