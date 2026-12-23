import { inspect } from "node:util";
import { describe, expect, it } from "vitest";

import { HTTPError, HTTPServerError, HTTPStatusError, HTTPTransportError } from "../errors";
import { HTTP } from "../http";
import { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";
import { clientMaskLayers } from "../masking";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";

/**
 * A client built without `httpClient(...)`: nothing installs a redactor and no env declares a secret, so only masking
 * by name applies. Every value below is made up.
 */
const TOKEN = "made-up-token-9131";
const COOKIE = "made-up-cookie-4457";
const QUERY = "made-up-query-2286";
const PASSWORD = "made-up-password-7713";
const SESSION = "made-up-session-3308";
const USERINFO = "made-up-userinfo-6624";
const ALL = [TOKEN, COOKIE, QUERY, PASSWORD, SESSION, USERINFO];

/** Everything a log, a reporter or a debugger shows of an error. */
const shown = (error: unknown): string => {
  const { message, stack } = error as Error;
  return [
    message,
    stack,
    String(error),
    inspect(error, { depth: Infinity, showHidden: true, breakLength: Infinity }),
    JSON.stringify(error),
  ].join("\n");
};

const leaked = (error: unknown): string[] => ALL.filter((secret) => shown(error).includes(secret));

const transport = (status: number, data: unknown = { user: "maya", password: PASSWORD }): HTTPTransport => ({
  async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
    return {
      status: status as 200,
      statusText: "Refused",
      headers: { "set-cookie": `session=${COOKIE}; HttpOnly`, "x-session-id": SESSION },
      data: data as TResponse,
    };
  },
});

const refusing = (cause: unknown): HTTPTransport => ({
  async send(): Promise<never> {
    throw cause;
  },
});

const client = (sendWith: HTTPTransport) =>
  HTTP.create({
    baseUrl: `https://barista:${USERINFO}@cafe.test`,
    transport: sendWith,
    mask: { headers: ["x-session-id"], fields: ["**.password"] },
  })
    .route("orders")
    .header("authorization", `Bearer ${TOKEN}`)
    .header("x-session-id", SESSION)
    .param("access_token", QUERY)
    .data({ drink: "Latte", password: PASSWORD });

const failure = async (run: () => Promise<unknown>): Promise<HTTPError> => {
  try {
    await run();
  } catch (error) {
    return error as HTTPError;
  }
  throw new Error("expected the call to fail");
};

