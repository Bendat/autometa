/**
 * How a response body is read, on the real `fetch` and the real `axios` against a local server (D-163): by the
 * response's `Content-Type`, as the web does, so the headers the transports really give are what is exercised. The
 * unit specs of `transformResponse` cover every rule on their own; this checks that both transports hand the client the
 * bytes and the headers it needs.
 */
import axios from "axios";
import { afterEach, describe, expect, it } from "vitest";

import { createAxiosTransport } from "../src/__test__/recipes/axios-transport";
import { HTTPBodyError } from "../src/body-errors";
import { HTTPSchemaValidationError, HTTPServerError } from "../src/errors";
import { HTTP } from "../src/http";
import { startLocalServer, type LocalServer } from "./support/local-server";

let server: LocalServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

const transports = {
  fetch: () => undefined,
  axios: () => createAxiosTransport(axios),
} as const;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);
const NOT_UTF8 = Buffer.from([0xff, 0xfe, 0x00, 0x80]);

const bodies: Record<string, { status?: number; type?: string; body: Buffer | string }> = {
  "/json": { type: "application/json", body: '{"id":1,"name":"Flat White"}' },
  "/json-utf8": { type: "application/json; charset=utf-8", body: '{"name":"café ☕"}' },
  "/problem": { status: 404, type: "application/problem+json", body: '{"title":"Not Found","status":404}' },
  "/json-number": { type: "application/json", body: "123" },
  "/broken-json": { type: "application/json", body: '{"id":1,"name":' },
  "/bad-gateway": { status: 502, type: "application/json", body: "<!doctype html><html><body>Bad gateway</body></html>" },
  "/text-number": { type: "text/plain", body: "123" },
  "/text-true": { type: "text/plain; charset=utf-8", body: "true" },
  "/html": { type: "text/html", body: "<h1>Hello</h1>" },
  "/csv": { type: "text/csv", body: "id,total\n1,42\n" },
  "/latin1": { type: "text/plain; charset=latin1", body: Buffer.from([0x63, 0x61, 0x66, 0xe9]) },
  "/xml": { type: "application/xml", body: "<root><a>1</a></root>" },
  "/png": { type: "image/png", body: PNG },
  "/octet": { type: "application/octet-stream", body: Buffer.from("123") },
  "/empty-200": { type: "application/json", body: "" },
  "/no-type-number": { body: "123" },
  "/no-type-json": { body: '{"a":1}' },
  "/no-type-text": { body: "just text ☕" },
  "/no-type-binary": { body: NOT_UTF8 },
  "/mislabeled": { type: "text/plain", body: '{"id":7}' },
};

async function client(kind: keyof typeof transports) {
  server = await startLocalServer((_, res, req) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path === "/no-content") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (path === "/not-modified") {
      res.writeHead(304);
      res.end();
      return;
    }
    const reply = bodies[path];
    if (!reply) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("no such path");
      return;
    }
    // A HEAD is answered with the headers a GET would have, and no body.
    res.writeHead(reply.status ?? 200, {
      ...(reply.type ? { "content-type": reply.type } : {}),
      "content-length": String(Buffer.byteLength(reply.body)),
    });
    res.end(req.method === "HEAD" ? undefined : reply.body);
  });
  const transport = transports[kind]();
  return (transport ? HTTP.create({ transport }) : HTTP.create()).url(server.url);
}

