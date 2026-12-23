import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import { HTTPRequest } from "../http-request";
import { HTTPResponseBuilder } from "../http-response";
import { HTTPServerError } from "../http";
import { ledgerPlugin } from "../ledger/ledger";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "../ledger/record";
import { capturePlugin } from "../runner/capture";
import { httpClient } from "../runner";
import { maskHeaderValue } from "../masked/redaction";
import { formatMappedCheckFailure } from "../steps/format-failure";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";

/**
 * Credential headers are masked by name (`authorization`, `cookie`, `x-api-key`, ...), whether or not the env declares the
 * value a secret: a bearer token a fixture got from a sign-in is in no env, and it must not reach a failure's output, the
 * `capture` attachment, the report or the Messages stream. The scheme stays, so a failure still says what kind of
 * credential it was. A registered secret keeps showing its own name.
 */
const BEARER = "unregistered-bearer-token-8841";
const COOKIE = "unregistered-session-value-3307";
const TENANT = "private-tenant-8841";

describe("maskHeaderValue", () => {
  afterEach(() => clearSecrets());

  it("keeps the scheme of an authorization header and masks what follows it", () => {
    expect(maskHeaderValue("Authorization", `Bearer ${BEARER}`)).toBe("Bearer ‹masked›");
    expect(maskHeaderValue("proxy-authorization", `Basic dXNlcjpwYXNz`)).toBe("Basic ‹masked›");
    expect(maskHeaderValue("AUTHORIZATION", `Digest username="maya", response="${BEARER}"`)).toBe("Digest ‹masked›");
    expect(maskHeaderValue("authorization", BEARER)).toBe("‹masked›");
  });

  it("masks the whole value of an api key header, whatever the case of its name", () => {
    expect(maskHeaderValue("x-api-key", BEARER)).toBe("‹masked›");
    expect(maskHeaderValue("X-Api-Key", BEARER)).toBe("‹masked›");
    expect(maskHeaderValue("Api-Key", BEARER)).toBe("‹masked›");
  });

  it("keeps the names of cookies and masks their values", () => {
    expect(maskHeaderValue("cookie", `theme=dark; session=${COOKIE}`)).toBe("theme=‹masked›; session=‹masked›");
    expect(maskHeaderValue("Set-Cookie", `session=${COOKIE}; Path=/; HttpOnly`)).toBe("session=‹masked›; Path=/; HttpOnly");
    expect(maskHeaderValue("set-cookie", `a=${COOKIE}; Expires=Wed, 21 Oct 2026 07:28:00 GMT, b=${COOKIE}; Secure`)).toBe(
      "a=‹masked›; Expires=Wed, 21 Oct 2026 07:28:00 GMT, b=‹masked›; Secure"
    );
  });

  it("leaves every other header as it is", () => {
    expect(maskHeaderValue("accept", "application/json")).toBe("application/json");
    expect(maskHeaderValue("x-trace", "tour-1")).toBe("tour-1");
  });

  it("shows a registered secret by its name, in a credential header and in any other", () => {
    registerSecrets({ BARISTA_TOKEN: BEARER, SERVICE_PASSWORD: "pa55-word-value-12" });
    expect(maskHeaderValue("authorization", `Bearer ${BEARER}`)).toBe("Bearer ‹BARISTA_TOKEN›");
    expect(maskHeaderValue("x-api-key", BEARER)).toBe("‹BARISTA_TOKEN›");
    expect(maskHeaderValue("x-forwarded-token", BEARER)).toBe("‹BARISTA_TOKEN›");
    const basic = `Basic ${Buffer.from("bob:pa55-word-value-12").toString("base64")}`;
    expect(maskHeaderValue("authorization", basic)).toBe("Basic bob:‹SERVICE_PASSWORD›");
  });

  it("masks a registered secret anywhere in a cookie header: its names and its attributes as well as its values", () => {
    registerSecrets({ TENANT: TENANT });
    expect(maskHeaderValue("set-cookie", `session=token123-value; Path=/${TENANT}; HttpOnly`)).toBe(
      "session=‹masked›; Path=/‹TENANT›; HttpOnly"
    );
    expect(maskHeaderValue("Set-Cookie", `${TENANT}=token123-value; Path=/`)).toBe("‹TENANT›=‹masked›; Path=/");
    expect(maskHeaderValue("cookie", `${TENANT}=token123-value; session=${TENANT}`)).toBe("‹TENANT›=‹masked›; session=‹TENANT›");
  });

  it("masks what is left of a credential header when a registered secret is only a part of it", () => {
    registerSecrets({ BARISTA_TOKEN: BEARER });
    expect(maskHeaderValue("authorization", `Bearer ${BEARER}-and-more-9912`)).toBe("Bearer ‹masked›");
  });
});

