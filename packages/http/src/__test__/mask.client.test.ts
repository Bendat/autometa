import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import { clearMaskNames, clearSecrets, registerMaskNames, registerSecrets } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { HTTP } from "../http";
import type { HTTPStatusError } from "../errors";
import { ledgerPlugin } from "../ledger/ledger";
import { HTTP_EXCHANGE_MEDIA_TYPE, HTTP_EXCHANGE_STRICT_SCHEMA, type HttpExchangeRecord } from "../ledger/record";
import { httpClient } from "../runner";
import { capturePlugin } from "../runner/capture";
import type { HTTPTransport, HTTPTransportResponse } from "../transport";
import type { StatusCode } from "../types";
import { assertValidRecord } from "@autometa/messages/testing";

/**
 * Masking by name, as a client is configured with it: what a capture attachment, the ledger's record and the request and
 * response an error holds show, and what the test itself still receives.
 */
const PASSWORD = "hunter2-hunter2";
const SESSION = "session-id-77aa";
const TOKEN = "tok-live-5521";

const attachApi = sharedState<unknown>("@autometa/executor/attach-api", 1, "@autometa/http");
const redactor = sharedState<unknown>("@autometa/http/value-redactor", 1, "@autometa/http");
const storage = new AsyncLocalStorage<{ context: object }>();
let attached: { mediaType: string; body: string; name?: string }[] = [];
let sent: Record<string, unknown>[] = [];

beforeEach(() => {
  attached = [];
  sent = [];
  attachApi.set({
    tryGetAttachmentContext: () => storage.getStore()?.context,
    attach: async (body: string, mediaType: string, options?: { name?: string }) => {
      attached.push({ mediaType, body, ...(options?.name !== undefined ? { name: options.name } : {}) });
    },
  });
  httpClient().factory({ cleanup: { add: () => undefined } } as never);
});
afterEach(() => {
  attachApi.clear();
  redactor.clear();
  clearSecrets();
  clearMaskNames();
});

const transport = (status = 200): HTTPTransport => ({
  async send<_TRequest, TResponse>(_request, options): Promise<HTTPTransportResponse<TResponse>> {
    sent.push(options as Record<string, unknown>);
    return {
      status: status as StatusCode,
      statusText: status === 200 ? "OK" : "Unauthorized",
      headers: { "content-type": "application/json", "x-session-id": SESSION },
      data: { user: "maya", password: PASSWORD, data: { card: { number: "4242424242", brand: "visa" } } } as unknown as TResponse,
    };
  },
});

const inStep = <T>(run: () => Promise<T>): Promise<T> =>
  storage.run({ context: { pickle: { id: "p-1" }, step: { id: "s-1", keyword: "When ", text: "I sign in" } } }, run);

const base = (mask?: Parameters<typeof HTTP.create>[0] extends infer O ? (O extends { mask?: infer M } ? M : never) : never, status = 200) =>
  HTTP.create({ transport: transport(status), plugins: [ledgerPlugin(), capturePlugin()], ...(mask !== undefined ? { mask } : {}) }).url("https://cafe.example.test");

const text = () => attached.filter((entry) => entry.mediaType === "text/plain").map((entry) => entry.body).join("\n");
const record = (): HttpExchangeRecord =>
  JSON.parse(attached.find((entry) => entry.mediaType === HTTP_EXCHANGE_MEDIA_TYPE)?.body ?? "{}") as HttpExchangeRecord;

const signIn = (client: HTTP) =>
  inStep(() =>
    client
      .route("v1", "sessions")
      .header("x-session-id", SESSION)
      .param("api_token", TOKEN)
      .param("page", 1)
      .data({ user: "maya", password: PASSWORD })
      .post()
  );