describe.each(Object.keys(transports) as Array<keyof typeof transports>)("response bodies over the real %s", (kind) => {
  describe("a JSON content type", () => {
    it("parses application/json", async () => {
      const http = await client(kind);
      const res = await http.route("json").get();
      expect(res.data).toEqual({ id: 1, name: "Flat White" });
    });

    it("parses application/json with a charset", async () => {
      const http = await client(kind);
      expect((await http.route("json-utf8").get()).data).toEqual({ name: "café ☕" });
    });

    it("parses application/problem+json, whatever the status", async () => {
      const http = await client(kind);
      const res = await http.route("problem").get();
      expect(res.status).toBe(404);
      expect(res.data).toEqual({ title: "Not Found", status: 404 });
    });

    it("parses a JSON document that is a number into the number", async () => {
      const http = await client(kind);
      expect((await http.route("json-number").get()).data).toBe(123);
    });

    it("fails with AM4110 for a success whose body is not JSON, with the status, the type and an excerpt", async () => {
      const http = await client(kind);
      const error = await http
        .route("broken-json")
        .get()
        .then(
          () => undefined,
          (thrown: unknown) => thrown
        );
      expect(error).toBeInstanceOf(HTTPBodyError);
      const body = error as HTTPBodyError;
      expect(body.code).toBe("AM4110");
      expect(body.message).toContain("200");
      expect(body.message).toContain("application/json");
      expect(body.message).toContain('{"id":1,"name":');
    });

    it("keeps the HTML 502 of a proxy that says JSON as text, so the status is what is seen", async () => {
      const http = await client(kind);
      const res = await http.route("bad-gateway").get();
      expect(res.status).toBe(502);
      expect(res.data).toBe("<!doctype html><html><body>Bad gateway</body></html>");
    });

    it("retries that 502 by the default 5xx rule and ends as an HTTPError 502 with the text body visible", async () => {
      const http = (await client(kind)).throwOnServerError(true).retry({ attempts: 2, delay: () => 0 });
      const error = await http
        .route("bad-gateway")
        .get()
        .then(
          () => undefined,
          (thrown: unknown) => thrown
        );
      expect(error).toBeInstanceOf(HTTPServerError);
      expect(error).not.toBeInstanceOf(HTTPBodyError);
      const failed = error as HTTPServerError;
      expect(failed.response?.status).toBe(502);
      expect(failed.response?.data).toBe("<!doctype html><html><body>Bad gateway</body></html>");
      expect(server?.requestsTo("/bad-gateway")).toHaveLength(3);
    });

    it("reads an empty body under a JSON type as no body", async () => {
      const http = await client(kind);
      expect((await http.route("empty-200").get()).data).toBeUndefined();
    });
  });

  describe("text", () => {
    it("keeps a text/plain 123 a string", async () => {
      const http = await client(kind);
      expect((await http.route("text-number").get()).data).toBe("123");
      expect((await http.route("text-true").get()).data).toBe("true");
    });

    it("reads HTML and CSV as strings", async () => {
      const http = await client(kind);
      expect((await http.route("html").get()).data).toBe("<h1>Hello</h1>");
      expect((await http.route("csv").get()).data).toBe("id,total\n1,42\n");
    });

    it("decodes by the charset the server named", async () => {
      const http = await client(kind);
      expect((await http.route("latin1").get()).data).toBe("café");
    });

    it("reads XML as a string", async () => {
      const http = await client(kind);
      expect((await http.route("xml").get()).data).toBe("<root><a>1</a></root>");
    });
  });

  describe("bytes", () => {
    it("returns a Uint8Array for image/png, byte for byte", async () => {
      const http = await client(kind);
      const res = await http.route("png").get();
      expect(res.data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(res.data as Uint8Array).equals(PNG)).toBe(true);
    });

    it("returns a Uint8Array for application/octet-stream, even when it is text", async () => {
      const http = await client(kind);
      const res = await http.route("octet").get();
      expect(res.data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(res.data as Uint8Array).toString()).toBe("123");
    });
  });

  describe("no body", () => {
    it("is undefined for a 204", async () => {
      const http = await client(kind);
      const res = await http.route("no-content").get();
      expect(res.status).toBe(204);
      expect(res.data).toBeUndefined();
    });

    it("is undefined for a 304", async () => {
      const http = await client(kind);
      const res = await http.route("not-modified").get();
      expect(res.status).toBe(304);
      expect(res.data).toBeUndefined();
    });

    it("is undefined for a HEAD, whatever type it advertises", async () => {
      const http = await client(kind);
      const res = await http.route("json").fetchWith("HEAD");
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("application/json");
      expect(res.data).toBeUndefined();
    });
  });

  describe("no content type", () => {
    it("keeps a 123 a string, and a JSON-looking body text", async () => {
      const http = await client(kind);
      const number = await http.route("no-type-number").get();
      expect(number.headers["content-type"]).toBeUndefined();
      expect(number.data).toBe("123");
      expect((await http.route("no-type-json").get()).data).toBe('{"a":1}');
    });

    it("returns a string for UTF-8 text", async () => {
      const http = await client(kind);
      expect((await http.route("no-type-text").get()).data).toBe("just text ☕");
    });

    it("returns bytes when the body is not valid UTF-8", async () => {
      const http = await client(kind);
      const res = await http.route("no-type-binary").get();
      expect(res.data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(res.data as Uint8Array).equals(NOT_UTF8)).toBe(true);
    });
  });

  describe("the explicit override", () => {
    it('reads a body a server mislabels as text with .parseAs("json")', async () => {
      const http = await client(kind);
      expect((await http.route("mislabeled").get()).data).toBe('{"id":7}');
      expect((await http.route("mislabeled").parseAs("json").get()).data).toEqual({ id: 7 });
    });

    it('reads a JSON body as text with .parseAs("text")', async () => {
      const http = await client(kind);
      expect((await http.route("json").parseAs("text").get()).data).toBe('{"id":1,"name":"Flat White"}');
    });

    it('reads a text body as bytes with .parseAs("bytes")', async () => {
      const http = await client(kind);
      const res = await http.route("html").parseAs("bytes").get();
      expect(res.data).toBeInstanceOf(Uint8Array);
      expect(Buffer.from(res.data as Uint8Array).toString()).toBe("<h1>Hello</h1>");
    });

    it('lets a client say it once with .sharedParseAs("json")', async () => {
      const http = (await client(kind)).sharedParseAs("json");
      expect((await http.route("mislabeled").get()).data).toEqual({ id: 7 });
    });
  });

  describe("a typed response", () => {
    it("keeps its types for a JSON response", async () => {
      const http = await client(kind);
      const res = await http.route("json").returns<{ id: number; name: string }>().get();
      expect(res.data.name).toBe("Flat White");
    });

    it("fails a schema on a non-JSON body with a message that says what arrived, not a parse error", async () => {
      const http = await client(kind);
      const object = {
        parse(value: unknown) {
          if (typeof value !== "object" || value === null) {
            throw new Error("expected an object");
          }
          return value;
        },
      };
      const error = await http
        .route("html")
        .schema(object, 200)
        .get()
        .then(
          () => undefined,
          (thrown: unknown) => thrown
        );
      expect(error).toBeInstanceOf(HTTPSchemaValidationError);
      const message = (error as Error).message;
      expect(message).toContain("Response schema validation failed");
      expect(message).toContain("text/html");
      expect(message).toContain("not JSON");
      expect(message).toContain('parseAs("json")');
    });
  });
});
