import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { sharedState } from "@autometa/errors";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import { HTTPTransportError } from "../errors";
import { httpClient } from "../runner";

/**
 * Two local servers, so a redirect can stay on one origin (the cafe) or leave it (the bucket): fetch's own rules for what
 * a hop carries depend on the origin, and the transport follows hops itself now.
 */
interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

let cafe: Server;
let bucket: Server;
let cafeOrigin = "";
let bucketOrigin = "";
let seen: { cafe: Seen[]; bucket: Seen[] } = { cafe: [], bucket: [] };
/** The responses a test leaves open on purpose, ended when it is over so that the server can close. */
const open: ServerResponse[] = [];

const read = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

const redirect = (response: ServerResponse, status: number, location: string) => {
  response.writeHead(status, { location });
  response.end();
};

const listen = (server: Server): Promise<string> =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

beforeAll(async () => {
  bucket = createServer(async (request, response) => {
    seen.bucket.push({ method: request.method ?? "", url: request.url ?? "", headers: request.headers, body: await read(request) });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ at: "bucket", method: request.method }));
  });
  bucketOrigin = await listen(bucket);
  cafe = createServer(async (request, response) => {
    const body = await read(request);
    seen.cafe.push({ method: request.method ?? "", url: request.url ?? "", headers: request.headers, body });
    const path = (request.url ?? "").split("?")[0];
    switch (path) {
      case "/r301":
        return redirect(response, 301, "/final");
      case "/r302":
        return redirect(response, 302, "/final");
      case "/r303":
        return redirect(response, 303, "/final");
      case "/r307":
        return redirect(response, 307, "/final");
      case "/r308":
        return redirect(response, 308, "/final");
      case "/relative":
        return redirect(response, 302, "../final");
      case "/to-bucket":
        return redirect(response, 307, `${bucketOrigin}/receipts/o_1.pdf?X-Goog-Signature=sig-9f8e7d&page=1`);
      case "/chain":
        return redirect(response, 302, "/chain-2");
      case "/chain-2":
        return redirect(response, 302, `${bucketOrigin}/receipts/o_1.pdf?X-Goog-Signature=sig-9f8e7d`);
      case "/stream-302":
        // The headers and the start of a body, and then the body stays open: a redirect that never ends it.
        response.writeHead(302, { location: "/final" });
        response.write("partial redirect body");
        open.push(response);
        return;
      case "/loop":
        return redirect(response, 302, "/loop");
      case "/no-location":
        response.writeHead(302);
        return response.end();
      case "/bad-location":
        return redirect(response, 302, "ftp://files.example.test/o_1");
      default:
        response.writeHead(200, { "content-type": "application/json" });
        return response.end(JSON.stringify({ at: "cafe", method: request.method, body, headers: request.headers }));
    }
  });
  cafeOrigin = await listen(cafe);
});

afterAll(async () => {
  await Promise.all([cafe, bucket].map((server) => new Promise((resolve) => server.close(resolve))));
});

beforeEach(() => {
  seen = { cafe: [], bucket: [] };
});

afterEach(() => {
  for (const response of open.splice(0)) response.destroy();
});

const client = () => HTTP.create({ baseUrl: `${cafeOrigin}/` });