describe("an HTTPError from a client built without httpClient(...)", () => {
  it.each([
    ["an expected status", () => client(transport(401)).post().then((res) => res.expect(200))],
    ["a server error", () => client(transport(500)).throwOnServerError(true).post()],
    [
      "a schema failure",
      () =>
        client(transport(200))
          .schema((body: unknown) => {
            throw new Error(`refused ${JSON.stringify(body)}`);
          }, 200)
          .post(),
    ],
    ["a refused connection", () => client(refusing(new Error("connect ECONNREFUSED"))).post()],
    [
      "a cause that quotes the request",
      () => client(refusing(new TypeError(`cannot send Bearer ${TOKEN} to https://barista:${USERINFO}@cafe.test`))).post(),
    ],
    [
      "a cause that carries the request, as an axios error does",
      () =>
        client(
          refusing(
            Object.assign(new Error("socket hang up"), {
              config: { headers: { Authorization: `Bearer ${TOKEN}` } },
            })
          )
        ).post(),
    ],
    ["a cause that is not an Error", () => client(refusing({ reason: `token ${TOKEN}`, password: PASSWORD })).post()],
  ])("shows no secret after %s", async (_, run) => {
    const error = await failure(run);
    expect(error).toBeInstanceOf(HTTPError);
    expect(leaked(error)).toEqual([]);
  });

  it("holds the request and the response masked, and leaves what was sent as it was", async () => {
    const error = await failure(() => client(transport(401)).post().then((res) => res.expect(200)));

    expect(error).toBeInstanceOf(HTTPStatusError);
    expect(error.message).toBe(
      "POST https://cafe.test/orders?access_token=‹masked› responded 401 (Refused); expected 200."
    );
    expect(error.request.headers["authorization"]).toBe("Bearer ‹masked›");
    expect(error.request.data).toEqual({ drink: "Latte", password: "‹masked›" });
    expect(error.response?.headers["set-cookie"]).toBe("session=‹masked›; HttpOnly");
    expect(error.response?.data).toEqual({ user: "maya", password: "‹masked›" });
  });

  it("masks a named field of a body that is a class instance", () => {
    class Login {
      readonly password = PASSWORD;
    }
    const request = new HTTPRequest<unknown>({ baseUrl: "https://cafe.test", data: new Login() });
    request.masking = clientMaskLayers({ fields: ["**.password"] });
    const response = new HTTPResponse<unknown>();
    response.status = 500;
    response.request = request;

    expect(leaked(new HTTPServerError(request, response))).toEqual([]);
  });

  it("is still built from a body that refers to itself, and from a cause that does", () => {
    const body: Record<string, unknown> = { password: PASSWORD };
    body["self"] = body;
    body["again"] = body;
    const request = new HTTPRequest<unknown>({ headers: { authorization: `Bearer ${TOKEN}` }, data: body });
    request.masking = clientMaskLayers({ fields: ["**.password"] });
    const cause = Object.assign(new Error(`refused ${TOKEN}`), { sent: body });
    cause.cause = cause;

    expect(leaked(new HTTPTransportError(request, cause))).toEqual([]);
  });

  it("keeps a cause that holds nothing to hide as it was thrown", () => {
    const request = new HTTPRequest<unknown>({ headers: { authorization: `Bearer ${TOKEN}` } });
    const cause = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });

    const error = new HTTPTransportError(request, cause);

    expect(error.cause).toBe(cause);
    expect(error.originalError).toBe(cause);
  });

  it("keeps the name and code of a cause it has to rewrite", () => {
    const request = new HTTPRequest<unknown>({ headers: { authorization: `Bearer ${TOKEN}` } });
    const inner = Object.assign(new Error(`bad token ${TOKEN}`), { code: "ECONNRESET" });
    const cause = new TypeError("fetch failed", { cause: inner });

    const error = new HTTPTransportError(request, cause);

    expect(leaked(error)).toEqual([]);
    expect(error.cause).not.toBe(cause);
    expect(error.cause).toMatchObject({
      name: "TypeError",
      message: "fetch failed",
      cause: { name: "Error", code: "ECONNRESET", message: "bad token ‹masked›" },
    });
    expect(error.message).toContain("ECONNRESET");
    expect(inner.message).toContain(TOKEN);
  });
});

describe("a masked query value written into the base URL", () => {
  const SIGNATURE = "made-up-signature-9131";
  const ENCODED = "made-up%2Fsigned%2Bvalue-5520";
  const DECODED = "made-up/signed+value-5520";
  const TICKET = "made-up-ticket-7741";

  const get = (baseUrl: string, cause: unknown) =>
    failure(() => HTTP.create({ baseUrl, transport: refusing(cause), mask: { query: ["ticket"] } }).get());

  it.each([
    ["a built-in name", `https://storage.test/file?X-Goog-Signature=${SIGNATURE}`, SIGNATURE, SIGNATURE],
    ["a name the client masks", `https://storage.test/file?size=large&ticket=${TICKET}#top`, TICKET, TICKET],
    ["an encoded value quoted as written", `https://storage.test/file?sig=${ENCODED}`, ENCODED, ENCODED],
    ["an encoded value quoted decoded", `https://storage.test/file?sig=${ENCODED}`, DECODED, DECODED],
    ["a base URL with no scheme", `/file?sig=${SIGNATURE}`, SIGNATURE, SIGNATURE],
  ])("is not shown by a transport error that repeats it: %s", async (_, baseUrl, quoted, secret) => {
    const inner = new Error(`rejected ${quoted}`);
    const cause = Object.assign(new Error(`signature ${quoted} has expired`, { cause: inner }), { signature: quoted });

    const error = await get(baseUrl, cause);

    expect(error).toBeInstanceOf(HTTPTransportError);
    expect(shown(error)).not.toContain(secret);
    expect(error.message).toContain("failed: rejected ‹masked›");
    expect(error.cause).toMatchObject({ message: "signature ‹masked› has expired" });
  });

  it("leaves a parameter no mask names where a cause repeats it", async () => {
    const cause = new Error("no file of size extra-large");

    const error = await get("https://storage.test/file?size=extra-large", cause);

    expect(error.cause).toBe(cause);
    expect(error.message).toContain("extra-large");
  });
});