describe("mask on the client", () => {
  const mask = { headers: ["X-Session-Id"], query: ["api_token"], fields: ["**.password", "data.card.number"] };

  it("masks a header, a query parameter and body fields in the capture attachment, request and response", async () => {
    await signIn(base(mask));
    const shown = text();
    expect(shown).toContain("> x-session-id: ‹masked›");
    expect(shown).toContain("< x-session-id: ‹masked›");
    expect(shown).toMatch(/POST https:\/\/cafe\.example\.test\/v1\/sessions\?api_token=‹masked›&page=1/);
    expect(shown).toContain('"password":"‹masked›"');
    expect(shown).toContain('"number":"‹masked›"');
    expect(shown).toContain('"brand":"visa"');
    for (const secret of [PASSWORD, SESSION, TOKEN, "4242424242"]) {
      expect(shown).not.toContain(secret);
    }
  });

  it("leaves the test the request it sent and the response it got, whole", async () => {
    const response = await signIn(base(mask));
    expect((response.data as { password: string }).password).toBe(PASSWORD);
    expect(response.headers["x-session-id"]).toBe(SESSION);
    expect(response.request.headers["x-session-id"]).toBe(SESSION);
    expect(response.request.params["api_token"]).toBe(TOKEN);
  });

  it("masks the request and response an error holds, and the URL in its message", async () => {
    const response = await signIn(base(mask, 401));
    let error: HTTPStatusError | undefined;
    try {
      response.expect(200);
    } catch (thrown) {
      error = thrown as HTTPStatusError;
    }
    const shown = JSON.stringify([error?.request, error?.response, error?.message]);
    for (const secret of [PASSWORD, SESSION, TOKEN, "4242424242"]) {
      expect(shown).not.toContain(secret);
    }
    expect(error?.message).toContain("api_token=‹masked›");
    expect(error?.request.headers["x-session-id"]).toBe("‹masked›");
    expect((error?.response?.data as { password: string }).password).toBe("‹masked›");
  });

  it("is inherited by a derived client, and added to by .with({ mask })", async () => {
    const parent = base({ headers: ["x-session-id"] });
    await signIn(parent.with({ mask: { fields: ["password"] } }));
    expect(text()).not.toContain(SESSION);
    expect(text()).not.toContain(PASSWORD);
  });

  it("is not passed to the transport as an option", async () => {
    await signIn(base(mask));
    expect(Object.keys(sent[0] ?? {})).not.toContain("mask");
  });

  it("writes no value to the ledger's record", async () => {
    await signIn(base(mask));
    expect(JSON.stringify(record())).not.toContain(TOKEN);
    expect(JSON.stringify(record())).not.toContain(PASSWORD);
    expect(() => assertValidRecord(HTTP_EXCHANGE_STRICT_SCHEMA, record())).not.toThrow();
  });
});

describe("one app masks a field and another shows it (different rules for different clients)", () => {
  it("masks `password` for the client the config masks it for, and shows it for the one that reveals it", async () => {
    registerMaskNames({ fields: ["**.password"] });
    await signIn(base());
    expect(text()).toContain('"password":"‹masked›"');
    expect(text()).not.toContain(PASSWORD);
    expect(record().revealed).toBeUndefined();

    attached = [];
    await signIn(base({ reveal: { fields: ["**.password"] } }));
    expect(text()).toContain(`"password":"${PASSWORD}"`);
    expect(record().revealed).toEqual({ fields: ["password"] });
    expect(text()).toContain("shown by rule");
    expect(text()).toContain("body field password");
  });

  it("keeps a declared secret masked inside a revealed field", async () => {
    registerSecrets({ CAFE_PASSWORD: PASSWORD });
    registerMaskNames({ fields: ["**.password"] });
    await signIn(base({ reveal: { fields: ["**.password"] } }));
    expect(text()).not.toContain(PASSWORD);
    expect(text()).toContain('"password":"‹CAFE_PASSWORD›"');
  });

  it("shows a built-in signed-URL parameter only when the request says so", async () => {
    const signed = (client: HTTP, extra?: Record<string, unknown>) =>
      inStep(() => client.route("files", "o_1").param("X-Goog-Signature", "sig-9f8e7d6c").get(extra));
    await signed(base());
    expect(text()).toContain("X-Goog-Signature=‹masked›");
    attached = [];
    await signed(base(), { mask: { reveal: { query: ["X-Goog-Signature"] } } });
    expect(text()).toContain("X-Goog-Signature=sig-9f8e7d6c");
    expect(record().revealed).toEqual({ query: ["X-Goog-Signature"] });
  });
});