describe("the transport follows redirects itself and records each hop", () => {
  it("records the status, URL and Location of every hop, and answers with the final response", async () => {
    const response = await client().route("chain").get();
    expect(response.status).toBe(200);
    expect(response.redirects).toEqual([
      { status: 302, url: `${cafeOrigin}/chain`, location: "/chain-2" },
      { status: 302, url: `${cafeOrigin}/chain-2`, location: `${bucketOrigin}/receipts/o_1.pdf?X-Goog-Signature=sig-9f8e7d` },
    ]);
    expect(response.data).toEqual({ at: "bucket", method: "GET" });
  });

  it("has no hops for a response that was not a redirect", async () => {
    const response = await client().route("final").get();
    expect(response.redirects).toEqual([]);
  });

  it("resolves a relative Location against the URL of the hop", async () => {
    const response = await client().route("relative").get();
    expect(response.status).toBe(200);
    expect(response.redirects.map((hop) => hop.location)).toEqual(["../final"]);
    expect(seen.cafe.map((entry) => entry.url)).toEqual(["/relative", "/final"]);
  });

  it.each([303, 301, 302])("turns a POST into a GET without a body on a %i", async (status) => {
    const response = await client().route(`r${status}`).header("content-type", "application/json").post({ body: JSON.stringify({ a: 1 }) });
    expect(response.redirects.map((hop) => hop.status)).toEqual([status]);
    const final = seen.cafe[1];
    expect(final?.method).toBe("GET");
    expect(final?.body).toBe("");
    expect(final?.headers["content-type"]).toBeUndefined();
  });

  it.each([307, 308])("sends a Blob again on a %i, as fetch does", async (status) => {
    const response = await client().route(`r${status}`).data(new Blob(["espresso-order"], { type: "text/plain" }) as never).post();
    expect(response.status).toBe(200);
    expect(seen.cafe.map((entry) => entry.method)).toEqual(["POST", "POST"]);
    expect(seen.cafe.map((entry) => entry.body)).toEqual(["espresso-order", "espresso-order"]);
    expect(seen.cafe[1]?.headers["content-type"]).toBe("text/plain");
  });

  it.each([307, 308])("sends FormData again on a %i, as fetch does", async (status) => {
    const form = new FormData();
    form.append("item", "flat-white");
    form.append("receipt", new Blob(["pdf-bytes"], { type: "application/pdf" }), "o_1.pdf");
    const response = await client().route(`r${status}`).data(form as never).post();
    expect(response.status).toBe(200);
    for (const entry of seen.cafe) {
      expect(entry.method).toBe("POST");
      expect(entry.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
      expect(entry.body).toContain('name="item"');
      expect(entry.body).toContain("flat-white");
      expect(entry.body).toContain('filename="o_1.pdf"');
      expect(entry.body).toContain("pdf-bytes");
    }
  });

  it.each([307, 308])("sends URLSearchParams, bytes and an ArrayBuffer again on a %i", async (status) => {
    const bodies: [unknown, string][] = [
      [new URLSearchParams({ item: "flat-white" }), "item=flat-white"],
      [new TextEncoder().encode("bytes-body"), "bytes-body"],
      [new TextEncoder().encode("buffer-body").buffer, "buffer-body"],
    ];
    for (const [body, text] of bodies) {
      seen.cafe = [];
      await client().route(`r${status}`).data(body as never).post();
      expect(seen.cafe.map((entry) => entry.body)).toEqual([text, text]);
    }
  });

  it("keeps a PUT as a PUT on a 301 and 302, as fetch does", async () => {
    await client().route("r301").put({ body: "x" });
    expect(seen.cafe[1]?.method).toBe("PUT");
    expect(seen.cafe[1]?.body).toBe("x");
  });

  it.each([307, 308])("keeps the method and the body on a %i", async (status) => {
    await client().route(`r${status}`).header("content-type", "application/json").post({ body: JSON.stringify({ a: 1 }) });
    expect(seen.cafe[1]?.method).toBe("POST");
    expect(seen.cafe[1]?.body).toBe(JSON.stringify({ a: 1 }));
  });

  it("keeps credential headers on a hop to the same origin", async () => {
    await client().route("r302").header("authorization", "Bearer cafe-token-12345").get();
    expect(seen.cafe[1]?.headers["authorization"]).toBe("Bearer cafe-token-12345");
  });

  it("drops the credential headers on a hop to another origin, as fetch does, and keeps the rest", async () => {
    await client()
      .route("to-bucket")
      .headers({ authorization: "Bearer cafe-token-12345", cookie: "session=abc", "x-api-key": "k", "api-key": "k", "proxy-authorization": "p", accept: "application/json", "x-trace": "t1" })
      .get();
    const landed = seen.bucket[0];
    expect(landed?.url).toBe("/receipts/o_1.pdf?X-Goog-Signature=sig-9f8e7d&page=1");
    for (const name of ["authorization", "cookie", "x-api-key", "api-key", "proxy-authorization"]) {
      expect(landed?.headers[name]).toBeUndefined();
    }
    expect(landed?.headers["accept"]).toBe("application/json");
    expect(landed?.headers["x-trace"]).toBe("t1");
  });

  it("drops a header the client masks by name on a hop to another origin", async () => {
    await client()
      .mask({ headers: ["x-session-id"] })
      .route("to-bucket")
      .headers({ "x-session-id": "s_1", "x-trace": "t1" })
      .get();
    expect(seen.bucket[0]?.headers["x-session-id"]).toBeUndefined();
    expect(seen.bucket[0]?.headers["x-trace"]).toBe("t1");
  });

  it("does not wait for the body of a redirect, which may stream without end", async () => {
    const response = await client().route("stream-302").get();
    expect(response.status).toBe(200);
    expect(response.redirects.map((hop) => hop.status)).toEqual([302]);
    expect(response.data).toMatchObject({ at: "cafe" });
  }, 5_000);

  it("returns a 3xx with no Location as the response, as fetch does", async () => {
    const response = await client().route("no-location").get();
    expect(response.status).toBe(302);
    expect(response.redirects).toEqual([]);
  });
});

describe("the limit and the coded errors", () => {
  it("stops after ten redirects with AM4113, naming the chain", async () => {
    const error = (await client().route("loop").get().catch((cause: unknown) => cause)) as HTTPTransportError;
    expect(error).toBeInstanceOf(HTTPTransportError);
    expect(error.message).toMatch(/AM4113: /);
    expect(error.message).toContain("more than 10 times");
    expect(error.message).toContain(`302 ${cafeOrigin}/loop`);
    expect(seen.cafe).toHaveLength(11);
  });

  describe("with the redactor the fixture installs", () => {
    const view = sharedState<unknown>("@autometa/http/value-redactor", 1, "@autometa/http");
    beforeEach(() => {
      httpClient().factory({ cleanup: { add: () => undefined } } as never);
    });
    afterEach(() => view.clear());

  it("never names a query string in the chain", async () => {
    const error = (await client().route("loop").params({ "X-Goog-Signature": "t-leaky-value-1" }).get().catch((cause: unknown) => cause)) as Error;
    expect(error.message).not.toContain("t-leaky-value-1");
    expect(error.message).toContain("more than 10 times");
  });
  });

  it("refuses a Location that is not an http or https URL with AM4113", async () => {
    const error = (await client().route("bad-location").get().catch((cause: unknown) => cause)) as Error;
    expect(error.message).toMatch(/AM4113: /);
    expect(error.message).toContain("ftp:");
  });
});

describe("redirects: manual", () => {
  it("returns the 3xx as the response, so a check can assert it", async () => {
    const response = await client().route("r302").redirects("manual").get();
    expect(response.status).toBe(302);
    expect(response.headers["location"]).toBe("/final");
    expect(response.redirects).toEqual([]);
    expect(seen.cafe).toHaveLength(1);
  });

  it("is set on the client", async () => {
    const response = await HTTP.create({ baseUrl: cafeOrigin, redirects: "manual" }).route("r303").get();
    expect(response.status).toBe(303);
  });

  it("is overridden for one request, both ways", async () => {
    const manual = HTTP.create({ baseUrl: cafeOrigin, redirects: "manual" });
    expect((await manual.route("r302").get({ redirects: "follow" })).status).toBe(200);
    const follow = HTTP.create({ baseUrl: cafeOrigin });
    expect((await follow.route("r302").get({ redirects: "manual" })).status).toBe(302);
  });

  it("refuses any other value with AM4114, before a request is sent", async () => {
    await expect(client().route("r302").get({ redirects: "never" })).rejects.toThrow(/^AM4114: /);
    expect(() => HTTP.create({ baseUrl: cafeOrigin, redirects: "sometimes" as never })).toThrow(/^AM4114: /);
    expect(seen.cafe).toHaveLength(0);
  });
});

describe("keepCredentials and a redirect", () => {
  it("is for the address the suite names: a server that redirects elsewhere still gets no credential there", async () => {
    await client().header("authorization", "Bearer shop-token").keepCredentials().route("to-bucket").get();

    expect(seen.cafe[0]?.headers.authorization).toBe("Bearer shop-token");
    expect(seen.bucket[0]?.headers.authorization).toBeUndefined();
  });

  it("sends the credential to another origin the suite names, over fetch", async () => {
    const api = client().header("authorization", "Bearer shop-token");

    await api.with({ baseUrl: bucketOrigin }).get();
    await api.with({ baseUrl: bucketOrigin }).get({ keepCredentials: true });

    expect(seen.bucket.map((entry) => entry.headers.authorization)).toEqual([undefined, "Bearer shop-token"]);
  });
});