describe("what a failing check and a capture show of a credential header", () => {
  afterEach(() => clearSecrets());

  const request = (): HTTPRequest<unknown> =>
    new HTTPRequest({
      method: "GET",
      baseUrl: "https://ex.test",
      route: ["orders"],
      headers: { authorization: `Bearer ${BEARER}`, accept: "application/json", cookie: `session=${COOKIE}` },
    });

  it("masks the bearer token in the text of a failed check, and keeps the scheme", async () => {
    const response = HTTPResponseBuilder.create().status(404).request(request()).data("{}").build();
    const text = await formatMappedCheckFailure({
      phrase: "orders response",
      summary: "must have status 200",
      detail: "expected status 200, received 404",
      response,
    });
    expect(text).not.toContain(BEARER);
    expect(text).not.toContain(COOKIE);
    expect(text).toContain("authorization: Bearer ‹masked›");
    expect(text).toContain("cookie: session=‹masked›");
    expect(text).toContain("accept: application/json");
  });

  it("names a registered token in the text of a failed check", async () => {
    registerSecrets({ BARISTA_TOKEN: BEARER });
    const response = HTTPResponseBuilder.create().status(404).request(request()).data("{}").build();
    const text = await formatMappedCheckFailure({
      phrase: "orders response",
      summary: "must have status 200",
      detail: "expected status 200, received 404",
      response,
    });
    expect(text).toContain("authorization: Bearer ‹BARISTA_TOKEN›");
  });

  it("masks a registered secret in a cookie's name or attribute in what an error holds", () => {
    registerSecrets({ TENANT: TENANT });
    httpClient().factory({ cleanup: { add: () => undefined } } as never);
    const req = new HTTPRequest<unknown>({
      method: "GET",
      baseUrl: "https://ex.test",
      route: ["orders"],
      headers: { cookie: `${TENANT}=abc; session=${COOKIE}; Path=/${TENANT}` },
    });
    const response = HTTPResponseBuilder.create()
      .status(500)
      .headers({ "set-cookie": `session=token123; Path=/${TENANT}; HttpOnly` })
      .request(req)
      .build();
    const error = new HTTPServerError(req, response);
    expect(JSON.stringify(error.request.headers)).not.toContain(TENANT);
    expect(JSON.stringify(error.response?.headers)).not.toContain(TENANT);
    expect(error.response?.headers["set-cookie"]).toBe("session=‹masked›; Path=/‹TENANT›; HttpOnly");
    expect(error.request.headers["cookie"]).toBe("‹TENANT›=‹masked›; session=‹masked›; Path=‹masked›");
  });

  it("masks the credentials an error holds, so a report built from it cannot show them", () => {
    httpClient().factory({ cleanup: { add: () => undefined } } as never);
    const req = request();
    const response = HTTPResponseBuilder.create()
      .status(500)
      .headers({ "set-cookie": `session=${COOKIE}; Path=/` })
      .request(req)
      .build();
    const error = new HTTPServerError(req, response);
    expect(JSON.stringify(error.request.headers)).not.toContain(BEARER);
    expect(error.request.headers["authorization"]).toBe("Bearer ‹masked›");
    expect(JSON.stringify(error.response?.headers)).not.toContain(COOKIE);
    expect(error.response?.request?.headers["authorization"]).toBe("Bearer ‹masked›");
    // What was sent is untouched: only what the error holds is a masked copy.
    expect(req.headers["authorization"]).toBe(`Bearer ${BEARER}`);
  });
});

