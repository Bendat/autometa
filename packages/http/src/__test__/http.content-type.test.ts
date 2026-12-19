import { describe, expect, it } from "vitest";
import { HTTPBodyError } from "../body-errors";
import { HTTPError, HTTPSchemaValidationError, HTTPServerError } from "../errors";
import { HTTP } from "../http";
import type { HTTPRequest } from "../http-request";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../types";

interface Reply {
  readonly status?: number;
  readonly headers?: Record<string, string | string[]>;
  readonly data?: unknown;
}

/** A transport that answers with `reply`, whatever the request. */
function answering(reply: Reply, seen: HTTPRequest<unknown>[] = []) {
  const transport: HTTPTransport = {
    async send<TRequest, TResponse>(
      request: HTTPRequest<TRequest>,
      _options: HTTPAdditionalOptions<Record<string, unknown>>
    ): Promise<HTTPTransportResponse<TResponse>> {
      seen.push(request as HTTPRequest<unknown>);
      return {
        status: (reply.status ?? 200) as StatusCode,
        statusText: "",
        headers: reply.headers ?? {},
        data: reply.data as TResponse,
      };
    },
  };
  return HTTP.create({ transport, baseUrl: "https://example.test" });
}

const bytes = (text: string) => new TextEncoder().encode(text);

describe("a client reads a body by the response's content type (D-163)", () => {
  it("parses JSON bytes, keeps text a string, and returns other types as bytes", async () => {
    const json = await answering({ headers: { "content-type": "application/json" }, data: bytes('{"a":1}') }).route("x").get();
    expect(json.data).toEqual({ a: 1 });

    const text = await answering({ headers: { "content-type": "text/plain" }, data: bytes("123") }).route("x").get();
    expect(text.data).toBe("123");

    const png = await answering({ headers: { "content-type": "image/png" }, data: new Uint8Array([1, 2, 3]) }).route("x").get();
    expect(png.data).toBeInstanceOf(Uint8Array);
  });

  it("never sniffs a response with no content type as JSON", async () => {
    const res = await answering({ data: bytes("123") }).route("x").get();
    expect(res.data).toBe("123");
    const object = await answering({ data: bytes('{"a":1}') }).route("x").get();
    expect(object.data).toBe('{"a":1}');
  });

  it("leaves a body the transport already parsed as it is", async () => {
    const res = await answering({ data: { already: "parsed" } }).route("x").get();
    expect(res.data).toEqual({ already: "parsed" });
  });

  it("gives a HEAD, a 204 and a 304 no body, whatever the transport handed over", async () => {
    const head = await answering({ headers: { "content-type": "application/json" }, data: bytes('{"a":1}') })
      .route("x")
      .fetchWith("HEAD");
    expect(head.data).toBeUndefined();
    for (const status of [204, 304]) {
      const res = await answering({ status, data: bytes("ignored") }).route("x").get();
      expect(res.data).toBeUndefined();
    }
  });

  it("fails with AM4110 for a success whose body is not JSON, and the failure is the error the call rejects with", async () => {
    const call = answering({
      status: 200,
      headers: { "content-type": "application/json" },
      data: bytes("<html>Truncated</html>"),
    })
      .route("x")
      .get();
    await expect(call).rejects.toBeInstanceOf(HTTPBodyError);
    await expect(call).rejects.toMatchObject({ code: "AM4110", status: 200, contentType: "application/json" });
    await expect(call).rejects.toThrowError(/<html>Truncated<\/html>/);
  });

  it("keeps the HTML of a 502 labelled JSON as text, so the status handling runs and the body shows", async () => {
    const page = "<html>Bad gateway</html>";
    const reply = { status: 502, headers: { "content-type": "application/json" }, data: bytes(page) };

    const resolved = await answering(reply).route("x").get();
    expect(resolved.status).toBe(502);
    expect(resolved.data).toBe(page);

    const refused = await answering(reply).throwOnServerError(true).route("x").get().catch((thrown: unknown) => thrown);
    expect(refused).toBeInstanceOf(HTTPServerError);
    expect(refused).not.toBeInstanceOf(HTTPBodyError);
    expect((refused as HTTPServerError).response?.status).toBe(502);
    expect((refused as HTTPServerError).response?.data).toBe(page);
  });

  it("retries that 502 by the default 5xx rule, and ends as an HTTPError with the status and the text", async () => {
    const page = "<html>Bad gateway</html>";
    const seen: HTTPRequest<unknown>[] = [];
    const http = answering({ status: 502, headers: { "content-type": "application/json" }, data: bytes(page) }, seen)
      .throwOnServerError(true)
      .retry({ attempts: 2, delay: () => 0 });
    const error = (await http.route("x").get().catch((thrown: unknown) => thrown)) as HTTPServerError;
    expect(seen).toHaveLength(3);
    expect(error).toBeInstanceOf(HTTPError);
    expect(error.response?.status).toBe(502);
    expect(error.response?.data).toBe(page);
  });
});

