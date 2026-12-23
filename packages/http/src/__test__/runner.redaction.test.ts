import { inspect } from "node:util";

import { sharedState } from "@autometa/errors";
import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";
import { HTTPServerError, HTTPTransportError, literalPathSymbol, HTTP } from "../http";
import { httpClient } from "../runner";
import { maskDeep } from "../masked/redaction";

const SECRET = "synthetic-secret-token-123";
const redactor = sharedState<unknown>("@autometa/http/value-redactor", 1, "@autometa/http");

const nested = (levels: number, leaf: unknown): unknown => (levels === 0 ? leaf : { level: nested(levels - 1, leaf) });

beforeEach(() => {
  registerSecrets({ TOKEN: SECRET });
  // Building a client installs the env's redactor.
  httpClient().factory({ cleanup: { add: () => undefined } } as never);
});

afterEach(() => {
  clearSecrets();
  redactor.clear();
});

describe("what an HTTPError holds after masking", () => {
  it("masks a secret however deep it sits in the request body and the response body", () => {
    const request = new HTTPRequest<unknown>();
    request.data = nested(8, { token: SECRET });
    const response = new HTTPResponse<unknown>();
    response.status = 500;
    response.data = nested(40, [{ token: SECRET }]);
    response.request = request;
    const error = new HTTPServerError(request, response);
    expect(JSON.stringify(error.request.data)).not.toContain(SECRET);
    expect(JSON.stringify(error.request.data)).toContain("‹TOKEN›");
    expect(JSON.stringify(error.response?.data)).not.toContain(SECRET);
    // What was sent is untouched: only what the error holds is a masked copy.
    expect(JSON.stringify(request.data)).toContain(SECRET);
  });

  it("masks a technical literal route and template in errors", async () => {
    const client = HTTP.create({ transport: { async send() { throw new Error("failed"); } } });
    const error = await client.url("https://example.test")[literalPathSymbol](`/orders/${SECRET}/`).template(`/orders/${SECRET}/`).get().catch((err: Error) => err);
    expect(JSON.stringify(error)).not.toContain(SECRET);
    expect(JSON.stringify(error.request)).toContain("‹TOKEN›");
  });

  it("masks a secret in the route as written before .path() filled it", async () => {
    const transport = { async send() { return { status: 401, statusText: "Unauthorized", headers: {}, data: "" }; } };
    const error = await HTTP.create({ transport: transport as never })
      .url("https://example.test")
      .route("orders", SECRET, "{id}")
      .path({ id: 7 })
      .get()
      .then((res) => res.expect(200))
      .catch((err: Error) => err);
    expect(inspect(error, { depth: Infinity })).not.toContain(SECRET);
  });

  it("copes with a body that refers to itself", () => {
    const body: Record<string, unknown> = { token: SECRET };
    body["self"] = body;
    const masked = maskDeep(body) as Record<string, unknown>;
    expect(masked["token"]).toBe("‹TOKEN›");
    expect(masked["self"]).toBe("[Circular]");
  });

  it("masks an originalError that is not an Error, and leaves an Error to be masked where it is reported", () => {
    const request = new HTTPRequest<unknown>();
    expect(new HTTPTransportError(request, `refused by ${SECRET}`).originalError).toBe("refused by ‹TOKEN›");
    expect(new HTTPTransportError(request, { detail: { key: SECRET } }).originalError).toEqual({ detail: { key: "‹TOKEN›" } });
    const cause = new Error("boom");
    expect(new HTTPTransportError(request, cause).originalError).toBe(cause);
  });
});
