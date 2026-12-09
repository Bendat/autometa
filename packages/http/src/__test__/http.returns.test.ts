import { describe, expect, it } from "vitest";
import { HTTP, HTTPSchemaValidationError } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

/** A transport that answers every request with the next scripted response. */
function scripted(...replies: Array<{ status: number; data?: unknown }>) {
  const queue = [...replies];
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      _request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      const next = queue.length > 1 ? queue.shift() : queue[0];
      return {
        status: (next?.status ?? 200) as StatusCode,
        statusText: "",
        headers: {},
        data: next?.data as TResponse,
      };
    },
  };
  return HTTP.create({ transport, baseUrl: "https://example.test" });
}

/** A Standard Schema (version 1) that accepts objects with a string `name`. */
const named = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate(value: unknown) {
      return typeof value === "object" && value !== null && typeof (value as { name?: unknown }).name === "string"
        ? { value: value as { name: string } }
        : { issues: [{ message: "name must be a string", path: ["name"] }] };
    },
  },
};

const problem = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate(value: unknown) {
      return typeof value === "object" && value !== null && typeof (value as { title?: unknown }).title === "string"
        ? { value: value as { title: string } }
        : { issues: [{ message: "title must be a string", path: ["title"] }] };
    },
  },
};

describe("HTTP.returns({ ... })", () => {
  it("validates the body against the schema for its status", async () => {
    const http = scripted({ status: 200, data: { name: "latte" } });
    const res = await http.route("menu").returns({ 200: named }).get();
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ name: "latte" });
  });

  it("fails a body that does not match its status's schema", async () => {
    const http = scripted({ status: 200, data: { name: 7 } });
    await expect(http.route("menu").returns({ 200: named }).get()).rejects.toBeInstanceOf(HTTPSchemaValidationError);
  });

  it("picks the schema by status, so a 404 is not checked against the 200 schema", async () => {
    const http = scripted({ status: 404, data: { title: "Not found" } });
    const res = await http.route("menu").returns({ 200: named, 404: problem }).get();
    expect(res.status).toBe(404);
    expect(res.data).toEqual({ title: "Not found" });
  });

  it("applies a status-class schema to every status in the class that has no schema of its own", async () => {
    const http = scripted({ status: 418, data: { title: "teapot" } });
    const res = await http.returns({ "4xx": problem }).get();
    expect(res.data).toEqual({ title: "teapot" });
    const bad = scripted({ status: 418, data: { reason: "teapot" } });
    await expect(bad.returns({ "4xx": problem }).get()).rejects.toBeInstanceOf(HTTPSchemaValidationError);
  });

  it("lets a status-specific schema win over its class", async () => {
    const http = scripted({ status: 404, data: { name: "gone" } });
    const res = await http.returns({ 404: named, "4xx": problem }).get();
    expect(res.data).toEqual({ name: "gone" });
  });

  it("reads a quoted status key as the status: \"200\" wins over \"2xx\", as 200 does (what the types say)", async () => {
    const reply = { status: 200, data: { name: "ok" } };
    const quoted = await scripted(reply).returns({ "200": named, "2xx": problem }).get();
    const numeric = await scripted(reply).returns({ 200: named, "2xx": problem }).get();
    expect(quoted.data).toEqual({ name: "ok" });
    expect(numeric.data).toEqual(quoted.data);
    // the class still covers the other 2xx
    const other = await scripted({ status: 202, data: { title: "queued" } }).returns({ "200": named, "2xx": problem }).get();
    expect(other.data).toEqual({ title: "queued" });
  });

  it("accepts an empty body under a status-class schema, without validating it (D-29)", async () => {
    for (const data of [undefined, null, ""]) {
      const http = scripted({ status: 401, data });
      const res = await http.returns({ "4xx": problem }).get();
      expect(res.status).toBe(401);
      expect(res.data == null || res.data === "").toBe(true);
    }
  });

  it("gives an empty 401 under a '4xx' schema data === undefined, whatever the transport sent", async () => {
    for (const data of [undefined, null, ""]) {
      const http = scripted({ status: 401, data });
      const res = await http.returns({ "4xx": problem }).get();
      expect(res.data).toBeUndefined();
    }
  });

  it("still validates an empty body under a status-specific schema", async () => {
    const http = scripted({ status: 404, data: undefined });
    await expect(http.returns({ 404: problem }).get()).rejects.toBeInstanceOf(HTTPSchemaValidationError);
  });

  it("leaves a status with no schema unvalidated", async () => {
    const http = scripted({ status: 201, data: { anything: true } });
    const res = await http.returns({ 200: named }).get();
    expect(res.data).toEqual({ anything: true });
  });

  it("does not change the client it was called on", async () => {
    const base = scripted({ status: 200, data: { name: 7 } });
    const typed = base.returns({ 200: named });
    await expect(typed.get()).rejects.toBeInstanceOf(HTTPSchemaValidationError);
    await expect(base.get()).resolves.toMatchObject({ status: 200 });
  });

  it("replaces an earlier .returns(...): what the response is typed as is what it is validated against", async () => {
    const http = scripted({ status: 200, data: { name: 7 } }, { status: 404, data: { name: 7 } });
    const request = http.returns({ 200: named }).returns({ 404: problem });
    // 200 is no longer described, so it is not validated; 404 is, against the later schema.
    await expect(request.get()).resolves.toMatchObject({ status: 200 });
    await expect(request.get()).rejects.toBeInstanceOf(HTTPSchemaValidationError);
  });

  it("accepts the parser shapes .schema(...) accepts (parse method, function)", async () => {
    const http = scripted({ status: 200, data: { n: 1 } }, { status: 404, data: { reason: "boom" } });
    const request = http.returns({
      200: { parse: (data: unknown) => ({ ...(data as object), parsed: true }) },
      404: (data: unknown) => (data as { reason: string }).reason.toUpperCase(),
    });
    expect((await request.get()).data).toEqual({ n: 1, parsed: true });
    expect((await request.get()).data).toBe("BOOM");
  });

  it("rejects a key that is neither a status nor a status class, with AM4105", () => {
    const http = scripted({ status: 200 });
    expect(() => http.returns({ ok: named } as never)).toThrow(/AM4105/);
    expect(() => http.returns({ 99: named } as never)).toThrow(/AM4105/);
    expect(() => http.returns({ "6xx": named } as never)).toThrow(/AM4105/);
  });

  it("keeps .schema(...) working beside it", async () => {
    const http = scripted({ status: 200, data: { name: 7 } });
    await expect(http.schema(named, 200).get()).rejects.toBeInstanceOf(HTTPSchemaValidationError);
  });
});

describe("HTTP.returns<T>()", () => {
  it("validates nothing and returns the response as it came", async () => {
    const http = scripted({ status: 200, data: { name: 7 } });
    const res = await http.route("menu").returns<{ name: string }>().get();
    expect(res.data).toEqual({ name: 7 });
  });

  it("does not clear schemas registered earlier", async () => {
    const http = scripted({ status: 200, data: { name: 7 } });
    await expect(http.returns({ 200: named }).returns<{ name: string }>().get()).rejects.toBeInstanceOf(
      HTTPSchemaValidationError
    );
  });
});

describe("the verb generic (deprecated)", () => {
  it("still compiles and runs: get<T>() gives HTTPResponse<T>", async () => {
    const http = scripted({ status: 200, data: { name: "latte" } });
    const res = await http.route("menu").get<{ name: string }>();
    expect(res.data.name).toBe("latte");
  });
});