describe("a rule with where", () => {
  const rules = [{ where: "POST /v1/sessions", fields: ["password"] }];

  it("masks only the operation it names", async () => {
    const client = base(rules);
    await signIn(client);
    expect(text()).not.toContain(PASSWORD);
    attached = [];
    await inStep(() => client.route("v1", "profile").get());
    expect(text()).toContain(PASSWORD);
  });

  it("matches an operationId from the client's spec", async () => {
    const spec = {
      name: "cafe",
      hash: "sha256:abc",
      match: (method: string, path: string) =>
        method === "POST" && path === "/v1/sessions" ? { operationId: "createSession", template: "/v1/sessions" } : undefined,
    };
    const client = HTTP.create({
      transport: transport(),
      plugins: [capturePlugin()],
      mask: [{ where: "createSession", fields: ["password"] }],
      spec: spec as never,
    }).url("https://cafe.example.test");
    await signIn(client);
    expect(text()).not.toContain(PASSWORD);
    attached = [];
    await inStep(() => client.route("v1", "profile").get());
    expect(text()).toContain(PASSWORD);
  });
});

describe("mask on one request", () => {
  it("applies to that request only, and wins over the client", async () => {
    const client = base({ fields: ["password"] });
    await inStep(() => client.route("v1", "profile").get({ mask: { reveal: { fields: ["password"] } } }));
    expect(text()).toContain(PASSWORD);
    attached = [];
    await inStep(() => client.route("v1", "profile").get());
    expect(text()).not.toContain(PASSWORD);
  });

  it("refuses a where, and a value that is not a mask, with AM4114, before sending", async () => {
    const client = base();
    await expect(client.route("x").get({ mask: { where: "GET /x", fields: ["a"] } })).rejects.toThrow(/^AM4114: /);
    await expect(client.route("x").get({ mask: "password" })).rejects.toThrow(/^AM4114: /);
    expect(sent).toHaveLength(0);
  });
});

describe("a signed URL in a header that carries one", () => {
  const SIGNED = "https://storage.example.test/receipts/o_1.pdf?X-Goog-Signature=sig-9f8e7d6c&api_token=tok-live-5521&page=1";
  const urlHeaders = {
    location: SIGNED,
    "content-location": SIGNED,
    link: `<${SIGNED}>; rel="next"`,
    refresh: `0; url=${SIGNED}`,
  };
  const redirecting: HTTPTransport = {
    async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
      return { status: 302 as StatusCode, statusText: "Found", headers: urlHeaders, data: null as unknown as TResponse };
    },
  };
  const manual = (mask?: Parameters<typeof base>[0]) =>
    HTTP.create({ transport: redirecting, plugins: [capturePlugin()], redirects: "manual", ...(mask !== undefined ? { mask } : {}) }).url("https://cafe.example.test");

  it("masks the built-in names in the capture attachment, for every URL-bearing header", async () => {
    await inStep(() => manual({ query: ["api_token"] }).route("orders", "o_1", "receipt").get());
    const shown = text();
    for (const name of ["location", "content-location", "link", "refresh"]) {
      expect(shown).toContain(`< ${name}:`);
    }
    expect(shown).toContain("X-Goog-Signature=‹masked›");
    expect(shown).toContain("api_token=‹masked›");
    expect(shown).toContain("page=1");
    expect(shown).not.toContain("sig-9f8e7d6c");
    expect(shown).not.toContain("tok-live-5521");
  });

  it("masks them in the response an error holds", async () => {
    const response = await inStep(() => manual({ query: ["api_token"] }).route("orders", "o_1", "receipt").get());
    let error: HTTPStatusError | undefined;
    try {
      response.expect(200);
    } catch (thrown) {
      error = thrown as HTTPStatusError;
    }
    const shown = JSON.stringify([error?.response?.headers, error?.message]);
    expect(shown).toContain("X-Goog-Signature=‹masked›");
    expect(shown).toContain("api_token=‹masked›");
    expect(shown).not.toContain("sig-9f8e7d6c");
    expect(shown).not.toContain("tok-live-5521");
  });

  it("masks a value with an apostrophe all the way, in a Location and in a Link", async () => {
    const tricky: HTTPTransport = {
      async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
        return {
          status: 302 as StatusCode,
          statusText: "Found",
          headers: {
            location: "https://storage.example.test/f?api_token=prefix'supersecret&ok=1",
            link: `<https://storage.example.test/g?api_token=pre"fix-secret-2&ok=1>; rel="next"`,
          },
          data: null as unknown as TResponse,
        };
      },
    };
    await inStep(() =>
      HTTP.create({ transport: tricky, plugins: [capturePlugin()], redirects: "manual", mask: { query: ["api_token"] } })
        .url("https://cafe.example.test")
        .route("x")
        .get()
    );
    expect(text()).toContain("api_token=‹masked›&ok=1");
    expect(text()).not.toContain("supersecret");
    expect(text()).not.toContain("fix-secret-2");
  });

  it("leaves the response the test receives whole", async () => {
    const response = await inStep(() => manual().route("orders", "o_1", "receipt").get());
    expect(response.headers["location"]).toBe(SIGNED);
  });

  it("shows a name one request revealed, and marks it", async () => {
    await inStep(() =>
      manual().route("orders", "o_1", "receipt").get({ mask: { reveal: { query: ["X-Goog-Signature"] } } })
    );
    expect(text()).toContain("X-Goog-Signature=sig-9f8e7d6c");
    expect(text()).toContain("shown by rule: query X-Goog-Signature");
  });
});