describe("the explicit override: .parseAs(kind)", () => {
  const mislabeled = { headers: { "content-type": "text/plain" }, data: bytes('{"id":7}') };

  it("reads JSON a server sent under the wrong type", async () => {
    const http = answering(mislabeled).route("x");
    expect((await http.get()).data).toBe('{"id":7}');
    expect((await http.parseAs("json").get()).data).toEqual({ id: 7 });
  });

  it("is per request: the client it was called on is unchanged", async () => {
    const http = answering(mislabeled).route("x");
    const json = http.parseAs("json");
    expect(json).not.toBe(http);
    await json.get();
    expect((await http.get()).data).toBe('{"id":7}');
  });

  it(".sharedParseAs sets it for the client and what derives from it, and null takes it away again", async () => {
    const http = answering(mislabeled).sharedParseAs("json");
    expect((await http.route("x").get()).data).toEqual({ id: 7 });
    expect((await http.route("y").get()).data).toEqual({ id: 7 });
    expect((await http.route("x").parseAs(null).get()).data).toBe('{"id":7}');
  });

  it('"text" and "bytes" read a body as text or as bytes', async () => {
    const json = { headers: { "content-type": "application/json" }, data: bytes('{"id":7}') };
    expect((await answering(json).route("x").parseAs("text").get()).data).toBe('{"id":7}');
    expect((await answering(json).route("x").parseAs("bytes").get()).data).toBeInstanceOf(Uint8Array);
  });

  it("is still a coded error when the body is not JSON", async () => {
    const call = answering({ headers: { "content-type": "text/html" }, data: bytes("<p>no</p>") })
      .route("x")
      .parseAs("json")
      .get();
    await expect(call).rejects.toMatchObject({ code: "AM4110" });
  });
});

describe("a typed response against a body that is not JSON", () => {
  const needsName = {
    parse(value: unknown) {
      if (typeof value !== "object" || value === null || !("name" in value)) {
        throw new Error("name is required");
      }
      return value as { name: string };
    },
  };

  it("fails the schema with a message that says what the response was, not with a parse error", async () => {
    const call = answering({ headers: { "content-type": "text/html" }, data: bytes("<h1>Login</h1>") })
      .route("x")
      .schema(needsName, 200)
      .get();
    await expect(call).rejects.toBeInstanceOf(HTTPSchemaValidationError);
    await expect(call).rejects.toThrowError(/Response schema validation failed/);
    await expect(call).rejects.toThrowError(/text\/html/);
    await expect(call).rejects.toThrowError(/not JSON/);
    await expect(call).rejects.toThrowError(/parseAs\("json"\)/);
  });

  it("says how large a binary body was", async () => {
    const call = answering({ headers: { "content-type": "image/png" }, data: new Uint8Array([1, 2, 3]) })
      .route("x")
      .schema(needsName, 200)
      .get();
    await expect(call).rejects.toThrowError(/3 bytes of image\/png/);
  });

  it("does not blame the content type when the body was JSON", async () => {
    const call = answering({ headers: { "content-type": "application/json" }, data: bytes('{"other":1}') })
      .route("x")
      .schema(needsName, 200)
      .get();
    const error = (await call.catch((thrown: unknown) => thrown)) as Error;
    expect(error).toBeInstanceOf(HTTPSchemaValidationError);
    expect(error.message).not.toContain("not JSON");
  });

  it("accepts a text body for a schema that wants text", async () => {
    const wantsText = { parse: (value: unknown) => String(value).toUpperCase() };
    const res = await answering({ headers: { "content-type": "text/plain" }, data: bytes("pong") })
      .route("x")
      .schema(wantsText, 200)
      .get();
    expect(res.data).toBe("PONG");
  });
});