describe("what the capture attachment and the ledger keep of a credential header", () => {
  const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
  const storage = new AsyncLocalStorage<{ context: object }>();
  let attached: { mediaType: string; body: string; name?: string }[] = [];

  beforeEach(() => {
    attached = [];
    attachApi.set({
      tryGetAttachmentContext: () => storage.getStore()?.context,
      attach: async (body: string, mediaType: string, options?: { name?: string }) => {
        attached.push({ mediaType, body, ...(options?.name !== undefined ? { name: options.name } : {}) });
      },
    });
  });
  afterEach(() => {
    attachApi.clear();
    clearSecrets();
  });

  const transport: HTTPTransport = {
    async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
      return {
        status: 200 as StatusCode,
        statusText: "OK",
        headers: { "content-type": "application/json", "set-cookie": `session=${COOKIE}; Path=/` },
        data: { ok: true } as unknown as TResponse,
      };
    },
  };

  const call = () =>
    storage.run({ context: { pickle: { id: "p-1" }, step: { id: "s-1", keyword: "When ", text: "I get the order" } } }, () =>
      HTTP.create({ transport, plugins: [ledgerPlugin(), capturePlugin()] })
        .url("https://ex.test")
        .header("Authorization", `Bearer ${BEARER}`)
        .header("X-Api-Key", BEARER)
        .header("Accept", "application/json")
        .route("orders")
        .get()
    );

  it("masks an unregistered bearer token in the attachment, and keeps the scheme", async () => {
    await call();
    const text = attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body).join("\n");
    expect(text).not.toContain(BEARER);
    expect(text).not.toContain(COOKIE);
    expect(text).toContain("> authorization: Bearer ‹masked›");
    expect(text).toContain("> x-api-key: ‹masked›");
    expect(text).toContain("> accept: application/json");
    expect(text).toContain("< set-cookie: session=‹masked›; Path=/");
  });

  it("masks a registered secret in a cookie's name or attribute in the attachment", async () => {
    registerSecrets({ TENANT: TENANT });
    const cookies: HTTPTransport = {
      async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
        return {
          status: 200 as StatusCode,
          statusText: "OK",
          headers: { "set-cookie": `session=token123; Path=/${TENANT}; HttpOnly` },
          data: { ok: true } as unknown as TResponse,
        };
      },
    };
    await storage.run({ context: { pickle: { id: "p-1" }, step: { id: "s-1", keyword: "When ", text: "I get the order" } } }, () =>
      HTTP.create({ transport: cookies, plugins: [ledgerPlugin(), capturePlugin()] })
        .url("https://ex.test")
        .header("Cookie", `${TENANT}=abc; session=token123`)
        .route("orders")
        .get()
    );
    const text = attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body).join("\n");
    expect(text).not.toContain(TENANT);
    expect(text).toContain("> cookie: ‹TENANT›=‹masked›; session=‹masked›");
    expect(text).toContain("< set-cookie: session=‹masked›; Path=/‹TENANT›; HttpOnly");
  });

  it("shows a registered token by its name in the attachment", async () => {
    registerSecrets({ BARISTA_TOKEN: BEARER });
    await call();
    const text = attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body).join("\n");
    expect(text).toContain("> authorization: Bearer ‹BARISTA_TOKEN›");
  });

  it("writes no header value to the ledger's record", async () => {
    await call();
    const records = attached.filter((entry) => entry.mediaType === HTTP_EXCHANGE_MEDIA_TYPE);
    expect(records).toHaveLength(1);
    expect(records[0]?.body).not.toContain(BEARER);
    expect(records[0]?.body).not.toContain(COOKIE);
  });
});