describe("a query parameter the client serialises under another name", () => {
  const SECRETS = ["tok-aa11-secret", "tok-bb22-secret"];
  const cases: [string, Parameters<HTTP["queryFormat"]>[0], unknown, RegExp][] = [
    ["an array with brackets", { arrayFormat: "brackets" }, SECRETS, /api_token(%5B|\[)(%5D|\])=‹masked›/],
    ["an array with indices", { arrayFormat: "indices" }, SECRETS, /api_token(%5B|\[)0(%5D|\])=‹masked›/],
    ["an object with brackets", { objectFormat: "brackets" }, { k: SECRETS[0], j: SECRETS[1] }, /api_token(%5B|\[)k(%5D|\])=‹masked›/],
    ["an object with dots", { objectFormat: "dot" }, { k: SECRETS[0], j: SECRETS[1] }, /api_token\.k=‹masked›/],
  ];

  it.each(cases)("is masked for %s, in the capture text, the error's URL and its request", async (_name, format, value, shape) => {
    const client = base({ query: ["api_token"] }, 401).queryFormat(format);
    const response = await inStep(() => client.route("v1", "sessions").param("api_token", value as never).param("page", 1).get());
    let error: HTTPStatusError | undefined;
    try {
      response.expect(200);
    } catch (thrown) {
      error = thrown as HTTPStatusError;
    }
    expect(text()).toMatch(shape);
    expect(error?.message).toMatch(shape);
    expect(error?.request.fullUrl).toMatch(shape);
    expect(error?.request.fullUrl).toContain("page=1");
    for (const shown of [text(), error?.message ?? "", error?.request.fullUrl ?? "", JSON.stringify(error?.request.params)]) {
      for (const secret of SECRETS) expect(shown).not.toContain(secret);
    }
  });
});

describe("a resumable upload's session URL in a Location header", () => {
  const SESSION_URL = "https://storage.example.test/upload?upload_id=up-7c1e9a&name=x";
  const created: HTTPTransport = {
    async send<_TRequest, TResponse>(): Promise<HTTPTransportResponse<TResponse>> {
      return { status: 201 as StatusCode, statusText: "Created", headers: { location: SESSION_URL }, data: null as unknown as TResponse };
    },
  };
  const uploads = () => HTTP.create({ transport: created, plugins: [capturePlugin()] }).url("https://cafe.example.test");

  it("shows the session id masked and the other parameter, in the capture attachment", async () => {
    await inStep(() => uploads().route("v1", "uploads").post());
    expect(text()).toContain("< location: https://storage.example.test/upload?upload_id=‹masked›&name=x");
    expect(text()).not.toContain("up-7c1e9a");
  });

  it("masks it in the response an error holds, and leaves the response the test gets whole", async () => {
    const response = await inStep(() => uploads().route("v1", "uploads").post());
    expect(response.headers["location"]).toBe(SESSION_URL);
    let error: HTTPStatusError | undefined;
    try {
      response.expect(200);
    } catch (thrown) {
      error = thrown as HTTPStatusError;
    }
    expect(JSON.stringify([error?.response?.headers, error?.message])).toContain("upload_id=‹masked›&name=x");
    expect(JSON.stringify([error?.response?.headers, error?.message])).not.toContain("up-7c1e9a");
  });
});
